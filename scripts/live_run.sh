#!/bin/bash
# The war room's L: one fresh live run on Novita. web/serve.py starts this file with no arguments;
# nothing from a request reaches it. Keys come from the Keychain and are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/keys.sh
exec uv run cybersyn run --name live --attacks 17 --days 3 --only invoice
