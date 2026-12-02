#!/usr/bin/env python3
"""What a store update would ask the user, as far as a browser tells.

  python3 tests/browser/permissions.py --browser chromium [--manifest manifests/chrome.json]
  python3 tests/browser/permissions.py --browser firefox --live-xpi <published 1.0.0 package> --ext build/firefox

Chromium: the browser's own permission warnings (chrome.management.getPermissionWarningsByManifest, asked through a tiny
helper extension that is not shipped) for the manifests of the earlier Chrome releases in this repository's history and for
the new one, plus which of the new required host patterns the old ones do not already cover. An update that adds a warning
makes Chrome switch the extension off until the user agrees.
Firefox: Firefox's own comparison (ExtensionData.comparePermissions) of the published package against the new one, and the
text its prompt would show. A declined update keeps the old version.
"""
import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import Check  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
HELPER = REPO / 'tests' / 'browser' / 'helpers' / 'warnings'
# Chrome releases in the public history: the first listing (1.0.0 and 1.0.2 share a host set), the last 1.0.x and 1.1.1
OLD_CHROME = 'chrome/privacy-please-chrome/manifest.json'
CHROME_BASELINES = [('1.0.2', '9d6effb', OLD_CHROME), ('1.0.4', 'df7a554', OLD_CHROME), ('1.1.1', 'ae5dff3', 'manifests/chrome.json')]
ANY_SITE = '*://*/*'


def git_show(rev, path):
    return subprocess.run(['git', '-C', str(REPO), 'show', f'{rev}:{path}'], check=True, capture_output=True, text=True).stdout


def host_of(pattern):
    return pattern.split('://', 1)[1].split('/', 1)[0]


def covers(old_pattern, new_pattern):
    old, new = host_of(old_pattern), host_of(new_pattern)
    if old == new:
        return True
    if old.startswith('*.'):
        base = old[2:]
        return new == base or new.endswith('.' + base) or (new.startswith('*.') and new[2:].endswith(base))
    return False


def uncovered(old_patterns, new_patterns):
    return [n for n in new_patterns if not any(covers(o, n) for o in old_patterns)]


def chromium(args, ck):
    from playwright.sync_api import sync_playwright
    new = json.loads(Path(args.manifest).read_text())
    baselines = [(v, json.loads(git_show(rev, path))) for v, rev, path in CHROME_BASELINES]
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            tempfile.mkdtemp(prefix='pp-warn-'), channel='chromium', headless=True, ignore_default_args=['--disable-extensions'],
            args=[f'--disable-extensions-except={HELPER}', f'--load-extension={HELPER}', '--disable-features=DisableLoadExtensionCommandLineSwitch'])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)
        page = ctx.new_page()
        page.goto(f'chrome-extension://{sw.url.split("/")[2]}/page.html')

        def warnings(manifest):
            r = page.evaluate('async (m) => await chrome.runtime.sendMessage({ manifest: m })', json.dumps(manifest))
            if not r['ok']:
                raise RuntimeError(r['error'])
            return r['warnings']

        new_warn = warnings(new)
        print(f'new {new["version"]}: {new_warn}')
        ck.ok('Block content on any page' not in new_warn, 'the "Block content on any page" warning is gone')
        if ANY_SITE in new.get('optional_host_permissions', []):
            # Custom redirects list every site as an optional host permission. It must carry no warning, and the control shows that the
            # same pattern as a required host would: the helper really does see a broad host.
            ck.ok(ANY_SITE not in new.get('host_permissions', []), 'any site is not among the required hosts')
            without = dict(new, optional_host_permissions=[p for p in new['optional_host_permissions'] if p != ANY_SITE])
            ck.eq(warnings(without), new_warn, 'taking the optional any-site entry out changes no warning: it carries none')
            required = dict(new, host_permissions=new['host_permissions'] + [ANY_SITE])
            broad = [w for w in warnings(required) if w not in new_warn]
            print(f'  control, the same pattern as a required host: {broad}')
            ck.ok(len(broad) > 0, 'the same pattern as a required host would add a warning (the check can see it)')
        for version, old in baselines:
            old_warn = warnings(old)
            ck.section(f'Chrome update from {version}')
            print(f'  {version} warnings: {old_warn}')
            ck.eq([w for w in new_warn if w not in old_warn], [], f'the update adds no permission warning over {version}')
            for perm in sorted(set(new.get('permissions', [])) - set(old.get('permissions', []))):
                # a permission with a different name is only a problem if it carries a warning of its own
                alone = warnings({'manifest_version': 3, 'name': 'x', 'version': '1', 'permissions': [perm]})
                print(f'  new API permission over {version}: {perm}, warnings {alone}')
                ck.eq(alone, [], f'the new API permission {perm} shows no warning')
            added = uncovered(old.get('host_permissions', []), new.get('host_permissions', []))
            print(f'  hosts {version} does not cover: {added or "none"}')
            if version in ('1.0.4', '1.1.1'):
                ck.eq(added, [], f'every required host is already covered by {version}')
            if version == '1.1.1':
                ck.eq(sorted(new.get('host_permissions', [])), sorted(old.get('host_permissions', [])), 'the required hosts are the same as in 1.1.1')
                ck.eq(sorted(new.get('permissions', [])), sorted(old.get('permissions', [])), 'and so are the API permissions')
        ctx.close()
    print('\nNote: the published Chrome version is not readable without the developer dashboard. If it is 1.0.2, the hosts listed above for 1.0.2 are new to those users.')


def firefox(args, ck):
    from selenium import webdriver
    from selenium.webdriver.firefox.options import Options
    from selenium.webdriver.firefox.service import Service
    opts = Options()
    opts.add_argument('-headless')
    d = webdriver.Firefox(options=opts, service=Service(service_args=['--allow-system-access']))
    d.set_context('chrome')
    js = """
      const done = arguments[arguments.length - 1];
      (async () => {
        const { ExtensionData } = ChromeUtils.importESModule('resource://gre/modules/Extension.sys.mjs');
        const load = async (uri) => {
          const data = await ExtensionData.constructAsync({ rootURI: Services.io.newURI(uri), checkPrivileged: () => false });
          await data.loadManifest();
          return data;
        };
        const oldD = await load(arguments[0]);
        const newD = await load(arguments[1]);
        // a Manifest V2 package lists its hosts among the required permissions, a Manifest V3 one under host_permissions
        const oldP = oldD.manifestVersion === 2 ? oldD.getRequiredPermissions() : oldD.getRequestedPermissions();
        const newP = newD.manifestVersion === 2 ? newD.getRequiredPermissions() : newD.getRequestedPermissions();
        const diff = ExtensionData.comparePermissions(oldP, newP);
        const fmt = await ExtensionData.formatPermissionStrings({ permissions: diff, optionalPermissions: { permissions: [], origins: [] } }, { collapseOrigins: true });
        // control: the broad pattern as a required host, to show that the comparison would list it
        const wide = { permissions: newP.permissions.slice(), origins: newP.origins.concat(['*://*/*']) };
        const wideDiff = ExtensionData.comparePermissions(oldP, wide);
        const wideFmt = await ExtensionData.formatPermissionStrings({ permissions: wideDiff, optionalPermissions: { permissions: [], origins: [] } }, { collapseOrigins: true });
        return { diff, text: fmt.msgs, wideText: wideFmt.msgs, optional: newD.manifest.optional_host_permissions || [], requiredOrigins: newP.origins, oldVersion: oldD.manifest.version, newVersion: newD.manifest.version };
      })().then(done, (e) => done({ error: String(e) }));
    """
    live = Path(args.live_xpi).resolve()
    out = d.execute_async_script(js, f'jar:file://{live}!/', Path(args.ext).resolve().as_uri() + '/')
    d.quit()
    if 'error' in out:
        raise RuntimeError(out['error'])
    ck.section(f'Firefox update from the published {out["oldVersion"]} to {out["newVersion"]}')
    print('  the update prompt would list:')
    for line in out['text']:
        print('    ' + line)
    ck.eq(out['diff']['permissions'], [], 'no new API permission')
    ck.eq(out['diff']['data_collection'], [], 'no data collection to agree to')
    added = sorted({o.replace('*://', '').replace('www.', '').replace('*.', '').split('/')[0] for o in out['diff']['origins']})
    print('  new domains in the prompt:', added)
    ck.ok(not any(site in o for o in out['diff']['origins'] for site in ('wikipedia', 'stackoverflow', 'tumblr', 'twitch')),
          'Wikipedia, Stack Overflow, Tumblr and Twitch are not part of the prompt (they are optional permissions)')
    ck.eq(added, [], 'the update asks for no new domain')
    ck.eq(out['text'], [], 'the update prompt lists nothing at all')
    ck.ok('*://*/*' in out['optional'] and '*://*/*' not in out['requiredOrigins'], 'any site is optional only')
    print('  control, the same pattern as a required host would list:', out['wideText'])
    ck.ok(len(out['wideText']) > 0, 'the same pattern as a required host would be listed (the comparison can see it)')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--browser', required=True, choices=['chromium', 'firefox'])
    ap.add_argument('--manifest', default=str(REPO / 'manifests' / 'chrome.json'))
    ap.add_argument('--live-xpi')
    ap.add_argument('--ext', default=str(REPO / 'build' / 'firefox'))
    args = ap.parse_args()
    ck = Check(f'permissions {args.browser}')
    (chromium if args.browser == 'chromium' else firefox)(args, ck)
    return ck.summary()


if __name__ == '__main__':
    sys.exit(main())
