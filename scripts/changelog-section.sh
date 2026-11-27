#!/usr/bin/env bash
# Prints the CHANGELOG.md section of one version (the lines under its
# "## [x.y.z]" heading, up to the next "## " heading), or a short fallback.
set -euo pipefail
version="$1"
notes="$(awk -v v="$version" '
  /^## / { if (inside) exit; if (index($0, "[" v "]") == 4) { inside = 1; next } }
  inside { print }
' CHANGELOG.md 2>/dev/null || true)"
if [ -n "$(printf '%s' "$notes" | tr -d '[:space:]')" ]; then
  printf '%s\n' "$notes"
else
  echo "Release ${version}. See CHANGELOG.md for details."
fi
