#!/bin/bash
# Runs a script with the browser inside its own network namespace: root of a new user namespace, a loopback and nothing else, so no
# address outside this computer can be reached whatever the browser does (a start page, an update check, a dictionary download).
# The whole run is held to 8 GB of memory and no swap.
#   media/film.sh python3 media/scenes/takes.py PACKAGE_DIR OUT_DIR [take ...]
exec systemd-run --user --scope -p MemoryMax=8G -p MemorySwapMax=0 --quiet -- unshare -rn bash -c 'ip link set lo up && exec "$@"' _ "$@"
