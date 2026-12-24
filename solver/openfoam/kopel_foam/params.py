"""Work out the mesh, flow and solver numbers, and write them to system/kopel.

The files in case/ are ordinary OpenFOAM dictionaries that include system/kopel,
so a finished case can be opened and re-run with stock OpenFOAM.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .geometry import Surface
from .spec import JobSpec

# Surface cells per chord, and the cell-count ceiling handed to the mesher.
CELLS_PER_CHORD = {"draft": 50, "standard": 100, "fine": 160}
MAX_CELLS = {"draft": 6_000_000, "standard": 25_000_000, "fine": 60_000_000}
Y_PLUS = 40.0
LAYER_EXPANSION = 1.25


@dataclass(frozen=True)
class Air:
    density: float
    viscosity: float      # kinematic, m2/s
    sound_speed: float


def standard_air(altitude: float) -> Air:
    """International Standard Atmosphere, up to 11 km."""
    temperature = 288.15 - 0.0065 * altitude
    pressure = 101325 * (temperature / 288.15) ** 5.25588
    density = pressure / (287.053 * temperature)
    dynamic = 1.458e-6 * temperature ** 1.5 / (temperature + 110.4)
    return Air(density, dynamic / density, math.sqrt(1.4 * 287.053 * temperature))


@dataclass(frozen=True)
class Reference:
    area: float
    chord: float
    span: float
    moment_center: tuple[float, float, float]
    estimated: tuple[str, ...]


def reference(spec: JobSpec, surface: Surface, half: bool) -> Reference:
    """Whole-aircraft reference values. Anything the user left out is estimated."""
    low, high = surface.low, surface.high
    half_upload = half and low[1] > -0.25 * high[1]
    estimated = []

    def pick(name, given, guess):
        if given is not None:
            return given
        estimated.append(name)
        return guess

    span = pick("span", spec.ref_span, 2 * high[1] if half else high[1] - low[1])
    area = pick("area", spec.ref_area, surface.planform_area() * (2 if half_upload else 1))
    chord = pick("chord", spec.ref_chord, area / span)
    center = pick("moment_center", spec.moment_center, (float(low[0] + 0.25 * chord), 0.0, 0.0))
    return Reference(area, chord, span, center, tuple(estimated))


def directions(alpha: float):
    a = math.radians(alpha)
    return (math.cos(a), 0.0, math.sin(a)), (-math.sin(a), 0.0, math.cos(a))


def processor_grid(n: int) -> tuple[int, int, int]:
    """Split n into three factors as equal as possible, largest first."""
    best = min(((a, b, n // a // b) for a in range(1, n + 1) if n % a == 0
                for b in range(1, n // a + 1) if (n // a) % b == 0),
               key=lambda f: (max(f) - min(f), -f[0], -f[1]))
    return best


def mesh_parameters(spec: JobSpec, surface: Surface, ref: Reference, half: bool, air: Air) -> dict:
    low, high = surface.low.copy(), surface.high.copy()
    if half:
        low[1] = 0.0
    size = max(ref.span, float(high[0] - low[0]))
    chord = ref.chord
    cell = chord / CELLS_PER_CHORD[spec.resolution]

    # Background cells are the surface cell doubled n times, so levels land exactly.
    n = max(5, round(math.log2(0.6 * size / cell)))
    base = cell * 2 ** n
    center = 0.5 * (low + high)
    reach = math.ceil(10 * size / base)
    lo = np.array([center[0] - reach * base, center[1] - reach * base, center[2] - reach * base])
    hi = np.array([center[0] + reach * base, center[1] + reach * base, center[2] + reach * base])
    if half:
        lo[1], hi[1] = 0.0, reach * base
    cells = np.rint((hi - lo) / base).astype(int)

    # Wall layers: first cell centre at the target y+, growing until the
    # last layer is about half a surface cell so the step to the outer mesh is small.
    speed = spec.velocity
    reynolds = speed * chord / air.viscosity
    friction_speed = speed * math.sqrt(0.5 * 0.058 * reynolds ** -0.2)
    first = min(2 * Y_PLUS * air.viscosity / friction_speed, 0.25 * cell)
    r = LAYER_EXPANSION
    layers = int(np.clip(round(1 + math.log(0.45 * cell / first) / math.log(r)), 3, 12))

    top = math.tan(math.radians(max(0.0, spec.alphas[-1])))
    bottom = math.tan(math.radians(min(0.0, spec.alphas[0])))
    wake = 4 * chord
    pad = 0.3 * chord
    shells = [(4 * cell, 0), (0.4 * chord, 1), (1.0 * chord, 2), (2.5 * chord, 3), (6 * chord, 4)]
    far_faces = ["(0 4 7 3)", "(1 2 6 5)", "(3 7 6 2)", "(0 3 2 1)", "(4 5 6 7)"]
    center_faces = ["(0 1 5 4)"]
    if not half:
        far_faces, center_faces = far_faces + center_faces, []

    return {
        "domainXMin": lo[0], "domainYMin": lo[1], "domainZMin": lo[2],
        "domainXMax": hi[0], "domainYMax": hi[1], "domainZMax": hi[2],
        "domainCells": tuple(int(c) for c in cells),
        "farfieldFaces": f"({' '.join(far_faces)})",
        "centerplaneFaces": f"({' '.join(center_faces)})",
        "locationInMesh": tuple(lo + base * np.array([0.531, 0.547, 0.563])),
        "maxCells": MAX_CELLS[spec.resolution],
        "levelSurface": n, "levelCurvature": n + 2, "levelEdge": n + 1,
        "levelWake": max(0, n - 2),
        "distanceLevels": "(" + " ".join(f"({d:.8g} {max(0, n - k)})" for d, k in shells) + ")",
        "wakeMin": (float(low[0]), float(low[1] - pad), float(low[2] - pad + wake * bottom)),
        "wakeMax": (float(high[0] + wake), float(high[1] + pad), float(high[2] + pad + wake * top)),
        "nLayers": layers, "layerExpansion": r,
        # As a share of the local cell, so layers thin out where the leading edge is refined.
        "lastLayer": float(np.clip(first * r ** (layers - 1) / cell, 0.3, 0.6)),
    }


def flow_parameters(spec: JobSpec, ref: Reference, half: bool, air: Air, alpha: float) -> dict:
    drag, lift = directions(alpha)
    # 1 % turbulence held all the way to the body (decayControl). With calmer air, k-omega
    # SST stays accidentally laminar over the front of a small wing and stalls far too early.
    k = 1.5 * (0.01 * spec.velocity) ** 2
    return {
        "speed": spec.velocity,
        "freestream": tuple(spec.velocity * d for d in drag),
        "dragDir": drag, "liftDir": lift,
        "airDensity": air.density, "kinematicViscosity": air.viscosity,
        "kInlet": k, "omegaInlet": k / (5 * air.viscosity),
        "refChord": ref.chord,
        "refAreaModel": ref.area / 2 if half else ref.area,
        "momentCenter": ref.moment_center,
    }


# "robust" is the automatic second try when an angle blows up.
NUMERICS = {
    "accurate": {
        "convectionU": "linearUpwind grad(U)", "convectionTurbulence": "limitedLinear 1",
        "simplec": "yes", "relaxP": 1.0, "relaxU": 0.9, "relaxTurbulence": 0.7,
    },
    "robust": {
        "convectionU": "linearUpwind grad(U)", "convectionTurbulence": "upwind",
        "simplec": "no", "relaxP": 0.3, "relaxU": 0.5, "relaxTurbulence": 0.4,
    },
}


def _format(value) -> str:
    if isinstance(value, (tuple, list)):
        return "(" + " ".join(_format(v) for v in value) + ")"
    if isinstance(value, str):
        return value
    if isinstance(value, (int, np.integer)):
        return str(int(value))
    return f"{float(value):.10g}"


def write(path: Path, values: dict) -> None:
    lines = ["// Written by kopel_foam for this job.", ""]
    lines += [f"{name:<22} {_format(value)};" for name, value in values.items()]
    tmp = path.with_suffix(".tmp")
    tmp.write_text("\n".join(lines) + "\n")
    tmp.replace(path)


def write_slices(path: Path, surface: Surface, half: bool, chord: float) -> None:
    """Spanwise cuts near the body for the viewer: root, 30, 60 and 90 % of the half span."""
    low, high = surface.low, surface.high
    entries = []
    for percent in (1, 30, 60, 90):
        y = high[1] * percent / 100
        box = ((low[0] - chord, -1e3, low[2] - chord), (high[0] + 2 * chord, 1e3, high[2] + chord))
        entries.append(
            f"slice{percent:02d}\n{{\n    type cuttingPlane; planeType pointAndNormal;\n"
            f"    pointAndNormalDict {{ point {_format((0.0, float(y), 0.0))}; normal (0 1 0); }}\n"
            f"    bounds {_format(tuple(map(float, box[0])))} {_format(tuple(map(float, box[1])))};\n"
            f"    interpolate true;\n}}\n")
    path.write_text("".join(entries))
