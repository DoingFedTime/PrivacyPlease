#!/usr/bin/env python3
"""Update tests: run an older build, save settings through its own page, restart the same profile on the new build.

  python3 tests/browser/upgrade.py --browser firefox --from live.xpi --to build/firefox [--save-fixture file.json]
  python3 tests/browser/upgrade.py --browser chromium --from <1.0.4 chrome folder> --to build/chrome
  python3 tests/browser/upgrade.py --browser chromium --from <1.0.0 or 1.0.2 chrome folder> --to build/chrome --no-custom

The old build is whatever the caller points at (the published Firefox 1.0.0 package, the 1.0.4 sources). The settings
the new build starts from are written by that build's own options page, not made up by the test.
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import Check  # noqa: E402
from drivers import make_driver  # noqa: E402
from mockweb import MockWeb  # noqa: E402


def wait_for(tab, body, seconds=15):
    end = time.time() + seconds
    while time.time() < end:
        if tab.eval(body):
            return True
        time.sleep(0.2)
    return False


def set_toggle(tab, site, on):
    tab.eval(f'''const t = document.querySelector('.site-toggle[data-site="{site}"], .site-card[data-site="{site}"] .site-toggle');
      if (t.checked !== {str(on).lower()}) t.click();''')


def choose(tab, site, url):
    return tab.eval(f'''const s = document.getElementById("instance-{site}");
      if (![...s.options].some((o) => o.value === {json.dumps(url)})) return false;
      s.value = {json.dumps(url)}; s.dispatchEvent(new Event("change")); return true;''')


def options_urls(tab, site):
    return tab.eval(f'return [...document.getElementById("instance-{site}").options].map((o) => o.value)')


def new_state(drv):
    tab = drv.ext_tab('html/options.html')
    wait_for(tab, 'return document.querySelectorAll(".site-card").length >= 13')
    state = tab.eval('''const r = await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" }); return r.ok ? r.result : r''')
    if 'sites' not in state:
        raise RuntimeError('the new build did not answer getSettings: ' + json.dumps(state)[:300])
    return tab, state


def firefox_live(args, ck, mock, scratch):
    profile = tempfile.mkdtemp(prefix='pp-upgrade-ff-', dir=scratch)
    ck.section('Old build: published Firefox package, settings saved through its own Options page')
    old = make_driver('firefox', args.old, mock, scratch, profile)
    old.start()
    tab = old.ext_tab('html/options.html')
    ck.ok(wait_for(tab, 'return document.querySelectorAll(".site-card").length >= 13'), 'old Options lists its sites')
    set_toggle(tab, 'youtube.com', False)
    set_toggle(tab, 'instagram.com', False)
    chosen = {}
    # yewtu.be and search.disroot.org are still offered by the new build, teddit.net and nitter.fdn.fr are not; yewtu.be was also
    # the default of 1.0.0, so it counts as never picked and follows the new default
    for site, url in [('youtube.com', 'https://yewtu.be'), ('reddit.com', 'https://teddit.net'), ('google.com', 'https://search.disroot.org'),
                      ('twitter.com', 'https://nitter.fdn.fr')]:
        if choose(tab, site, url):
            chosen[site] = url
    ck.ok(len(chosen) == 4, f'the old page offers every instance the test picks ({sorted(chosen)})')
    tab.click('#save-btn')
    time.sleep(1.5)
    saved = tab.eval('return (await browser.storage.sync.get("redirectSettings")).redirectSettings')
    ck.ok(isinstance(saved, dict) and saved.get('youtube.com', {}).get('enabled') is False, 'old build saved redirectSettings in storage.sync')
    if args.save_fixture:
        Path(args.save_fixture).write_text(json.dumps(saved, indent=2, sort_keys=True) + '\n')
    old.stop()

    ck.section('New build, same profile')
    new = make_driver('firefox', args.new, mock, scratch, profile)
    new.start()
    time.sleep(2)
    ck.eq(new.tab_count(), 1, 'the update opened no tab')
    tab, state = new_state(new)
    state['expectRemoved'] = ['TikTok', 'Facebook', 'IMDb', 'Quora']  # Instagram was switched off before the update
    state['expectReplaced'] = ['YouTube', 'Reddit', 'Twitter']  # yewtu.be was the default, teddit.net and nitter.fdn.fr are not offered any more
    sites = state['sites']
    ck.eq(sites['youtube.com']['enabled'], False, 'YouTube stays off')
    ck.eq(sites['reddit.com']['enabled'], True, 'Reddit stays on')
    for site, url in chosen.items():
        kept = url in sites[site]['instances'] and url != 'https://yewtu.be'
        want = url if kept else sites[site]['instances'][0]
        ck.eq(sites[site]['preferredInstance'], want, f'{site}: chosen instance {"kept" if kept else "replaced by the new default"}')
    ck.ok(state['extensionEnabled'] is True, 'master switch on')
    ck.ok(state['stripTracking'] is True, 'tracking cleanup on by default')
    ck.eq([k for k in ('music.youtube.com', 'translate.google.com', 'stackoverflow.com') if sites[k]['enabled']], [], 'the sites with no public instance were on in 1.0.0 and are off now')
    ck.eq(state['notice']['switchedOff'], ['YouTube Music', 'Google Translate'], 'the note says which two were switched off')
    return new, tab, state


def chromium_104(args, ck, mock, scratch):
    work = Path(tempfile.mkdtemp(prefix='pp-upgrade-ch-', dir=scratch))
    ext, profile = work / 'ext', work / 'profile'
    shutil.copytree(args.old, ext)
    ck.section('Old build: Chrome 1.0.4, settings saved through its own Options page')
    old = make_driver('chromium', ext, mock, scratch, str(profile))
    old.start()
    tab = old.ext_tab('html/options.html')
    time.sleep(1)
    tab.goto(tab.url)  # 1.0.4 answers the first request before its settings are loaded and shows an empty page; a reload fills it
    ck.ok(wait_for(tab, 'return document.querySelectorAll(".site-card").length >= 12'), 'old Options lists its sites')
    if not args.no_custom:
        tab.click('.add-custom-btn[data-site="medium.com"]')
        tab.fill('.add-custom-btn[data-site="medium.com"] + div .custom-instance-input', 'https://my.scribe.example')
        tab.click('.custom-add-btn[data-site="medium.com"]')
        tab.eval('document.getElementById("instance-medium.com").value = "https://my.scribe.example"; document.getElementById("instance-medium.com").dispatchEvent(new Event("change"))')
    set_toggle(tab, 'youtube.com', False)
    chosen = {}
    # 1.0.4 offers these; 1.0.0 and 1.0.2 have shorter lists, so there the test picks the last instance each old page offers
    picks = [('reddit.com', 'https://safereddit.com'), ('google.com', 'https://search.disroot.org'), ('twitter.com', 'https://nitter.poast.org')]
    if args.no_custom:
        picks = [(site, options_urls(tab, site)[-1]) for site, _ in picks]
    for site, url in picks:
        if choose(tab, site, url):
            chosen[site] = url
    ck.ok(len(chosen) == 3, f'the old page offers every instance the test picks ({sorted(chosen)})')
    tab.click('#save-btn')
    time.sleep(1.5)
    saved = tab.eval('return await chrome.storage.sync.get(["extensionEnabled", "siteSettings"])')
    ck.ok(saved.get('siteSettings', {}).get('youtube.com', {}).get('enabled') is False, 'old build saved siteSettings in storage.sync: ' + json.dumps(saved)[:300])
    old.stop()
    # replace the old files with the new build at the same path so the browser sees the same extension (same id, same storage)
    subprocess.run(['rsync', '-a', '--delete', str(Path(args.new).resolve()) + '/', str(ext) + '/'], check=True)
    # A store update installs the new package and registers its worker again. Loading from disk keeps the old worker
    # script cached in the profile, so drop that cache (it is not where settings live) to get the same effect.
    shutil.rmtree(profile / 'Default' / 'Service Worker', ignore_errors=True)
    ck.section('New build at the same path, same profile')
    new = make_driver('chromium', ext, mock, scratch, str(profile))
    new.start()
    time.sleep(2)
    ck.eq(new.tab_count(), 1, 'the update opened no tab')
    tab, state = new_state(new)
    state['expectRemoved'] = ['Instagram', 'TikTok', 'IMDb', 'Quora']  # Chrome 1.0.x never offered Facebook
    state['expectReplaced'] = ['YouTube', 'Twitter']  # yewtu.be was the default, nitter.poast.org is not offered any more
    sites = state['sites']
    ck.eq(sites['youtube.com']['enabled'], False, 'YouTube stays off')
    ck.eq(sites['youtube.com']['preferredInstance'], sites['youtube.com']['instances'][0], 'YouTube was on the old default, so it follows the new one')
    # Chrome 1.0.0 and 1.0.2 had no Google Translate or Stack Overflow yet, so only YouTube Music was on and is switched off
    off = ['YouTube Music'] if args.no_custom else ['YouTube Music', 'Google Translate', 'Stack Overflow']
    ck.eq([k for k in ('music.youtube.com', 'translate.google.com', 'stackoverflow.com') if sites[k]['enabled']], [], 'the sites with no public instance were on and are off now')
    ck.eq(state['notice']['switchedOff'], off, f'the note says which {len(off)} were switched off')
    for site, url in chosen.items():
        kept = url in sites[site]['instances']
        want = url if kept else sites[site]['instances'][0]
        ck.eq(sites[site]['preferredInstance'], want, f'{site}: chosen instance {"kept" if kept else "replaced by the new default"}')
    if not args.no_custom:
        ck.eq(sites['medium.com']['customInstances'], ['https://my.scribe.example'], 'custom instance kept')
        ck.eq(sites['medium.com']['preferredInstance'], 'https://my.scribe.example', 'custom instance still the chosen one')
    return new, tab, state


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--browser', required=True, choices=['chromium', 'firefox'])
    ap.add_argument('--from', dest='old', required=True)
    ap.add_argument('--to', dest='new', required=True)
    ap.add_argument('--save-fixture')
    ap.add_argument('--no-custom', action='store_true', help='Chromium: the old build has no way to add an instance of one\'s own (1.0.0 and 1.0.2), so the test adds none')
    ap.add_argument('--extra', nargs='*', default=['notice'], help='extra checks to run on the upgraded profile (module names in suites/)')
    args = ap.parse_args()
    scratch = os.environ.get('TMPDIR') or tempfile.gettempdir()
    mock = MockWeb()
    ck = Check(f'upgrade {args.browser}')
    drv = None
    try:
        fn = firefox_live if args.browser == 'firefox' else chromium_104
        drv, tab, state = fn(args, ck, mock, scratch)
        import importlib
        for name in args.extra:
            importlib.import_module('suites.' + name).run_upgraded(drv, tab, state, mock, ck)
    finally:
        if drv:
            drv.stop()
        mock.stop()
    return ck.summary()


if __name__ == '__main__':
    sys.exit(main())
