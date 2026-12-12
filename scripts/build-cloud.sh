#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/darkstar-fit.XXXXXX")
trap 'rm -f "$work/fit"; rmdir "$work"' EXIT
count=${2:-1802}
dest=${1:-public/cloud}
mkdir -p "$dest"
"${CXX:-c++}" -std=c++17 -O3 -ffast-math -pthread scripts/fit.cpp -lz -o "$work/fit"
ffmpeg -v error -nostdin -i public/reference.mp4 -an -vf 'scale=in_color_matrix=bt709:out_range=full,format=rgb24' -fps_mode passthrough -frames:v "$count" -f rawvideo - | "$work/fit" "$dest" "$count"
