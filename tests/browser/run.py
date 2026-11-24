#!/usr/bin/env python3
"""Runs browser suites against an unpacked extension.

  python3 tests/browser/run.py --browser chromium|firefox --ext build/chrome|build/firefox [--suite name ...]

Needs: python3 with playwright (Chromium) or selenium and geckodriver (Firefox), and openssl. Headless; every request
the browser makes goes to the local MockWeb proxy. EXT_DIR points at any build, so the same suite can be run against
an older build to see it fail.
"""
import argparse
import importlib
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import Check  # noqa: E402
from drivers import make_driver  # noqa: E402
from mockweb import MockWeb  # noqa: E402

SUITES = ['network', 'controls']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--browser', required=True, choices=['chromium', 'firefox'])
    ap.add_argument('--ext', required=True)
    ap.add_argument('--suite', nargs='*', default=None)
    args = ap.parse_args()
    names = args.suite or SUITES
    scratch = os.environ.get('TMPDIR') or tempfile.gettempdir()
    mock = MockWeb()
    drv = make_driver(args.browser, args.ext, mock, scratch)
    ck = Check(f'{args.browser} {Path(args.ext).resolve().parent.name}/{Path(args.ext).name}')
    try:
        drv.start()
        for n in names:
            mod = importlib.import_module('suites.' + n)
            mod.run(drv, mock, ck)
    finally:
        try:
            drv.stop()
        finally:
            mock.stop()
    return ck.summary()


if __name__ == '__main__':
    sys.exit(main())
