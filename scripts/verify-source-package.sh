#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
sha=$(git rev-parse HEAD)
version=$(git show HEAD:package.json | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+][A-Za-z0-9.-]+)?$ ]]
name="omh-mcp-bridge-${version}-${sha:0:12}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p dist "$tmp/unpack"
for n in first second; do
  git archive --format=tar --prefix="$name/" "$sha" | gzip -n > "$tmp/$n.tar.gz"
done
cmp "$tmp/first.tar.gz" "$tmp/second.tar.gz"
tar -xzf "$tmp/first.tar.gz" -C "$tmp/unpack"
(
  cd "$tmp/unpack/$name"
  test -f package-lock.json
  test -f evidence/query.py
  test -f evidence/server.mjs
  test -f LICENSE
  npm ci --ignore-scripts --no-audit --no-fund
  npm run check
  TEST_PYTHON="$(command -v python3)" npm test
)
cp "$tmp/first.tar.gz" "dist/$name.tar.gz"
(
  cd dist
  sha256sum "$name.tar.gz" > SHA256SUMS
  sha256sum -c SHA256SUMS
  printf 'version=%s\ncommit=%s\n' "$version" "$sha" > BUILD-IDENTITY.txt
)
