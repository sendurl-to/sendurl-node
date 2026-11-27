#!/usr/bin/env bash
# Decides what the Release workflow does for package.json's version, and
# writes name, version, prerelease, dist_tag, publish, release and target to
# $GITHUB_OUTPUT (or stdout outside Actions). Never prints a token.
#
# - Runs for main only: any other GITHUB_REF fails.
# - The version must be valid semver; a prerelease (x.y.z-…) is published
#   under the npm dist-tag "next" and released as a GitHub prerelease.
# - "Already published" means exactly this version exists on npm. A package
#   or version npm has never seen (404, or an empty answer) means publish. Any
#   other npm failure fails the run rather than guessing.
# - The release targets this run's commit when this run publishes. When the
#   version is already on npm, it targets the commit npm recorded (gitHead),
#   and only if that commit is in this repository; otherwise no release.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"

ref="${GITHUB_REF:-}"
if [ -n "$ref" ] && [ "$ref" != "refs/heads/main" ]; then
  echo "::error::Releases run from main only (this run is on ${ref})."
  exit 1
fi

name="$(node -p "require('./package.json').name")"
version="$(node -p "require('./package.json').version")"

# semver 2.0.0 (the official regex, without the optional "v").
semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(\+([0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*))?$'
if ! [[ "$version" =~ $semver ]]; then
  echo "::error::package.json version is not valid semver: ${version}"
  exit 1
fi
if [[ "$name" =~ [^a-z0-9@/._-] ]]; then
  echo "::error::Unexpected package name: ${name}"
  exit 1
fi

if [[ "$version" == *-* ]]; then
  prerelease=true
  dist_tag=next
else
  prerelease=false
  dist_tag=latest
fi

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

release=true
if [ "$found" = "$version" ]; then
  publish=false
  echo "::notice::${name}@${version} is already published on npm; nothing to publish."
  # Release the commit npm says it was published from, never this run's.
  target="$(npm view "${name}@${version}" gitHead 2>/dev/null | tr -d '[:space:]"' || true)"
  if ! [[ "$target" =~ ^[0-9a-f]{40}$ ]] || ! git cat-file -e "${target}^{commit}" 2>/dev/null; then
    echo "::warning::${name}@${version} has no gitHead that is a commit of this repository (got '${target}'); no tag or release is created."
    target=""
    release=false
  fi
else
  publish=true
  echo "::notice::${name}@${version} is not on npm yet; it will be published (dist-tag ${dist_tag})."
  target="${GITHUB_SHA:-$(git rev-parse HEAD)}"
fi

# Nothing to do when the GitHub Release (and its tag) already exists.
if [ "$release" = true ] && [ -n "${GH_TOKEN:-}" ] && gh release view "v${version}" >/dev/null 2>&1; then
  release=false
fi

{
  echo "name=${name}"
  echo "version=${version}"
  echo "prerelease=${prerelease}"
  echo "dist_tag=${dist_tag}"
  echo "publish=${publish}"
  echo "release=${release}"
  echo "target=${target}"
} >>"$out"
