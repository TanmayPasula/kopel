"""Mesh the body once, then solve one angle of attack after another on it.

Only the direction of the oncoming air changes between angles, so each solve
starts from the previous answer and settles much faster than a cold start.
"""
from __future__ import annotations

import re
import shutil
import statistics
import sys
import tarfile
from pathlib import Path
from typing import Callable

from . import foam, params
from .errors import JobError

TEMPLATE = Path(__file__).resolve().parent.parent / "case"
MIN_ITERATIONS = 150        # after a cold start
MIN_ITERATIONS_WARM = 80
FIELDS = ("U", "p", "k", "omega", "nut")
WINDOW = 50                 # iterations a coefficient must hold still for


def folder_name(alpha: float) -> str:
    return f"alpha_{alpha:+06.2f}"


class Polar:
    def __init__(self, case: Path, settings: dict, ranks: int, max_iterations: int):
        self.case, self.ranks, self.max_iterations = case, ranks, max_iterations
        self.settings = dict(settings)

    # -- set-up ----------------------------------------------------------------
    def write_settings(self, **changes) -> None:
        self.settings.update(changes)
        params.write(self.case / "system" / "kopel", self.settings)

    @staticmethod
    def create_case(case: Path) -> None:
        shutil.copytree(TEMPLATE, case, dirs_exist_ok=True)
        (case / "constant" / "triSurface").mkdir(exist_ok=True)

    def processors(self) -> list[Path]:
        return sorted(self.case.glob("processor[0-9]*"))

    # -- mesh ------------------------------------------------------------------
    def build_mesh(self, report: Callable[[str], None]) -> dict:
        case, ranks = self.case, self.ranks
        report("Preparing the surface")
        foam.run(case, "surfaceFeatureExtract", "surfaceFeatureExtract")
        foam.run(case, "blockMesh", "blockMesh")
        foam.run(case, "decomposePar", "decomposePar", "-force")
        report("Building the volume mesh")
        text = foam.run(case, "snappyHexMesh", "snappyHexMesh", "-overwrite", ranks=ranks, timeout=2400)
        report("Checking the mesh")
        foam.run(case, "renumberMesh", "renumberMesh", "-overwrite", "-constant", ranks=ranks)
        check = foam.run(case, "checkMesh", "checkMesh", "-constant", ranks=ranks)
        return self.mesh_summary(text, check)

    @staticmethod
    def mesh_summary(snappy: str, check: str) -> dict:
        def number(pattern: str, text: str):
            match = re.search(pattern, text)
            return float(match.group(1)) if match else None

        layers = re.findall(r"^body\s+(\d+)\s+(\d+)\s+([\d.]+)\s+([\d.eE+-]+)\s+([\d.]+)", snappy, re.M)
        summary = {
            "cells": int(number(r"\bcells:\s+(\d+)", check) or 0),
            "max_non_orthogonality": number(r"non-orthogonality Max: ([\d.]+)", check),
            "max_skewness": number(r"Max skewness = ([\d.]+)", check),
            "layer_coverage_percent": float(layers[-1][4]) if layers else None,
            "surface_faces": int(layers[-1][0]) if layers else None,
        }
        if not summary["cells"] or not summary["surface_faces"]:
            raise JobError("mesh_failed", "The mesher found no surface to work with. Check the model's units and scale.")
        return summary

    def _latest(self, processor: Path) -> Path:
        times = [p for p in processor.iterdir() if re.fullmatch(r"\d+", p.name)]
        return max(times, key=lambda p: int(p.name))

    def save_flow(self, archive: Path) -> None:
        """Keep the solved flow, so a replacement machine starts the next angle from it."""
        with tarfile.open(archive, "w") as tar:
            for processor in self.processors():
                for name in FIELDS:
                    tar.add(self._latest(processor) / name, f"{processor.name}/0/{name}")

    # -- solve -----------------------------------------------------------------
    def _cold_start(self) -> None:
        for processor in self.processors():
            for old in processor.iterdir():
                if old.name[0].isdigit():
                    shutil.rmtree(old)
            shutil.copytree(self.case / "0.orig", processor / "0")

    def _warm_start(self) -> None:
        """Make the last answer the new starting point and turn the oncoming air."""
        flow = " ".join(f"{v:.10g}" for v in self.settings["freestream"]).encode()
        for processor in self.processors():
            latest = self._latest(processor)
            keep = processor / "next"
            keep.mkdir()
            for name in FIELDS:
                shutil.copyfile(latest / name, keep / name)
            for old in processor.iterdir():
                if old.name[0].isdigit():
                    shutil.rmtree(old)
            keep.rename(processor / "0")
            field = processor / "0" / "U"
            field.write_bytes(re.sub(rb"(freestreamValue\s+uniform\s+)\([^)]*\)", rb"\1(" + flow + rb")",
                                     field.read_bytes()))

    def solve(self, alpha: float, flow: dict, warm: bool, report: Callable[[dict], None]) -> dict:
        """One angle. If the solver blows up, start it again with heavier damping."""
        attempts = [(warm, "accurate"), (False, "accurate"), (False, "robust")] if warm else \
                   [(False, "accurate"), (False, "robust")]
        for from_previous, numerics in attempts:
            self.write_settings(**flow, **params.NUMERICS[numerics], stopAt="endTime",
                                maxIterations=self.max_iterations * (2 if numerics == "robust" else 1))
            shutil.rmtree(self.case / "postProcessing", ignore_errors=True)
            self._warm_start() if from_previous else self._cold_start()
            if self._iterate(alpha, from_previous, report):
                return self._collect(alpha, numerics)
        raise JobError("diverged", f"The solver couldn't find a stable answer at {alpha:g} degrees.")

    def _iterate(self, alpha: float, warm: bool, report: Callable[[dict], None]) -> bool:
        process = foam.start(self.case, "simpleFoam", "simpleFoam", ranks=self.ranks)
        table_path = self.case / "postProcessing" / "forceCoeffs" / "0" / "coefficient.dat"
        log = self.case / "logs" / "simpleFoam.log"
        minimum = MIN_ITERATIONS_WARM if warm else MIN_ITERATIONS
        stopping = False
        while not foam.wait(process, 2):
            table = foam.read_table(table_path)
            cd, cl = table.get("Cd", []), table.get("Cl", [])
            if not cd:
                continue
            if len(cd) > 20 and (foam.has_blown_up(cd, 50) or foam.has_blown_up(cl, 50)):
                foam.kill(process)
                return False
            report({"alpha": alpha, "iteration": len(cd), "cl": cl[-1], "cd": cd[-1],
                    "residuals": foam.initial_residuals(log)})
            if not stopping and len(cd) >= minimum and self._steady(cl, cd):
                self.write_settings(stopAt="writeNow")
                stopping = True
        table = foam.read_table(table_path)
        if process.returncode:
            text = log.read_text(errors="replace")
            if not table or "FOAM FATAL IO ERROR" in text:      # a broken set-up, not a hard flow
                raise JobError("solver_error", f"simpleFoam stopped: {foam.fatal_message(text)}")
            return False
        return bool(table) and not foam.has_blown_up(table["Cd"], 50)

    @staticmethod
    def _steady(cl: list[float], cd: list[float]) -> bool:
        return foam.is_steady(cl, WINDOW, 0.002, 0.004) and foam.is_steady(cd, WINDOW, 0.0001, 0.004)

    def _collect(self, alpha: float, numerics: str) -> dict:
        base = self.case / "postProcessing"
        table = foam.read_table(base / "forceCoeffs" / "0" / "coefficient.dat")
        cl, cd, cm = table["Cl"], table["Cd"], table["CmPitch"]
        converged = self._steady(cl, cd)
        # A stalled wing never settles: average more iterations and say so.
        window = min(len(cd), WINDOW if converged else 200)
        mean = lambda values: statistics.fmean(values[-window:])
        result = {
            "alpha": alpha, "cl": mean(cl), "cd": mean(cd), "cm": mean(cm),
            "converged": converged, "iterations": len(cd), "numerics": numerics,
            "cl_swing": max(cl[-window:]) - min(cl[-window:]),
            "cd_swing": max(cd[-window:]) - min(cd[-window:]),
        }
        result["lift_to_drag"] = result["cl"] / result["cd"] if result["cd"] else None

        force = foam.read_table(base / "forces" / "0" / "force.dat")
        if force:
            drag = self.settings["dragDir"]
            along = lambda kind: sum(drag[i] * statistics.fmean(force[f"{kind}_{axis}"][-window:])
                                     for i, axis in enumerate("xyz"))
            total = along("total")
            result["cd_pressure"] = result["cd"] * along("pressure") / total
            result["cd_friction"] = result["cd"] * along("viscous") / total

        try:
            foam.run(self.case, "viewer", "simpleFoam", "-postProcess", "-latestTime", "-dict",
                     "system/viewerDict", ranks=self.ranks)
        except JobError as error:       # the numbers are still good; only the 3D view is missing
            print(f"viewer files failed at {alpha:g} degrees: {error.message}", file=sys.stderr)
        for path in sorted(base.glob("yPlus/*/yPlus.dat")):
            rows = [line.split() for line in path.read_text().splitlines() if not line.startswith("#")]
            if rows:
                result["y_plus"] = dict(zip(("min", "max", "mean"), map(float, rows[-1][2:5])))
        return result

    def viewer_files(self) -> dict[str, Path]:
        files = {path.stem: path for path in sorted((self.case / "postProcessing" / "viewer").glob("*/*.vtp"))}
        for path in files.values():
            foam.repair_vtp(path)
        return files
