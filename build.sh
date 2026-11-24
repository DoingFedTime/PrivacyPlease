#!/usr/bin/env bash
# Builds both extensions from src/ and manifests/ into build/<browser> and packs
# dist/privacy-please-<version>-<browser>.zip. The zips are reproducible: the same
# tree gives the same bytes (sorted entries, fixed timestamps and modes, no extra fields).
# Usage: ./build.sh [chrome|firefox ...]   (default: both)
set -euo pipefail
cd "$(dirname "$0")"

export TZ=UTC LC_ALL=C
# Fixed file time for every entry in the zip (2024-01-01 00:00:00 UTC unless SOURCE_DATE_EPOCH is set).
STAMP="${SOURCE_DATE_EPOCH:-1704067200}"
# Output folders (relative to this folder unless absolute).
abs() { case "$1" in /*) printf '%s' "$1" ;; *) printf '%s/%s' "$PWD" "$1" ;; esac; }
OUT_BUILD="$(abs "${BUILD_DIR:-build}")"
OUT_DIST="$(abs "${DIST_DIR:-dist}")"

targets=("$@")
[ ${#targets[@]} -gt 0 ] || targets=(chrome firefox)

version_of() { node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$1"; }

version="$(version_of manifests/chrome.json)"
[ "$version" = "$(version_of manifests/firefox.json)" ] || { echo "build: the two manifests carry different versions" >&2; exit 1; }

mkdir -p "$OUT_BUILD" "$OUT_DIST"
for target in "${targets[@]}"; do
  [ -f "manifests/$target.json" ] || { echo "build: unknown target $target" >&2; exit 1; }
  dir="$OUT_BUILD/$target"
  mkdir -p "$dir"
  # Mirror the sources into the build folder (stale files from an earlier build are dropped), then add the manifest and licence.
  rsync -a --delete --chmod=D755,F644 --exclude=/manifest.json --exclude=/LICENSE src/ "$dir/"
  install -m 644 "manifests/$target.json" "$dir/manifest.json"
  install -m 644 LICENSE "$dir/LICENSE"
  find "$dir" -exec touch -d "@$STAMP" {} +
  zip_path="$OUT_DIST/privacy-please-$version-$target.zip"
  # -FS makes zip rewrite an existing archive to exactly this file list.
  (cd "$dir" && find . -type f | sed 's|^\./||' | sort | zip -X -D -q -FS -@ "$zip_path")
  echo "built $zip_path"
done
(cd "$OUT_DIST" && sha256sum privacy-please-"$version"-*.zip > SHA256SUMS)
