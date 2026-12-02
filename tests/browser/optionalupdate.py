#!/usr/bin/env python3
"""What an update does to sites whose host access moved from required to optional (Stack Overflow, Tumblr, Twitch).

  python3 tests/browser/optionalupdate.py --browser chromium --from <unpacked Chrome 1.0.x folder> --to build/chrome
  python3 tests/browser/optionalupdate.py --browser firefox --from <1.0.0 package or unpacked 1.0.4 Firefox folder> --to build/firefox [--saved]

The old build runs in a profile and is asked to redirect addresses of the three sites. The same profile then starts on the
new build, which lists those hosts as optional. Every address the old build redirected must still be redirected, or the
extension must say so in its own pages (the update note in Options and in the popup) and offer to ask again; one that stops
without a word is the failure this test is for. Which addresses the old build redirected is found by running it, so an old build
that never had them (Firefox 1.0.0, Chrome 1.0.2) has nothing to lose, and the test then shows that nothing was asked of that user.
A site that kept working must not be offered an "Allow access" button.

--saved presses Save in the old Options page first, so the settings travel as saved settings and not only as an update.
--revoke takes the access of those three sites away between the two builds (Chromium: the new build's manifest leaves the three
sites out; Firefox: the grant the old version held is removed from the browser's permission store). Redirects then stop, and the
check is expected to fail, which shows that it notices a stop.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import Check  # noqa: E402
from drivers import make_driver  # noqa: E402
from mockweb import MockWeb  # noqa: E402
from suites import common as c  # noqa: E402

# addresses of the three sites that the Chrome and Firefox 1.0.4 builds redirected, and one site that has always been required
THREE = {
    'stackoverflow.com': ['https://stackoverflow.com/questions/11227809/why-is-processing-a-sorted-array-faster'],
    'tumblr.com': ['https://www.tumblr.com/staff', 'https://blog.tumblr.com/post/1'],
    'twitch.tv': ['https://www.twitch.tv/twitch'],
}
CONTROL = 'https://www.reddit.com/r/privacy/'
LABELS = {'stackoverflow.com': 'Stack Overflow', 'tumblr.com': 'Tumblr', 'twitch.tv': 'Twitch'}
API = '(globalThis.browser || chrome)'


def redirected(drv, urls):
    """{address: True when the tab ended on another host than it started on}."""
    return {u: urlsplit(c.visit(drv, u)).hostname != urlsplit(u).hostname for u in urls}


def granted_hosts(tab):
    return sorted(h for h in tab.eval(f'return (await {API}.permissions.getAll()).origins || []') if any(k.split('.')[0] in h for k in THREE))


def save_old_settings(drv, ck):
    tab = drv.ext_tab('html/options.html')
    time.sleep(1)
    tab.goto(tab.url)  # Chrome 1.0.x answers its first request before its settings are loaded; a reload fills the page
    ck.ok(c.wait_for(tab, 'return document.querySelectorAll(".site-card").length >= 9'), 'old Options lists its sites')
    tab.click('#save-btn')
    time.sleep(1.5)
    stored = tab.eval(f'return await {API}.storage.sync.get(null)')
    ck.ok(bool(stored), 'old build saved its settings in storage.sync: ' + json.dumps(stored)[:200])
    tab.close()


def manifest_without_the_three(build, work):
    """A copy of `build` whose manifest does not mention the three sites, so the access the old version held cannot carry over."""
    dest = work / 'new-without-hosts'
    shutil.copytree(build, dest)
    manifest = json.loads((dest / 'manifest.json').read_text())
    dropped = tuple(s.split('.')[0] for s in THREE)
    for key in ('host_permissions', 'optional_host_permissions'):
        manifest[key] = [p for p in manifest.get(key, []) if not any(d in p for d in dropped)]
    (dest / 'manifest.json').write_text(json.dumps(manifest, indent=2))
    return str(dest)


def revoke_firefox_grants(drv):
    """Removes what the old version was granted for the three sites from Firefox's permission store (as if the update dropped it)."""
    origins = [f'*://*.{site}/*' for site in THREE]
    drv.d.set_context('chrome')
    try:
        drv.d.execute_script(
            "const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');"
            "return ExtensionPermissions.remove(arguments[0], { permissions: [], origins: arguments[1] });", drv.gecko_id, origins)
    finally:
        drv.d.set_context('content')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--browser', required=True, choices=['chromium', 'firefox'])
    ap.add_argument('--from', dest='old', required=True)
    ap.add_argument('--to', dest='new', required=True)
    ap.add_argument('--saved', action='store_true')
    ap.add_argument('--revoke', action='store_true')
    args = ap.parse_args()
    scratch = os.environ.get('TMPDIR') or tempfile.gettempdir()
    mock = MockWeb()
    ck = Check(f'optional update {args.browser} from {Path(args.old).name}{" saved" if args.saved else ""}{" revoked" if args.revoke else ""}')
    work = Path(tempfile.mkdtemp(prefix='pp-optupd-', dir=scratch))
    profile = work / 'profile'
    profile.mkdir()
    new = manifest_without_the_three(args.new, work) if args.revoke and args.browser == 'chromium' else str(Path(args.new).resolve())
    ext = args.old
    if args.browser == 'chromium':
        ext = str(work / 'ext')
        shutil.copytree(args.old, ext)
    drv = None
    try:
        ck.section('Old build')
        drv = make_driver(args.browser, ext, mock, scratch, str(profile))
        drv.start()
        time.sleep(2)
        if args.saved:
            save_old_settings(drv, ck)
        tab = drv.ext_tab('html/options.html')
        print('  old build holds access to:', granted_hosts(tab))
        tab.close()
        every = [u for urls in THREE.values() for u in urls] + [CONTROL]
        before = redirected(drv, every)
        print('  old build redirects:', before)
        ck.ok(before[CONTROL], 'the old build redirects the control site (Reddit), so a redirect can be seen here')
        had = {site for site, urls in THREE.items() if any(before[u] for u in urls)}
        if args.revoke and args.browser == 'firefox':
            revoke_firefox_grants(drv)
        drv.stop()
        drv = None

        ck.section('Same profile on the new build')
        if args.browser == 'chromium':
            subprocess.run(['rsync', '-a', '--delete', new + '/', ext + '/'], check=True)
            # a store update registers the new worker; a folder reloaded from disk would keep the old worker script cached
            shutil.rmtree(profile / 'Default' / 'Service Worker', ignore_errors=True)
            drv = make_driver(args.browser, ext, mock, scratch, str(profile))
        else:
            drv = make_driver(args.browser, new, mock, scratch, str(profile))
        drv.start()
        time.sleep(2)
        c.wait_ready(drv)
        opts = c.options(drv)
        state = opts.eval(f'return (await {API}.runtime.sendMessage({{ action: "getSettings" }})).result')
        print('  new build holds access to:', granted_hosts(opts))
        after = redirected(drv, every)
        print('  new build redirects:', after)
        ck.ok(after[CONTROL], 'the new build redirects the control site (Reddit)')
        stopped = sorted(s for s in had if not all(after[u] for u in THREE[s] if before[u]))
        print('  had them:', sorted(had) or 'none (the old build never offered them: nothing to lose, nothing to ask)')
        print('  stopped with the update:', stopped or 'none')
        for site in sorted(had - set(stopped)):
            # a site that works as before is not asked about again
            ck.eq(state['sites'][site]['needsPermission'], False, f'{site} kept working, so it does not say it needs permission')
            ck.eq(opts.count(f'.site-card[data-site="{site}"] .allow-btn'), 0, f'{site} kept working, so its card has no "Allow access" button')
        if stopped:
            names = [LABELS[s] for s in stopped]
            # A site can also stop because the update switched it off (it ships off now, and was on only by default): that has its own
            # line in the note, and the site still holds its access, so there is nothing to allow.
            switched = [s for s in stopped if not state['sites'][s]['enabled'] and LABELS[s] in ((state.get('notice') or {}).get('switchedOff') or [])]
            asking = [s for s in stopped if s not in switched]
            ck.ok(bool(state.get('notice')), f'{names} stopped: the update leaves a note for the user')
            ck.ok(c.wait_for(opts, 'return !document.getElementById("update-note").hidden'), 'Options shows the note')
            text = opts.eval('return document.getElementById("update-note-list").textContent')
            ck.ok(all(n in text for n in names), f'the Options note names {names}: {text}')
            if asking:
                ck.ok('permission' in text, f'and says that {[LABELS[s] for s in asking]} need a permission: {text}')
            if switched:
                ck.ok('Switched off' in text, f'and says that {[LABELS[s] for s in switched]} were switched off: {text}')
            for site in asking:
                ck.eq(opts.count(f'.site-card[data-site="{site}"] .allow-btn'), 1, f'{site}: its card offers "Allow access"')
            for site in switched:
                ck.eq(state['sites'][site]['needsPermission'], False, f'{site}: it was switched off and still holds its access')
            pop = c.popup(drv)
            ptext = pop.eval('return document.getElementById("notice-text").textContent')
            ck.ok(all(n in ptext for n in names), 'the popup note names them: ' + ptext)
            pop.close()
        opts.close()
    finally:
        if drv:
            drv.stop()
        mock.stop()
    return ck.summary()


if __name__ == '__main__':
    sys.exit(main())
