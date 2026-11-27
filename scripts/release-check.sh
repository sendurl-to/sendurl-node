#!/usr/bin/env bash
# Decides whether package.json's version still needs publishing to npm, and
# whether its GitHub Release is missing. Writes name, version, publish and
# release to $GITHUB_OUTPUT (or stdout outside Actions). Never prints a token.
#
# "Already published" means exactly this version exists on npm. A package or
# version npm has never seen (404, or an empty answer) means publish. Any
# other npm failure fails the run rather than guessing.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"
name="$(node -p "require('./package.json').name")"
version="$(node -p "require('./package.json').version")"

err="$(mktemp)"
trap 'rm -f "$err"' EXIT
if found="$(npm view "${name}@${version}" version 2>"$err")"; then
  found="$(printf '%s' "$found" | tr -d '[:space:]"')"
else
  if grep -qE 'E404|404 Not Found|is not in this registry' "$err"; then
    found=""
  else
    echo "::error::npm view ${name}@${version} failed:"
    cat "$err" >&2
    exit 1
  fi
fi

if [ "$found" = "$version" ]; then
  publish=false
  echo "::notice::${name}@${version} is already published on npm; nothing to publish."
else
  publish=true
  echo "::notice::${name}@${version} is not on npm yet; it will be published."
fi

# The GitHub Release (and its tag) for this version, when gh can tell.
release=true
if [ -n "${GH_TOKEN:-}" ] && gh release view "v${version}" >/dev/null 2>&1; then
  release=false
fi

{
  echo "name=${name}"
  echo "version=${version}"
  echo "publish=${publish}"
  echo "release=${release}"
} >>"$out"
