#!/bin/bash
# Runs on the spot instance at boot. The workflow appends BENCH_* variables and
# a base64 tarball of solver/bench above this script.
set -euo pipefail
shutdown -h +75 || true                     # hard stop whatever happens
exec > >(tee /var/log/bench.log) 2>&1
T0=$(date +%s)
stamp() { echo "$1 $(( $(date +%s) - T0 ))" >> /root/out/stages.txt; }
mkdir -p /root/out /root/bench && cd /root/bench
echo "$BENCH_TAR" | base64 -d | tar xz
upload() { aws s3 cp /var/log/bench.log "s3://$BENCH_BUCKET/$BENCH_RUN/bench.log" || true
           aws s3 cp --recursive /root/out "s3://$BENCH_BUCKET/$BENCH_RUN/" || true; }
trap 'echo failed > /root/out/STATUS; upload; shutdown -h now' ERR

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq mpich libglu1-mesa libxcursor1 libxft2 libxinerama1 libxrender1 python3-pip unzip awscli >/dev/null
pip3 install -q --break-system-packages gmsh
curl -sLO https://github.com/su2code/SU2/releases/download/v8.5.0/SU2-v8.5.0-linux64-mpi.zip
unzip -qo SU2-v8.5.0-linux64-mpi.zip && unzip -qo linux64-mpi.zip -d /opt/su2
export PATH=/opt/su2/bin:$PATH
lscpu > /root/out/lscpu.txt
stamp setup

python3 make_wing.py wing.step
python3 mesh_wing.py wing.step wing.su2 --level "$BENCH_LEVEL" --chord 0.2345 --speed 22 --threads "$(nproc)" | tee /root/out/mesh.txt
stamp mesh

python3 run_polar.py wing.su2 --np "$(nproc)" --alphas $BENCH_ALPHAS --out /root/out/polar
stamp polar

echo ok > /root/out/STATUS
upload
shutdown -h now
