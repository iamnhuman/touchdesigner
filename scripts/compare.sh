#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/cloud-compare.XXXXXX")
trap 'rm -f "$work/compare"; rmdir "$work"' EXIT
"${CXX:-c++}" -std=c++17 -O3 -ffast-math -pthread scripts/compare.cpp -lz -o "$work/compare"
ffmpeg -v error -nostdin -i public/reference.mp4 -an -vf 'scale=in_color_matrix=bt709:out_range=full,format=rgb24' -fps_mode passthrough -f rawvideo - | "$work/compare"
