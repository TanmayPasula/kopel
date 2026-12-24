# Kopel's OpenFOAM worker. The digest pins v2512 so every job runs the same solver.
FROM opencfd/openfoam-default:2512@sha256:33fb575aa9980d2bc42fd58c75ae698c489293ba30c991380fe3f899c622f319

# python3-numpy is the compiled Ubuntu build; the X/GL libraries are what Gmsh links to.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-numpy \
      libgl1 libglu1-mesa libxrender1 libxcursor1 libxft2 libxinerama1 libgomp1 \
 && rm -rf /var/lib/apt/lists/*

# Job input is only ever numbers, but never let a dictionary start programs or compile code.
RUN sed -i "s/\(allowSystemOperations  *\)1;/\10;/" /usr/lib/openfoam/openfoam2512/etc/controlDict

COPY requirements.txt /opt/kopel/
RUN pip3 install --no-cache-dir --break-system-packages -r /opt/kopel/requirements.txt

# Fail the build, not a customer job, if a library is missing.
RUN python3 -c "import boto3, gmsh, numpy"

COPY case /opt/kopel/case
COPY kopel_foam /opt/kopel/kopel_foam

RUN useradd --create-home --uid 10001 kopel && mkdir /work && chown kopel /work
USER kopel
WORKDIR /work

# One MPI rank per core, shared memory only, no kernel-assisted copies (blocked in containers).
ENV PYTHONPATH=/opt/kopel PYTHONUNBUFFERED=1 KOPEL_WORK=/work \
    OMPI_MCA_btl=self,vader OMPI_MCA_btl_vader_single_copy_mechanism=none \
    OMPI_MCA_rmaps_base_oversubscribe=1 OMP_NUM_THREADS=1

ENTRYPOINT ["/bin/bash", "-c", "source /usr/lib/openfoam/openfoam2512/etc/bashrc && exec python3 -m kopel_foam \"$@\"", "kopel"]
