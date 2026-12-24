"""Run OpenFOAM programs and read what they write."""
from __future__ import annotations

import base64
import math
import os
import re
import signal
import subprocess
import threading
from pathlib import Path

from .errors import Interrupted, JobError

stop_requested = threading.Event()
_running: set[subprocess.Popen] = set()


def request_stop(*_):
    stop_requested.set()
    for process in list(_running):
        _signal(process, signal.SIGTERM)


def _signal(process: subprocess.Popen, sig: int) -> None:
    try:
        os.killpg(process.pid, sig)      # mpirun and every rank
    except ProcessLookupError:
        pass


def start(case: Path, log: str, *command: str, ranks: int = 0) -> subprocess.Popen:
    if ranks:
        command = ("mpirun", "-np", str(ranks), command[0], "-parallel", *command[1:])
    (case / "logs").mkdir(exist_ok=True)
    with open(case / "logs" / f"{log}.log", "w") as out:
        process = subprocess.Popen(command, cwd=case, stdout=out, stderr=subprocess.STDOUT,
                                   start_new_session=True)
    _running.add(process)
    if stop_requested.is_set():
        _signal(process, signal.SIGTERM)
    return process


def wait(process: subprocess.Popen, seconds: float) -> bool:
    """True once the process has ended."""
    try:
        process.wait(seconds)
    except subprocess.TimeoutExpired:
        return False
    _running.discard(process)
    if stop_requested.is_set():
        raise Interrupted()
    return True


def kill(process: subprocess.Popen) -> None:
    _signal(process, signal.SIGTERM)
    try:
        process.wait(15)
    except subprocess.TimeoutExpired:
        _signal(process, signal.SIGKILL)
        process.wait()
    _running.discard(process)


def run(case: Path, log: str, *command: str, ranks: int = 0, timeout: float = 3600) -> str:
    process = start(case, log, *command, ranks=ranks)
    if not wait(process, timeout):
        kill(process)
        raise JobError("step_timeout", f"{command[0]} took longer than {timeout / 60:.0f} minutes.")
    text = (case / "logs" / f"{log}.log").read_text(errors="replace")
    if process.returncode:
        raise JobError("solver_error", f"{command[0]} stopped: {fatal_message(text)}")
    return text


def fatal_message(text: str) -> str:
    text = re.sub(r"^\[\d+\] ?", "", text, flags=re.M)       # rank prefixes
    match = re.search(r"FOAM FATAL (?:IO )?ERROR[^\n]*\n(.*?)\n\s*\n", text, re.S)
    lines = match.group(1) if match else "\n".join(text.strip().splitlines()[-5:])
    return " ".join(lines.split())[:400]


def read_table(path: Path) -> dict[str, list[float]]:
    """Read a function-object .dat file. Column names come from the last comment line."""
    if not path.exists():
        return {}
    names, rows = [], []
    for line in path.read_text().splitlines():
        if line.startswith("#"):
            names = line[1:].split()
            continue
        try:
            row = [float(v) for v in line.replace("(", " ").replace(")", " ").split()]
        except ValueError:
            continue                    # half-written last line
        if len(row) == len(names):
            rows.append(row)
    return {name: list(column) for name, column in zip(names, zip(*rows))} if rows else {}


def is_steady(values: list[float], window: int, absolute: float, relative: float) -> bool:
    if len(values) < window:
        return False
    tail = values[-window:]
    middle = sum(tail) / window
    return max(tail) - min(tail) <= max(absolute, relative * abs(middle))


def has_blown_up(values: list[float], limit: float) -> bool:
    return any(not math.isfinite(v) or abs(v) > limit for v in values[-3:])


def initial_residuals(log: Path, tail_bytes: int = 20000) -> dict[str, float]:
    """Latest starting residual of each equation, from the end of a running log."""
    if not log.exists():
        return {}
    with open(log, "rb") as handle:
        handle.seek(max(0, log.stat().st_size - tail_bytes))
        text = handle.read().decode(errors="replace")
    found = re.findall(r"Solving for (\w+), Initial residual = ([\d.eE+-]+)", text)
    return {name: float(value) for name, value in found}




def repair_vtp(path: Path) -> None:
    """Fix the byte counts in OpenFOAM's .vtp files.

    v2512 writes a face-connectivity size four times too large. Desktop VTK ignores
    that, but vtk.js in the browser trusts it and refuses the file.
    """
    lines = path.read_bytes().split(b"\n")
    for i, line in enumerate(lines[1:], 1):
        if b"<DataArray" not in lines[i - 1] or b"format='binary'" not in lines[i - 1]:
            continue
        text, tag, rest = line.partition(b"<")       # the closing tag may share the line
        data = text.strip()
        size = len(data) * 3 // 4 - data[-2:].count(b"=") - 8
        head = size.to_bytes(8, "little") + base64.b64decode(data[:12])[8:9]
        lines[i] = base64.b64encode(head) + data[12:] + tag + rest
    path.write_bytes(b"\n".join(lines))
