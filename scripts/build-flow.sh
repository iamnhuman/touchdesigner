#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
input=${1:-public/reference.mp4}
output=${2:-public/flow.bin}
work=$(mktemp -d "${TMPDIR:-/tmp}/darkstar-flow.XXXXXX")
trap 'rm -f "$work/flow" "$work/flow.bin"; rmdir "$work"' EXIT

size=$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate -of csv=p=0 "$input")
if [[ $size != '720,1280,30/1' ]]; then
  echo "Expected a 720×1280 reference at 30 fps, got $size" >&2
  exit 1
fi
"${CXX:-c++}" -std=c++17 -O3 -ffast-math -pthread scripts/flow.cpp -o "$work/flow"
ffmpeg -loglevel error -nostdin -i "$input" -map 0:v:0 -an \
  -vf 'scale=360:640:flags=area,format=gray' -fps_mode passthrough -f rawvideo - \
  | "$work/flow" > "$work/flow.bin"
mv "$work/flow.bin" "$output"
