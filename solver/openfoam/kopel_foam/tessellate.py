"""Child process: STEP / IGES / BREP -> STL in metres, using Gmsh's OpenCASCADE."""
import sys

import gmsh


def main(source: str, target: str) -> None:
    gmsh.initialize(["gmsh", "-v", "2"])
    gmsh.option.setString("Geometry.OCCTargetUnit", "M")
    gmsh.model.occ.importShapes(source)
    gmsh.model.occ.healShapes()
    gmsh.model.occ.synchronize()
    x0, y0, z0, x1, y1, z1 = gmsh.model.getBoundingBox(-1, -1)
    size = max(x1 - x0, y1 - y0, z1 - z0)
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 60)   # points per full circle
    gmsh.option.setNumber("Mesh.MeshSizeMin", size / 5000)
    gmsh.option.setNumber("Mesh.MeshSizeMax", size / 60)
    gmsh.option.setNumber("Mesh.Algorithm", 5)
    gmsh.option.setNumber("Mesh.Binary", 1)
    gmsh.model.mesh.generate(2)
    gmsh.write(target)
    gmsh.finalize()


if __name__ == "__main__":
    main(*sys.argv[1:3])
