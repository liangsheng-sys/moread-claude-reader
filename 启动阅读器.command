#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
if ! command -v node >/dev/null; then
  echo "请先安装 Node.js 24 LTS，再重新打开终端。Install Node.js 24 from https://nodejs.org/ and reopen Terminal."
  exit 1
fi
node scripts/ensure-deps.mjs && exec node scripts/launch.mjs "$@"
