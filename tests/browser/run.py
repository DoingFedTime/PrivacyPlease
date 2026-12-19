#!/usr/bin/env python3
"""Runs browser suites against an unpacked extension.

  python3 tests/browser/run.py --browser chromium|firefox --ext build/chrome|build/firefox [--suite name ...]

Needs: python3 with playwright (Chromium) or selenium and geckodriver (Firefox), and openssl. Headless; every request
the browser makes goes to the local MockWeb proxy. --ext accepts any build, so the same suite can be run against
an older build to see it fail.
"""
import argparse
import importlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import Check  # noqa: E402
from drivers import make_driver  # noqa: E402
from mockweb import MockWeb  # noqa: E402

SUITES = ['network', 'health', 'controls', 'allcontrols', 'redirects', 'wikipedia', 'optionalsites', 'backup', 'original', 'custom', 'rules', 'addons', 'hostile', 'regex', 'concurrent', 'selfcheck', 'narrow', 'dead', 'targets', 'frontends', 'failover', 'customfailover', 'setup']
# not in the default run: needs AXE_CORE_JS (a path to axe.min.js)
OPTIONAL = ['a11y']
# helper add-ons a suite needs loaded next to the extension
HELPERS = {'addons': 'helpers/youtube-addon'}


def fresh_settings(drv):
    """Puts the extension back to its defaults, so that what one suite changes does not leak into the next."""
    tab = drv.ext_tab('html/options.html')
    try:
        tab.eval('''if (typeof PP === 'undefined') return null;  // an older page that does not know the messages
          const api = globalThis.browser || chrome;
          await api.runtime.sendMessage({ action: 'clearHealth' });
          return await api.runtime.sendMessage({ action: 'reset' });''')
    finally:
        tab.close()


def granted_copy(ext, scratch):
    """A copy of the extension with its optional host permissions moved into host_permissions. Chromium cannot accept the
    permission prompt headless, so this is the state it ends in once the user has agreed."""
    dest = Path(tempfile.mkdtemp(prefix='pp-granted-', dir=scratch)) / 'ext'
    shutil.copytree(ext, dest)
    manifest = json.loads((dest / 'manifest.json').read_text())
    manifest['host_permissions'] += manifest.pop('optional_host_permissions', [])
    (dest / 'manifest.json').write_text(json.dumps(manifest, indent=2))
    return str(dest)


def with_axe(ext, scratch):
    """A copy of the extension with axe-core next to its pages (the pages load it with a script tag, as the extension's own policy requires)."""
    src = os.environ.get('AXE_CORE_JS')
    if not src:
        raise SystemExit('the a11y suite needs AXE_CORE_JS, the path of axe.min.js')
    dest = Path(tempfile.mkdtemp(prefix='pp-axe-', dir=scratch)) / 'ext'
    shutil.copytree(ext, dest)
    shutil.copy(src, dest / 'axe.min.js')
    return str(dest)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--browser', required=True, choices=['chromium', 'firefox'])
    ap.add_argument('--ext', required=True)
    ap.add_argument('--suite', nargs='*', default=None)
    ap.add_argument('--headed', action='store_true',
                    help='Chromium on the display in DISPLAY (a private Xvfb) instead of headless, so that the suites can answer its permission prompts (xdotool and ImageMagick needed)')
    ap.add_argument('--grant-optional', action='store_true',
                    help='run a copy whose optional host permissions are already granted (the state after the user agrees)')
    args = ap.parse_args()
    names = args.suite or SUITES
    scratch = os.environ.get('TMPDIR') or tempfile.gettempdir()
    mock = MockWeb()
    if 'a11y' in names:
        args.ext = with_axe(args.ext, scratch)
    if args.grant_optional:
        args.ext = granted_copy(args.ext, scratch)
    extras = [Path(__file__).resolve().parent / HELPERS[n] for n in names if n in HELPERS]
    if args.headed and args.browser != 'chromium':
        raise SystemExit('--headed is for Chromium; Firefox answers its prompts headless')
    if args.headed and not os.environ.get('DISPLAY'):
        raise SystemExit('--headed needs DISPLAY (run it under xvfb-run)')
    drv = make_driver(args.browser, args.ext, mock, scratch, extras=extras, headed=args.headed)
    ck = Check(f'{args.browser} {Path(args.ext).resolve().parent.name}/{Path(args.ext).name}')
    try:
        drv.start()
        for n in names:
            mod = importlib.import_module('suites.' + n)
            fresh_settings(drv)
            mod.run(drv, mock, ck)
    finally:
        try:
            drv.stop()
        finally:
            mock.stop()
    return ck.summary()


if __name__ == '__main__':
    sys.exit(main())
