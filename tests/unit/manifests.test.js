'use strict';
// The two manifests and the code must agree on what the extension is and what it may touch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../../src/js/core.js');

const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifests', name), 'utf8'));
const chrome = read('chrome.json');
const firefox = read('firefox.json');

// The id of the listing that real users have installed. A different id would never receive the update.
const LIVE_FIREFOX_ID = 'privacy-redirect@example.com';

test('the Firefox id is the one of the published listing', () => {
  assert.equal(firefox.browser_specific_settings.gecko.id, LIVE_FIREFOX_ID);
});

test('both manifests carry the same name and version', () => {
  assert.equal(chrome.name, firefox.name);
  assert.equal(chrome.version, firefox.version);
});

test('no update address and no extra identity fields', () => {
  assert.equal(firefox.browser_specific_settings.gecko.update_url, undefined);
  assert.equal(firefox.browser_specific_settings.gecko.id.includes('sambent'), false);
});

// Custom redirects name any site, so the browser can only be asked for a site if the manifest lists every site as optional. It is never
// among the required hosts: an optional permission shows no install or update warning, a required one would.
const ANY_SITE = '*://*/*';

// The sites added after the published 1.0.x versions. Each is an optional permission, asked for from a button in Options.
const ADDED_AFTER_1_0 = ['wikipedia.org', 'stackoverflow.com', 'tumblr.com', 'twitch.tv', 'genius.com', 'goodreads.com', 'ultimate-guitar.com', 'soundcloud.com', 'pixiv.net', 'tenor.com'];

test('host permissions are exactly the hosts the site table needs, and the sites added after 1.0.x are asked for from a button', () => {
  assert.deepEqual(PP.SITES.filter((s) => s.optional).map((s) => s.key).sort(), ADDED_AFTER_1_0.slice().sort());
  for (const m of [chrome, firefox]) {
    assert.deepEqual([...m.host_permissions].sort(), PP.requiredPatterns().sort());
    assert.deepEqual([...m.optional_host_permissions].sort(), PP.optionalPatterns().concat(PP.instancePatterns(), [ANY_SITE]).sort());
    assert.deepEqual(PP.optionalPatterns().sort(), ['*://*.tumblr.com/*', '*://*.wikipedia.org/*', '*://genius.com/*', '*://goodreads.com/*', '*://m.soundcloud.com/*', '*://on.soundcloud.com/*', '*://pixiv.net/*', '*://soundcloud.com/*', '*://stackoverflow.com/*',
      '*://tabs.ultimate-guitar.com/*', '*://tenor.com/*', '*://tumblr.com/*', '*://twitch.tv/*', '*://ultimate-guitar.com/*', '*://www.genius.com/*', '*://www.goodreads.com/*', '*://www.pixiv.net/*', '*://www.soundcloud.com/*',
      '*://www.stackoverflow.com/*', '*://www.tenor.com/*', '*://www.twitch.tv/*', '*://www.ultimate-guitar.com/*']);
    for (const key of ADDED_AFTER_1_0) {
      assert.equal(m.host_permissions.some((h) => h.includes(key.split('.')[0])), false, key + ': an update must not add a warning');
    }
  }
  assert.equal(PP.matchPatterns().length, PP.requiredPatterns().length + PP.optionalPatterns().length);
});

// What the published Firefox 1.0.0 could read (the hosts of its manifest). A host an update adds to the required ones makes Firefox ask
// the user again (the new version waits until they agree) and makes Chrome switch the extension off until they do. The sites that were
// added since are therefore optional permissions, and nothing but these domains may be required.
const FIREFOX_1_0_0_DOMAINS = ['youtube.com', 'twitter.com', 'x.com', 'reddit.com', 'instagram.com', 'facebook.com', 'tiktok.com', 'google.com', 'medium.com', 'imgur.com', 'quora.com'];

test('an update from the published Firefox 1.0.0 asks for no domain it did not have', () => {
  const domain = (pattern) => pattern.replace('*://', '').replace(/\/\*$/, '').replace(/^\*\./, '').split('.').slice(-2).join('.');
  for (const m of [chrome, firefox]) {
    const asked = new Set(m.host_permissions.map(domain));
    for (const d of asked) assert.ok(FIREFOX_1_0_0_DOMAINS.includes(d), d + ' is a required host the published version did not have: it would be asked for on update');
  }
});

test('Chrome asks only for what the redirects need, and alarms for the daily check, which has no warning of its own', () => {
  assert.deepEqual([...chrome.permissions].sort(), ['activeTab', 'alarms', 'declarativeNetRequestWithHostAccess', 'storage']);
  assert.deepEqual([...firefox.permissions].sort(), ['alarms', 'storage', 'webRequest', 'webRequestBlocking']);
  // These four carry a warning in Chrome ("Read your browsing history", "Display notifications") and a prompt in Firefox. An update that adds one
  // makes Chrome switch the extension off and Firefox ask again, so none may ever be needed for the page that checks a front end.
  for (const m of [chrome, firefox]) for (const p of ['tabs', 'webNavigation', 'declarativeNetRequestFeedback', 'notifications', 'history', 'scripting', 'cookies']) assert.equal(m.permissions.includes(p), false, p);
});

test('the page that checks a front end can be opened from a link on any site, and nothing else of the extension can', () => {
  // No use_dynamic_url: Chrome would give the page a new address in every session, and the redirect rules that the browser keeps from the last one
  // would send a link opened before the worker has rewritten them (a tab restored at start-up) to an address that no longer exists.
  for (const m of [chrome, firefox]) {
    assert.deepEqual(m.web_accessible_resources, [{ resources: ['html/go.html'], matches: ['<all_urls>'] }]);
    assert.equal(m.content_scripts, undefined, 'no content script: no page content is read');
  }
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'html', 'go.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="\.\.\/js\/([a-z]+\.js)"/g)].map((x) => x[1]);
  assert.deepEqual(scripts, ['core.js', 'failover.js', 'probe.js', 'go.js']);
  assert.equal(/<script(?![^>]*\bsrc=)/.test(html), false, 'no inline script');
  for (const f of scripts) assert.ok(fs.existsSync(path.join(__dirname, '..', '..', 'src', 'js', f)), f);
});

test('the Firefox background loads every script the Chrome service worker imports, in the same order', () => {
  const bg = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'background.js'), 'utf8');
  const imported = /importScripts\(([^)]*)\)/.exec(bg)[1].split(',').map((s) => 'js/' + s.trim().replace(/'/g, ''));
  assert.deepEqual(firefox.background.scripts.slice(0, imported.length), imported);
  assert.deepEqual(firefox.background.scripts, imported.concat(['js/background.js']));
});

test('a check can only ask the browser for the servers of the built-in instances, one https host each, never a wildcard', () => {
  const hosts = new Set(PP.SITES.flatMap((s) => s.instances.map((u) => new URL(u).host)));
  assert.deepEqual(PP.instancePatterns().sort(), [...hosts].map((h) => 'https://' + h + '/*').sort());
  for (const m of [chrome, firefox]) {
    const extra = m.optional_host_permissions.filter((p) => !PP.optionalPatterns().includes(p) && p !== ANY_SITE);
    assert.deepEqual(extra.sort(), PP.instancePatterns().sort());
    for (const p of extra) assert.match(p, /^https:\/\/[a-z0-9.-]+\/\*$/, p);
    // optional permissions carry no install or update warning, so nothing of them may appear among the required ones
    for (const p of extra) assert.equal(m.host_permissions.includes(p), false, p);
  }
});

test('access to any site is optional only, and the extension asks for it for one source at a time', () => {
  for (const m of [chrome, firefox]) {
    assert.ok(m.optional_host_permissions.includes(ANY_SITE));
    assert.equal(m.host_permissions.includes(ANY_SITE), false, 'an update must not add a warning');
    assert.equal((m.permissions || []).some((p) => p === '<all_urls>' || p === ANY_SITE), false);
    assert.equal(m.host_permissions.some((p) => p === '<all_urls>' || /^[a-z*]+:\/\/\*\//.test(p)), false, 'no required host covers every site');
  }
  // what a rule asks for is one host or one host and its subdomains, never the broad pattern
  for (const source of ['fandom.com', '*.fandom.com', 'a.b.example.org']) {
    const [pattern] = PP.patternsOfRule({ source, target: 'https://t.example.net' });
    assert.notEqual(pattern, ANY_SITE);
    assert.match(pattern, /^\*:\/\/(\*\.)?[a-z0-9.-]+\/\*$/);
  }
});

// ---- Firefox for Android: what can be checked without a phone or an emulator ----

test('Firefox for Android is declared, with a minimum that is not below the desktop one', () => {
  const desktop = parseFloat(firefox.browser_specific_settings.gecko.strict_min_version);
  const android = firefox.browser_specific_settings.gecko_android;
  assert.ok(android, 'gecko_android is declared');
  assert.ok(parseFloat(android.strict_min_version) >= desktop, 'Android minimum ' + android.strict_min_version + ' against desktop ' + desktop);
  assert.equal(chrome.browser_specific_settings, undefined, 'the Chrome manifest carries no Firefox settings');
});

test('the Firefox manifest uses no manifest key that Firefox for Android does not have', () => {
  for (const key of ['sidebar_action', 'commands', 'devtools_page', 'omnibox', 'chrome_url_overrides', 'protocol_handlers', 'search_provider', 'user_scripts', 'theme', 'devtools']) {
    assert.equal(firefox[key], undefined, key);
  }
  assert.equal(firefox.options_ui.open_in_tab, true, 'Options opens in a tab, which is the only place a phone shows it');
  assert.ok(firefox.action.default_popup, 'the popup is an action popup');
});

test('the code uses only extension API namespaces that Firefox for Android has, and the Chrome-only one only for Chrome', () => {
  const dir = path.join(__dirname, '..', '..', 'src', 'js');
  const used = new Set();
  for (const file of fs.readdirSync(dir)) for (const m of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/\bapi\.([A-Za-z]+)\b/g)) used.add(m[1]);
  // alarms (the daily check) is on Firefox for Android; the background still runs without it, see the self-check's list of what is missing
  const android = new Set(['runtime', 'storage', 'tabs', 'permissions', 'webRequest', 'alarms']);
  for (const name of used) assert.ok(android.has(name) || name === 'declarativeNetRequest', name + ' is not known to exist on Firefox for Android');
  assert.ok(used.has('webRequest') && used.has('declarativeNetRequest'));
  assert.equal(firefox.permissions.includes('declarativeNetRequest') || firefox.permissions.includes('declarativeNetRequestWithHostAccess'), false);
});

// ---- the Firefox minimum versions ----

// The first Firefox (desktop, Android) that supports each manifest key the Firefox build uses, as the AMO linter knows it
// (web-ext lint reports KEY_FIREFOX_UNSUPPORTED_BY_MIN_VERSION when strict_min_version is lower). MV3 host permissions are
// granted at install from Firefox 127; before that an MV3 extension has no host access until the user grants it by hand.
const FIREFOX_NEEDS = [
  { key: 'browser_specific_settings.gecko.data_collection_permissions', used: (m) => !!m.browser_specific_settings.gecko.data_collection_permissions, desktop: 140, android: 142 },
  { key: 'optional_host_permissions', used: (m) => Array.isArray(m.optional_host_permissions) && m.optional_host_permissions.length > 0, desktop: 128, android: 128 },
  { key: 'host_permissions granted at install (Manifest V3)', used: (m) => m.manifest_version === 3 && m.host_permissions.length > 0, desktop: 127, android: 127 }
];

test('the Firefox minimum is not lower than what any key it uses needs, and the highest need is the one that sets it', () => {
  const gecko = firefox.browser_specific_settings.gecko;
  const android = firefox.browser_specific_settings.gecko_android;
  const used = FIREFOX_NEEDS.filter((n) => n.used(firefox));
  for (const n of used) {
    assert.ok(parseFloat(gecko.strict_min_version) >= n.desktop, n.key + ' needs Firefox ' + n.desktop);
    assert.ok(parseFloat(android.strict_min_version) >= n.android, n.key + ' needs Firefox for Android ' + n.android);
  }
  assert.equal(parseFloat(gecko.strict_min_version), Math.max(...used.map((n) => n.desktop)), 'the desktop minimum is exactly what the keys need: 140 stays while data_collection_permissions is declared');
  assert.equal(parseFloat(android.strict_min_version), Math.max(...used.map((n) => n.android)));
});
