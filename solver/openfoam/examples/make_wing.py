"""Write the test wing: NACA 2412, 1.6 m span, 0.2 m chord, no sweep or twist, as an STL in mm.

    python3 make_wing.py wing/wing.stl
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from kopel_foam.geometry import clean, write_stl  # noqa: E402


def naca2412(n: int = 120) -> np.ndarray:
    """Closed outline from the trailing edge over the top and back. Blunt trailing edge."""
    m, p, t = 0.02, 0.4, 0.12
    x = 0.5 * (1 - np.cos(np.linspace(0, np.pi, n)))
    half = 5 * t * (0.2969 * np.sqrt(x) - 0.1260 * x - 0.3516 * x**2 + 0.2843 * x**3 - 0.1015 * x**4)
    camber = np.where(x < p, m / p**2 * (2 * p * x - x**2), m / (1 - p) ** 2 * (1 - 2 * p + 2 * p * x - x**2))
    slope = np.arctan(np.where(x < p, 2 * m / p**2 * (p - x), 2 * m / (1 - p) ** 2 * (p - x)))
    top = np.column_stack([x - half * np.sin(slope), camber + half * np.cos(slope)])
    bottom = np.column_stack([x + half * np.sin(slope), camber - half * np.cos(slope)])
    return np.vstack([top[::-1], bottom[1:]])


def wing(span: float = 1600, chord: float = 200, stations: int = 81) -> np.ndarray:
    outline = naca2412() * chord
    n = len(outline)
    y = np.linspace(-span / 2, span / 2, stations)
    rings = np.stack([np.column_stack([outline[:, 0], np.full(n, v), outline[:, 1]]) for v in y])
    j = (np.arange(n) + 1) % n
    a, b, c, d = rings[:-1], rings[1:], rings[1:][:, j], rings[:-1][:, j]
    sides = np.concatenate([np.stack([a, b, c], 2).reshape(-1, 3, 3), np.stack([a, c, d], 2).reshape(-1, 3, 3)])
    # Tips: join each top point to the bottom point at the same chord position.
    k = np.arange(n // 2)
    m = n - 1 - k
    caps = []
    for ring, flip in ((rings[0], 1), (rings[-1], -1)):
        quad = [ring[k[:-1]], ring[k[1:]], ring[m[1:]], ring[m[:-1]]]
        for order in ((0, 1, 2), (0, 2, 3)):
            caps.append(np.stack([quad[i] for i in order], 1)[:, ::flip])
        nose = ring[[n // 2 - 1, n // 2, n // 2 + 1]]
        caps.append(nose[None, ::flip])
    return np.concatenate([sides, *caps])


if __name__ == "__main__":
    surface = clean(wing())
    print(f"{len(surface.faces):,} triangles, {surface.open_edge_count()} open edges, "
          f"{surface.volume() / 1e9:.5f} m3, planform {surface.planform_area() / 1e6:.4f} m2")
    target = Path(sys.argv[1])
    target.parent.mkdir(parents=True, exist_ok=True)
    write_stl(target, surface)
