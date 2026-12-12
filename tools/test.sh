#!/usr/bin/env bash
# Alle Tests lokal ausführen (wie in GitHub Actions)
set -euo pipefail
cd "$(dirname "$0")/.."
for f in *.js; do node --check "$f"; done
node --test --experimental-test-coverage --test-coverage-include=core.js \
  --test-coverage-lines=95 --test-coverage-branches=85 --test-coverage-functions=95 tests/unit/*.test.mjs
tests/sql/run.sh | tail -2
# Parallel, wenn pytest-xdist installiert ist (wie in CI), sonst seriell
PAR=$(python3 -c "import xdist" 2>/dev/null && echo "-n auto" || true)
COVERAGE_MIN=90 python3 -m pytest tests/tools tests/e2e -q $PAR
