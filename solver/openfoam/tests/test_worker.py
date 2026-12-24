"""Fast checks that need no OpenFOAM:  python3 -m pytest tests"""
import base64
import json
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "examples")]

from kopel_foam import foam, geometry, params  # noqa: E402
from kopel_foam.errors import JobError  # noqa: E402
from kopel_foam.polar import Polar  # noqa: E402
from kopel_foam.spec import JobSpec  # noqa: E402
from make_wing import wing  # noqa: E402

JOB = json.loads((ROOT / "examples/wing/job.json").read_text())


def job(**changes):
    return JobSpec.parse({**JOB, **changes})


def rejected(raw):
    with pytest.raises(JobError) as caught:
        JobSpec.parse(raw)
    return caught.value.code == "invalid_job"


def save(tmp_path, triangles):
    path = tmp_path / "wing.stl"
    geometry.write_stl(path, geometry.Surface(triangles.reshape(-1, 3), np.arange(len(triangles) * 3).reshape(-1, 3)))
    return path


@pytest.mark.parametrize("changes", [
    {"alphas": []}, {"alphas": [90]}, {"alphas": ["4"]}, {"alphas": [float("nan")]}, {"alphas": 4},
    {"flow": {"velocity": "25; #codeStream {}"}}, {"flow": {"velocity": True}}, {"flow": {}},
    {"geometry": {"file": "../../etc/passwd.stl"}}, {"geometry": {"file": "a.exe"}},
    {"geometry": {"file": "a.stl", "forward": "x", "up": "-x"}}, {"geometry": {"file": "a.stl", "units": "mile"}},
    {"resolution": "ultra"}, {"surprise": 1}, {"reference": {"moment_center": [0, 0]}},
])
def test_bad_jobs_are_refused(changes):
    assert rejected({**JOB, **changes})


def test_angles_are_sorted_and_unique():
    assert job(alphas=[8, 0, 4, 0.001, 8]).alphas == (0, 4, 8)


def test_wing_loads_in_metres_and_is_symmetric(tmp_path):
    surface = geometry.load(job(), save(tmp_path, wing()), tmp_path)
    assert surface.open_edge_count() == 0
    assert surface.volume() > 0
    assert surface.high - surface.low == pytest.approx([0.2, 1.6, 0.0241], rel=0.02)
    assert surface.planform_area() == pytest.approx(0.32, rel=0.01)
    assert geometry.symmetry(surface, "auto")


def test_other_axes_are_turned_to_body_axes(tmp_path):
    # Same wing drawn nose towards +y with z down, normals inside out.
    turned = wing()[:, :, [1, 0, 2]] * [1, -1, -1]
    spec = job(geometry={"file": "wing.stl", "units": "mm", "forward": "y", "up": "-z"})
    surface = geometry.load(spec, save(tmp_path, turned[:, ::-1]), tmp_path)
    reference = geometry.load(job(), save(tmp_path, wing()), tmp_path)
    assert surface.low == pytest.approx(reference.low, abs=1e-6)
    assert surface.high == pytest.approx(reference.high, abs=1e-6)
    assert surface.volume() == pytest.approx(reference.volume(), rel=1e-4)


def dihedral_on_one_side(t):
    t[..., 2] += np.where(t[..., 1] > 0, t[..., 1] * 0.2, 0)


def one_aileron_down(t):
    hinge, inside = 150, (t[..., 1] > 400) & (t[..., 1] < 700)
    t[..., 2] -= np.where(inside & (t[..., 0] > hinge), (t[..., 0] - hinge) * 0.17, 0)


@pytest.mark.parametrize("change", [dihedral_on_one_side, one_aileron_down])
def test_lopsided_model_is_solved_whole(tmp_path, change):
    triangles = wing()
    change(triangles)
    surface = geometry.load(job(), save(tmp_path, triangles), tmp_path)
    assert not geometry.symmetry(surface, "auto")


def test_open_surface_and_wrong_units_are_explained(tmp_path):
    with pytest.raises(JobError) as caught:
        geometry.load(job(), save(tmp_path, wing()[::2]), tmp_path)
    assert caught.value.code == "geometry_open"
    with pytest.raises(JobError) as caught:
        geometry.load(job(geometry={"file": "wing.stl", "units": "m"}), save(tmp_path, wing()), tmp_path)
    assert caught.value.code == "geometry_size"


@pytest.mark.parametrize("name,content", [("empty.stl", b""), ("junk.stl", b"solid x\nvertex 1 2\n"), ("cut.stl", b"\0" * 90)])
def test_damaged_files_are_explained(tmp_path, name, content):
    (tmp_path / name).write_bytes(content)
    with pytest.raises(JobError) as caught:
        geometry.load(job(), tmp_path / name, tmp_path)
    assert caught.value.code == "geometry_unreadable"


def test_half_model_reference_values(tmp_path):
    spec = job(reference={})
    surface = geometry.load(spec, save(tmp_path, wing()), tmp_path)
    ref = params.reference(spec, surface, half=True)
    assert (ref.area, ref.chord, ref.span) == pytest.approx((0.32, 0.2, 1.6), rel=0.01)
    assert set(ref.estimated) == {"area", "chord", "span", "moment_center"}
    # Forces come from one half, so OpenFOAM must divide by half the area.
    air = params.standard_air(0)
    assert params.flow_parameters(spec, ref, True, air, 4)["refAreaModel"] == pytest.approx(ref.area / 2)


def test_standard_air():
    assert params.standard_air(0).density == pytest.approx(1.225, rel=1e-3)
    assert params.standard_air(5000).density == pytest.approx(0.7364, rel=1e-3)
    assert params.standard_air(5000).sound_speed == pytest.approx(320.5, rel=1e-3)


@pytest.mark.parametrize("ranks,grid", [(1, (1, 1, 1)), (4, (2, 2, 1)), (64, (4, 4, 4)), (48, (4, 4, 3)), (7, (7, 1, 1))])
def test_processor_grid(ranks, grid):
    assert params.processor_grid(ranks) == grid


def test_lift_and_drag_directions_follow_the_wind():
    drag, lift = params.directions(10)
    assert np.dot(drag, lift) == pytest.approx(0)
    assert drag[2] > 0 and lift[0] < 0


def test_steady_and_blow_up_detection():
    settled = [1.0] * 30 + [0.5] * 60
    assert Polar._steady(settled, [0.02] * 90)
    assert not Polar._steady([0.5 + 0.001 * i for i in range(90)], [0.02] * 90)      # still creeping
    assert foam.has_blown_up([0.1, 1e9], 50) and foam.has_blown_up([float("nan")], 50)
    assert not foam.has_blown_up([0.1, 0.2], 50)


def test_table_reader_skips_a_half_written_line(tmp_path):
    path = tmp_path / "coefficient.dat"
    path.write_text("# lRef : 1\n# Time Cd Cl\n1 0.02 0.5\n2 0.021 0.51\n3 0.0")
    assert foam.read_table(path) == {"Time": [1, 2], "Cd": [0.02, 0.021], "Cl": [0.5, 0.51]}


def test_vtp_byte_counts_are_repaired(tmp_path):
    values = np.arange(8, dtype="<i4").tobytes()
    encode = lambda size: base64.b64encode(size.to_bytes(8, "little") + values)
    page = b"<VTKFile>\n<DataArray Name='connectivity' format='binary'>\n%s\n</DataArray>\n</VTKFile>\n"
    path = tmp_path / "body.vtp"
    path.write_bytes(page % encode(4 * len(values)))
    foam.repair_vtp(path)
    assert path.read_bytes() == page % encode(len(values))
    foam.repair_vtp(path)
    assert path.read_bytes() == page % encode(len(values))


def test_s3_job_folder(tmp_path):
    boto3 = pytest.importorskip("boto3")
    moto = pytest.importorskip("moto")
    from kopel_foam.storage import get_json, open_storage, put_json
    with moto.mock_aws():
        client = boto3.client("s3", region_name="us-east-1")
        client.create_bucket(Bucket="jobs-bucket")
        storage = open_storage("s3://jobs-bucket/jobs/abc")
        assert get_json(storage, tmp_path, "checkpoint/state.json") is None
        put_json(storage, tmp_path, "checkpoint/state.json", {"ranks": 64})
        assert get_json(storage, tmp_path, "checkpoint/state.json") == {"ranks": 64}
        tags = client.get_object_tagging(Bucket="jobs-bucket", Key="jobs/abc/checkpoint/state.json")["TagSet"]
        assert tags == [{"Key": "kopel", "Value": "checkpoint"}]
    with pytest.raises(ValueError):
        open_storage("s3://jobs-bucket")
