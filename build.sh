#!/usr/bin/env bash
# Builds both extensions from src/ and manifests/ into build/<browser> and packs
# dist/privacy-please-<version>-<browser>.zip. The zips are reproducible: the same
# tree gives the same bytes (sorted entries, fixed timestamps and modes, no extra fields), and an edit always reaches the zip.
# Usage: ./build.sh [--release] [chrome|firefox ...]   (default: both)
# --release first runs tools/release-gate.js, which refuses when the default instance of any site that ships switched on does not show its
# page in the latest browser reading (tools/results/browser-<date>.json). Nothing is built when it refuses. dist/release-gate.txt says
# whether the zips next to it passed the gate: a build without --release is a development build, not a package for a store.
set -euo pipefail
cd "$(dirname "$0")"

export TZ=UTC LC_ALL=C
# Fixed file time for every entry in the zip (2024-01-01 00:00:00 UTC unless SOURCE_DATE_EPOCH is set).
STAMP="${SOURCE_DATE_EPOCH:-1704067200}"
# Output folders (relative to this folder unless absolute).
abs() { case "$1" in /*) printf '%s' "$1" ;; *) printf '%s/%s' "$PWD" "$1" ;; esac; }
OUT_BUILD="$(abs "${BUILD_DIR:-build}")"
OUT_DIST="$(abs "${DIST_DIR:-dist}")"

release=0
if [ "${1:-}" = "--release" ]; then release=1; shift; fi
targets=("$@")
[ ${#targets[@]} -gt 0 ] || targets=(chrome firefox)

version_of() { node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$1"; }

version="$(version_of manifests/chrome.json)"
[ "$version" = "$(version_of manifests/firefox.json)" ] || { echo "build: the two manifests carry different versions" >&2; exit 1; }

gate="release gate: not checked, a development build and not for a store"
if [ "$release" = 1 ]; then
  gate="$(node tools/release-gate.js)" || exit 1
  echo "$gate"
fi

mkdir -p "$OUT_BUILD" "$OUT_DIST"
for target in "${targets[@]}"; do
  [ -f "manifests/$target.json" ] || { echo "build: unknown target $target" >&2; exit 1; }
  dir="$OUT_BUILD/$target"
  mkdir -p "$dir"
  # Nothing is taken over from an earlier build on the strength of a file's size and time: every file in the folder gets the
  # same fixed time, so an edit that keeps a file's size would look like no edit at all. The folder is mirrored from the sources
  # by content (stale files are dropped), and the zip is written as a new file and then put in place of the old one.
  rsync -a --checksum --delete --chmod=D755,F644 --exclude=/manifest.json --exclude=/LICENSE src/ "$dir/"
  install -m 644 "manifests/$target.json" "$dir/manifest.json"
  install -m 644 LICENSE "$dir/LICENSE"
  find "$dir" -exec touch -d "@$STAMP" {} +
  zip_path="$OUT_DIST/privacy-please-$version-$target.zip"
  part="$(mktemp -u "$OUT_DIST/.privacy-please-$target.XXXXXX")"
  (cd "$dir" && find . -type f | sed 's|^\./||' | sort | zip -X -D -q -@ "$part")
  mv -f "$part" "$zip_path"
  echo "built $zip_path"
done
printf '%s (built here: %s)\n' "$gate" "${targets[*]}" > "$OUT_DIST/release-gate.txt"
(cd "$OUT_DIST" && sha256sum privacy-please-"$version"-*.zip > SHA256SUMS)
