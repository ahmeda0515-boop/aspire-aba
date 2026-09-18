#!/bin/bash
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "$CLAUDE_PROJECT_DIR"

# --legacy-peer-deps works around an npm arborist crash
# ("Cannot read properties of null (reading 'edgesOut')") seen with this
# dependency graph on npm 10.x. `npm install` (not `ci`) so repeat runs
# reuse the cached node_modules.
npm install --legacy-peer-deps
