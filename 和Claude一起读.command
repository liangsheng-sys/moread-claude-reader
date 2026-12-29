#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
./启动阅读器.command --no-open && exec node scripts/companion.mjs "$@"
