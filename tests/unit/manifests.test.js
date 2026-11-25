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

test('host permissions are exactly the hosts the site table needs, and Wikipedia is asked for from a button', () => {
  for (const m of [chrome, firefox]) {
    assert.deepEqual([...m.host_permissions].sort(), PP.requiredPatterns().sort());
    assert.deepEqual([...m.optional_host_permissions].sort(), PP.optionalPatterns().concat(PP.instancePatterns()).sort());
    assert.deepEqual(PP.optionalPatterns(), ['*://*.wikipedia.org/*']);
    assert.equal(m.host_permissions.some((h) => h.includes('wikipedia')), false, 'an update must not add a warning');
  }
  assert.equal(PP.matchPatterns().length, PP.requiredPatterns().length + PP.optionalPatterns().length);
});

test('Chrome asks only for what the redirects need', () => {
  assert.deepEqual([...chrome.permissions].sort(), ['activeTab', 'declarativeNetRequestWithHostAccess', 'storage']);
  assert.deepEqual([...firefox.permissions].sort(), ['storage', 'webRequest', 'webRequestBlocking']);
});

test('a check can only ask the browser for the servers of the built-in instances, one https host each, never a wildcard', () => {
  const hosts = new Set(PP.SITES.flatMap((s) => s.instances.map((u) => new URL(u).host)));
  assert.deepEqual(PP.instancePatterns().sort(), [...hosts].map((h) => 'https://' + h + '/*').sort());
  for (const m of [chrome, firefox]) {
    const extra = m.optional_host_permissions.filter((p) => !PP.optionalPatterns().includes(p));
    assert.deepEqual(extra.sort(), PP.instancePatterns().sort());
    for (const p of extra) assert.match(p, /^https:\/\/[a-z0-9.-]+\/\*$/, p);
    // optional permissions carry no install or update warning, so nothing of them may appear among the required ones
    for (const p of extra) assert.equal(m.host_permissions.includes(p), false, p);
  }
});
