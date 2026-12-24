"""Turn an uploaded CAD or STL file into one clean surface in metres.

Body axes after loading: x points aft (the air flows towards +x), y to the
right wing, z up.
"""
from __future__ import annotations

import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .errors import JobError
from .spec import AXES, CAD_FORMATS, UNITS, JobSpec

MAX_TRIANGLES = 5_000_000


@dataclass
class Surface:
    points: np.ndarray  # (n, 3)
    faces: np.ndarray   # (m, 3) indices into points

    @property
    def triangles(self) -> np.ndarray:
        return self.points[self.faces]

    @property
    def low(self) -> np.ndarray:
        return self.points.min(axis=0)

    @property
    def high(self) -> np.ndarray:
        return self.points.max(axis=0)

    def normals_times_area(self) -> np.ndarray:
        t = self.triangles
        return 0.5 * np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])

    def volume(self) -> float:
        t = self.triangles - self.points.mean(axis=0)
        return float(np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6)

    def planform_area(self) -> float:
        """Area seen from above. Parts stacked over each other count twice."""
        return float(np.abs(self.normals_times_area()[:, 2]).sum() / 2)

    def open_edge_count(self) -> int:
        """Edges not matched by an equal number of opposite edges. 0 = watertight."""
        n = len(self.points)
        a = self.faces.ravel()
        b = np.roll(self.faces, -1, axis=1).ravel()
        key = np.minimum(a, b).astype(np.int64) * n + np.maximum(a, b)
        _, inverse = np.unique(key, return_inverse=True)
        return int(np.count_nonzero(np.bincount(inverse, weights=np.where(a < b, 1, -1))))


def read_stl(path: Path) -> np.ndarray:
    data = path.read_bytes()
    count = int.from_bytes(data[80:84], "little") if len(data) >= 84 else -1
    if count >= 0 and len(data) >= 84 + 50 * count and not (
        data[:5] == b"solid" and b"facet" in data[:1000]
    ):
        if count > MAX_TRIANGLES:
            raise JobError("geometry_too_large", f"The file has {count:,} triangles; the limit is {MAX_TRIANGLES:,}.")
        record = np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
        return np.frombuffer(data, record, count=count, offset=84)["v"].astype(float)
    try:
        rows = [line.split()[1:4] for line in data.decode("ascii", "ignore").splitlines()
                if line.lstrip().startswith("vertex")]
        return np.array(rows, dtype=float).reshape(-1, 3, 3)
    except ValueError:
        raise JobError("geometry_unreadable", "This STL file is damaged and can't be read.") from None


def write_stl(path: Path, surface: Surface) -> None:
    t = surface.triangles
    out = np.zeros(len(t), np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]))
    out["v"] = t
    n = surface.normals_times_area()
    out["n"] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
    path.write_bytes(b"kopel".ljust(80) + len(t).to_bytes(4, "little") + out.tobytes())


def _cad_to_stl(source: Path, target: Path) -> None:
    """Tessellate in a child process, because a bad CAD file can crash the kernel."""
    try:
        done = subprocess.run([sys.executable, "-m", "kopel_foam.tessellate", str(source), str(target)],
                              capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        raise JobError("geometry_unreadable", "This CAD file is too complex to convert. Try exporting an STL.") from None
    if done.returncode or not target.exists():
        print(done.stdout[-2000:], done.stderr[-2000:], file=sys.stderr)
        raise JobError("geometry_unreadable",
                       "We couldn't open this CAD file. Re-export it as STEP AP214 or STL and try again.")


def clean(triangles: np.ndarray) -> Surface:
    """Merge shared corners, drop slivers and duplicates, and point normals outwards."""
    if len(triangles) < 4 or not np.isfinite(triangles).all():
        raise JobError("geometry_unreadable", "The file contains no usable surface.")
    corners = triangles.reshape(-1, 3)
    size = np.linalg.norm(corners.max(axis=0) - corners.min(axis=0))
    if size <= 0:
        raise JobError("geometry_unreadable", "The file contains no usable surface.")
    _, first, inverse = np.unique(np.round(corners / (size * 1e-7)).astype(np.int64), axis=0,
                                  return_index=True, return_inverse=True)
    faces = inverse.reshape(-1, 3)
    keep = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 2] != faces[:, 0])
    faces = faces[keep]
    _, unique = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)
    surface = Surface(corners[first], faces[np.sort(unique)])
    if surface.volume() < 0:
        surface.faces = surface.faces[:, ::-1]
    return surface


def load(spec: JobSpec, source: Path, work: Path) -> Surface:
    scale = UNITS[spec.units]
    if source.suffix.lower() in CAD_FORMATS:
        stl = work / "tessellated.stl"
        _cad_to_stl(source, stl)
        source, scale = stl, 1.0      # CAD files carry their own units
    surface = clean(read_stl(source) * scale)

    aft, up = -np.array(AXES[spec.forward]), np.array(AXES[spec.up])
    surface.points = surface.points @ np.array([aft, np.cross(up, aft), up]).T

    size = float((surface.high - surface.low).max())
    if not 0.02 <= size <= 100:
        raise JobError("geometry_size", f"The model is {size:.3g} m across. Check the units; Kopel handles 2 cm to 100 m.")
    open_edges, total = surface.open_edge_count(), len(surface.faces) * 3 // 2
    if open_edges > max(20, 0.01 * total):
        raise JobError("geometry_open", f"The surface isn't closed ({open_edges:,} open edges). "
                                        "Export a solid body rather than separate surfaces.")
    if open_edges:
        spec.warnings.append(f"The surface has {open_edges} open edges. Small gaps were meshed over.")
    return surface


def symmetry(surface: Surface, requested: str) -> bool:
    """True to solve only the right half (y >= 0) and mirror the forces."""
    size = float((surface.high - surface.low).max())
    low, high = surface.low[1], surface.high[1]
    half_upload = abs(low) < 1e-3 * size
    if requested == "full":
        return False
    if requested == "half" or half_upload:
        if low > 1e-3 * size:
            raise JobError("geometry_symmetry", "A half model must touch the y = 0 centre plane.")
        return True
    if abs(low + high) > 1e-3 * size:
        return False
    return asymmetry(surface) < 5e-6


def asymmetry(surface: Surface) -> float:
    """0 for a body that mirrors itself across y = 0, whatever its triangulation.

    Integrates y times powers of x and z over the skin. Each integral cancels only
    when both sides match, so one drooped aileron is enough to show up. A false
    alarm just means solving both halves, which is slower but still right.
    """
    middle = 0.5 * (surface.low + surface.high) * [1, 0, 1]
    size = float((surface.high - surface.low).max())
    a, b, c = np.moveaxis((surface.triangles - middle) / size, 1, 0)
    # Quadrature that is exact for cubics over each triangle.
    nodes = np.stack([a, b, c, (a + b) / 2, (b + c) / 2, (c + a) / 2, (a + b + c) / 3])
    weights = np.array([1, 1, 1, 8 / 3, 8 / 3, 8 / 3, 9])[:, None] / 20
    x, y, z = np.moveaxis(nodes, 2, 0)
    area = np.linalg.norm(surface.normals_times_area(), axis=1)
    moments = [(weights * y * f * area).sum() for f in (1, x, z, x * x, z * z, x * z, y * y)]
    return float(np.abs(moments).max() / area.sum())
