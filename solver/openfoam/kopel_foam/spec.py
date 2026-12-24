"""The job description the web app writes, checked before anything runs.

Every value that reaches an OpenFOAM dictionary goes through here as a number or
a fixed choice. OpenFOAM dictionaries can run code, so user text never gets in.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from .errors import JobError

UNITS = {"m": 1.0, "cm": 0.01, "mm": 0.001, "in": 0.0254, "ft": 0.3048}
AXES = {"x": (1, 0, 0), "-x": (-1, 0, 0), "y": (0, 1, 0), "-y": (0, -1, 0), "z": (0, 0, 1), "-z": (0, 0, -1)}
MESH_FORMATS = {".stl"}
CAD_FORMATS = {".step", ".stp", ".iges", ".igs", ".brep"}
RESOLUTIONS = ("draft", "standard", "fine")
MAX_ANGLES = 24


def _bad(message: str) -> JobError:
    return JobError("invalid_job", message)


def _number(value, name: str, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise _bad(f"{name} must be a number.")
    if not low <= value <= high:
        raise _bad(f"{name} must be between {low:g} and {high:g}.")
    return float(value)


def _choice(value, name: str, allowed):
    if not isinstance(value, str) or value not in allowed:
        raise _bad(f"{name} must be one of: {', '.join(allowed)}.")
    return value


def _section(raw: dict, name: str, allowed: set[str]) -> dict:
    value = raw.get(name, {})
    if not isinstance(value, dict):
        raise _bad(f"{name} must be an object.")
    unknown = set(value) - allowed
    if unknown:
        raise _bad(f"Unknown setting in {name}: {', '.join(sorted(unknown))}.")
    return value


@dataclass(frozen=True)
class JobSpec:
    geometry_file: str
    units: str
    forward: str
    up: str
    velocity: float
    altitude: float
    alphas: tuple[float, ...]
    resolution: str = "standard"
    symmetry: str = "auto"
    max_iterations: int = 800
    ref_area: float | None = None
    ref_chord: float | None = None
    ref_span: float | None = None
    moment_center: tuple[float, float, float] | None = None
    warnings: list[str] = field(default_factory=list, compare=False)

    @classmethod
    def parse(cls, raw: dict) -> "JobSpec":
        if not isinstance(raw, dict):
            raise _bad("The job file must be a JSON object.")
        unknown = set(raw) - {"geometry", "flow", "alphas", "resolution", "symmetry", "max_iterations", "reference"}
        if unknown:
            raise _bad(f"Unknown setting: {', '.join(sorted(unknown))}.")

        geo = _section(raw, "geometry", {"file", "units", "forward", "up"})
        name = geo.get("file")
        if not isinstance(name, str) or not name or PurePosixPath(name).name != name or name.startswith("."):
            raise _bad("geometry.file must be a plain file name.")
        if PurePosixPath(name).suffix.lower() not in MESH_FORMATS | CAD_FORMATS:
            raise _bad("geometry.file must be a STEP, IGES, BREP or STL file.")
        forward = _choice(geo.get("forward", "-x"), "geometry.forward", AXES)
        up = _choice(geo.get("up", "z"), "geometry.up", AXES)
        if forward[-1] == up[-1]:
            raise _bad("geometry.forward and geometry.up must be different axes.")

        flow = _section(raw, "flow", {"velocity", "altitude"})
        velocity = _number(flow.get("velocity"), "flow.velocity (m/s)", 1, 102)
        altitude = _number(flow.get("altitude", 0), "flow.altitude (m)", -400, 11000)

        alphas = raw.get("alphas")
        if not isinstance(alphas, list) or not 1 <= len(alphas) <= MAX_ANGLES:
            raise _bad(f"alphas must list 1 to {MAX_ANGLES} angles.")
        alphas = tuple(sorted({round(_number(a, "Each angle", -20, 25), 2) for a in alphas}))

        ref = _section(raw, "reference", {"area", "chord", "span", "moment_center"})
        optional = lambda key, high: None if ref.get(key) is None else _number(ref[key], f"reference.{key}", 1e-6, high)
        center = ref.get("moment_center")
        if center is not None:
            if not isinstance(center, list) or len(center) != 3:
                raise _bad("reference.moment_center must be three numbers.")
            center = tuple(_number(c, "reference.moment_center", -1000, 1000) for c in center)

        return cls(
            geometry_file=name,
            units=_choice(geo.get("units", "mm"), "geometry.units", UNITS),
            forward=forward,
            up=up,
            velocity=velocity,
            altitude=altitude,
            alphas=alphas,
            resolution=_choice(raw.get("resolution", "standard"), "resolution", RESOLUTIONS),
            symmetry=_choice(raw.get("symmetry", "auto"), "symmetry", ("auto", "half", "full")),
            max_iterations=int(_number(raw.get("max_iterations", 800), "max_iterations", 50, 5000)),
            ref_area=optional("area", 1e4),
            ref_chord=optional("chord", 1e3),
            ref_span=optional("span", 1e3),
            moment_center=center,
        )
