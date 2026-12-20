#!/bin/bash
# Wrapper for homey-cli that loads .env and forwards all args
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -f "$SCRIPT_DIR/.env" ]; then
    set -a
    source "$SCRIPT_DIR/.env"
    set +a
fi

node "$SCRIPT_DIR/src/cli.js" "$@"
