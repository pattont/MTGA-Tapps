#!/bin/bash
# Double-click from Finder. Always prefer this checkout's Python sources.
set -eu
cd "$(dirname "$0")"
for python in venv/bin/python .venv/bin/python ../MTGA-Tapps/venv/bin/python python3; do
    if command -v "$python" >/dev/null 2>&1; then
        exec "$python" scripts/parser_shadow.py --open "$@"
    fi
done
echo "Install Python and the tracker dependencies first."
exit 1
