'use strict';
// The store text and images say what the extension is: the permissions, the site list, the removed services and the version
// numbers in them are the ones in the manifests and the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../../src/js/core.js');
const PPMigrate = require('../../src/js/migrate.js');

const ROOT = path.join(__dirname, '..', '..');
const AS = path.join(ROOT, 'store-assets');
const text = (name) => fs.readFileSync(path.join(AS, name), 'utf8');
const json = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'));
const listing = json('store-assets', 'listing.json');
const chrome = json('manifests', 'chrome.json');
const firefox = json('manifests', 'firefox.json');
const files = fs.readdirSync(AS).filter((n) => /\.(txt|md|html)$/.test(n));

function png(file) {
  const b = fs.readFileSync(path.join(ROOT, file));
  assert.equal(b.subarray(1, 4).toString(), 'PNG', file + ' is a PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colour: b[25] };
}

test('the listing names the packages of the manifest version and the summary is the manifest description', () => {
  assert.equal(chrome.version, firefox.version);
  for (const z of Object.values(listing.zips)) assert.ok(z.includes(chrome.version), z);
  assert.equal(listing.summary, chrome.description);
  assert.equal(listing.summary, firefox.description);
  assert.ok(listing.summary.length <= 132);
  assert.equal(listing.amo.slug, 'privacy-please');
});

test('there is a Chrome justification for every Chrome permission and the host, and for nothing else', () => {
  assert.deepEqual(Object.keys(listing.cws.justifications).sort(), chrome.permissions.concat('host').sort());
  const privacy = text('chrome-privacy.txt');
  for (const [key, value] of Object.entries(listing.cws.justifications)) {
    assert.ok(value.length > 0 && value.length <= 1000, key + ' fits the 1000 characters Chrome allows');
    assert.ok(privacy.includes(value), key + ' is the same in chrome-privacy.txt');
  }
});

test('each store text names the permissions of its own browser and none that the manifest does not have', () => {
  const chromeNames = ['storage', 'declarativeNetRequestWithHostAccess', 'activeTab', 'alarms'];
  assert.deepEqual(chrome.permissions, chromeNames);
  const firefoxNames = ['storage', 'webRequest', 'webRequestBlocking', 'alarms'];
  assert.deepEqual(firefox.permissions, firefoxNames);
  for (const n of chromeNames) assert.ok(text('chrome-privacy.txt').includes(n) && text('privacy-policy.html').includes(n), 'Chrome text names ' + n);
  for (const n of firefoxNames) assert.ok(text('amo-privacy.txt').includes(n) && text('privacy-policy.html').includes(n), 'Firefox text names ' + n);
  for (const f of files) {
    const named = text(f).match(/declarativeNetRequest\w*|webNavigation|\btabs\b permission|"management"|webRequestBlocking|webRequest/g) || [];
    // The release notes also say which permission Chrome asked for before.
    const allowed = ['declarativeNetRequestWithHostAccess', 'webRequest', 'webRequestBlocking'].concat(f === 'release-notes.txt' ? ['declarativeNetRequest'] : []);
    for (const n of named) assert.ok(allowed.includes(n), f + ' names ' + n);
  }
});

test('the description lists every site of the table, the count and the sites that ask first', () => {
  const d = text('description.md');
  for (const s of PP.SITES) assert.ok(d.includes(s.label), s.label);
  assert.ok(d.includes(PP.SITES.length + ' sites'), 'the count of sites');
  const optional = PP.SITES.filter((s) => s.optional).map((s) => s.label);
  assert.deepEqual(optional.sort(), ['Genius', 'Goodreads', 'Pixiv', 'SoundCloud', 'Stack Overflow', 'Tenor', 'Tumblr', 'Twitch', 'Ultimate Guitar', 'Wikipedia']);
  assert.ok(d.includes('Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor each need one browser permission'));
  assert.ok(d.includes('up to ' + ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][Math.max(...PP.SITES.map((s) => s.instances.length))]), 'the most instances a site offers');
  assert.ok(d.includes('Google Maps, Drive and Mail'), 'Search is redirected for searches only');
  assert.equal(PP.SITES.find((s) => s.key === 'google.com').rules.every((r) => /search/.test(r.regex)), true);
});

test('the release notes name the removed services, the browser minimums and the id', () => {
  const n = text('release-notes.txt');
  for (const r of PPMigrate.REMOVED) assert.ok(n.includes(r.label), r.label + ' is named as removed');
  assert.ok(n.includes('Firefox ' + firefox.browser_specific_settings.gecko.strict_min_version.split('.')[0]));
  assert.ok(n.includes('Chrome ' + chrome.minimum_chrome_version));
  assert.ok(n.includes('The add-on id is unchanged'));
  assert.equal(firefox.browser_specific_settings.gecko.id, 'privacy-redirect@example.com');
  for (const s of PP.SITES.filter((x) => x.optional)) assert.ok(n.includes(s.label), s.label + ' is named as asking first');
});

test('the reviewer notes agree with the code', () => {
  const n = text('amo-reviewer-notes.txt');
  assert.ok(n.includes(PP.requiredPatterns().length + ' host patterns'));
  assert.ok(n.includes(firefox.browser_specific_settings.gecko.id));
  const probe = fs.readFileSync(path.join(ROOT, 'src', 'js', 'probe.js'), 'utf8');
  assert.ok(/CHECK_MAX_BYTES = 262144/.test(probe) && n.includes('256 KB'));
  assert.ok(/redirect: 'manual'/.test(probe) && /credentials: 'omit'/.test(probe) && /referrerPolicy: 'no-referrer'/.test(probe));
  assert.equal(PP.CHECK_GAP_MS, 1000);
  assert.deepEqual(firefox.browser_specific_settings.gecko.data_collection_permissions, { required: ['none'] });
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'js', 'background.js')) && /types: \['main_frame'\]/.test(fs.readFileSync(path.join(ROOT, 'src', 'js', 'background.js'), 'utf8')), true);
});

test('no store text has an em dash, a filler word, a private path or a plain email address', () => {
  for (const f of files) {
    const t = text(f);
    assert.equal(/—|&mdash;/.test(t), false, f + ' has an em dash');
    assert.equal(/comprehensive|robust|seamless|cutting-edge|leverage/i.test(t), false, f + ' has a filler word');
    assert.equal(/\/home\/|\/mnt\//.test(t), false, f + ' names a private path');
  }
  assert.equal(/[\w.]+@[\w.]+\.\w+/.test(text('privacy-policy.html')), false, 'the policy writes its address as &#64;');
});

test('every image the listing names exists with the size the stores want', () => {
  for (const s of listing.screenshots) {
    const p = png(s);
    assert.deepEqual([p.width, p.height, p.colour], [1280, 800, 2], s + ' is 1280x800 RGB');
  }
  assert.deepEqual(Object.values(png(listing.cws.small_promo)).slice(0, 2), [440, 280]);
  assert.deepEqual(Object.values(png(listing.cws.marquee)).slice(0, 2), [1400, 560]);
  assert.deepEqual(Object.values(png(listing.icon)).slice(0, 2), [128, 128]);
  const social = fs.readFileSync(path.join(AS, 'social-1200x630.webp'));
  assert.equal(social.subarray(8, 12).toString(), 'WEBP');
});

test('SHA256SUMS matches the images', () => {
  const lines = text('SHA256SUMS').trim().split('\n');
  assert.ok(lines.length >= 8);
  for (const line of lines) {
    const [digest, name] = line.split('  ');
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(AS, name))).digest('hex'), digest, name);
  }
});

// What the text says about web pages. The built Chrome package installed in Brave Origin 157 and Chrome for Testing 158: the install prompt reads
// "Read and change your data on a number of websites" (the host access to the sites in the list), Brave's extension page prints "This extension can read
// and change your data on sites" and Chrome's page shows an "Automatically allow access on the following sites" switch for activeTab. The host access
// is the product (the redirect needs it) and activeTab is used by the popup, so every text says what they allow and when, and none may claim that the
// extension has no site access.
const claimsNoAccess = /no (web)?site access|no access to (any|the|every|your) (web)?sites?|cannot read any (web)?sites?|holds no (standing )?access|does not run on web pages|does not read the pages you visit/i;
const webTexts = () => ['README.md'].map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')])
  .concat(files.concat(['listing.json']).map((f) => ['store-assets/' + f, text(f)]))
  .concat([['manifests/chrome.json', JSON.stringify(chrome)], ['manifests/firefox.json', JSON.stringify(firefox)]]);

test('no text claims that the extension has no access to sites or that it does not read the pages you visit (it reads their addresses, not their content)', () => {
  const hits = webTexts().filter(([, t]) => claimsNoAccess.test(t)).map(([n]) => n);
  assert.deepEqual(hits, []);
});

test('the Chrome manifest has host access to the listed sites and activeTab, so the text must say what they allow', () => {
  assert.ok(chrome.permissions.includes('activeTab'));
  assert.ok(chrome.host_permissions.length > 0 && !chrome.content_scripts && !firefox.content_scripts);
  for (const p of ['tabs', 'webNavigation', 'history', 'cookies', 'scripting']) assert.ok(!chrome.permissions.includes(p), p);
});

test('the texts that describe permissions give the install prompt line and explain the browsers\' activeTab wording', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const [name, t] of [['README.md', readme], ['amo-privacy.txt', text('amo-privacy.txt')], ['privacy-policy.html', text('privacy-policy.html')], ['description.md', text('description.md')], ['release-notes.txt', text('release-notes.txt')]]) {
    assert.match(t, /Read and change your data on a number of websites/, name);
    assert.match(t, /read and change your data on sites/, name);
    assert.match(t, /Automatically allow access on the following sites/, name);
    assert.match(t, /activeTab/, name);
  }
  assert.match(readme, /### What Privacy Please can do with a web page/);
  assert.match(text('privacy-policy.html'), /<h2>Access to web pages<\/h2>/);
  assert.match(text('amo-privacy.txt'), /^Access to web pages: /m);
  const j = listing.cws.justifications;
  assert.match(j.activeTab, /after the click/);
  assert.match(j.activeTab, /read and change your data on sites/);
  assert.match(j.host, /Read and change your data on a number of websites/);
  assert.match(j.host, /reads no page content/);
});
