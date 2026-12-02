'use strict';
// Settings written by versions 1.0.x (storage.sync) must survive the update.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../../src/js/core.js');
const M = require('../../src/js/migrate.js');

// What the published Firefox 1.0.0 wrote after its own Options page saved: youtube.com and instagram.com off,
// yewtu.be for YouTube (that was its default for everybody), teddit.net for Reddit, search.disroot.org for Google, nitter.fdn.fr for Twitter.
const live = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'live-1.0.0-redirectSettings.json'), 'utf8'));

test('Firefox 1.0.0: each site keeps its switch and a chosen instance that is still offered and was not the old default', () => {
  const r = M.fromLegacy({ redirectSettings: live }, 'firefox');
  assert.equal(r.found, true);
  const s = r.settings.siteSettings;
  assert.equal(s['youtube.com'].enabled, false);
  assert.equal(s['reddit.com'].enabled, true);
  assert.equal(s['google.com'].preferredInstance, 'https://search.disroot.org');
  // yewtu.be is still offered, but it was what 1.0.0 gave everybody, so it follows the new default
  assert.equal(s['youtube.com'].preferredInstance, PP.SITES.find((x) => x.key === 'youtube.com').instances[0]);
});

test('Firefox 1.0.0: an instance that is no longer offered falls back to the new default and is reported', () => {
  const r = M.fromLegacy({ redirectSettings: live }, 'firefox');
  const s = r.settings.siteSettings;
  assert.equal(s['reddit.com'].preferredInstance, PP.SITES.find((x) => x.key === 'reddit.com').instances[0]);
  assert.equal(s['twitter.com'].preferredInstance, PP.SITES.find((x) => x.key === 'twitter.com').instances[0]);
  const byLabel = Object.fromEntries(r.replaced.map((x) => [x.label, x]));
  assert.equal(byLabel.Reddit.from, 'https://teddit.net');
  assert.equal(byLabel.Reddit.to, s['reddit.com'].preferredInstance);
  assert.equal(byLabel.Twitter.from, 'https://nitter.fdn.fr');
  // the old default that is still offered is reported too; a kept choice is not
  assert.deepEqual(byLabel.YouTube, { label: 'YouTube', from: 'https://yewtu.be', to: PP.SITES.find((x) => x.key === 'youtube.com').instances[0] });
  assert.equal(byLabel['Google Search'], undefined);
  assert.equal(s['reddit.com'].customInstances.length, 0, 'an old default is not turned into a custom instance');
});

test('Firefox 1.0.0: removed services are listed only when the user had them on', () => {
  const r = M.fromLegacy({ redirectSettings: live }, 'firefox');
  // instagram.com was switched off in the fixture; the others were on
  assert.deepEqual(r.removed, ['TikTok', 'Facebook', 'IMDb', 'Quora']);
});

test('Firefox 1.0.4: a chosen address that 1.0.x never offered is kept as a custom instance', () => {
  const r = M.fromLegacy({ redirectSettings: { 'x.com': { enabled: true, preferredInstance: 'https://nitter.example.org' } } }, 'firefox');
  const x = r.settings.siteSettings['x.com'];
  assert.deepEqual(x.customInstances, ['https://nitter.example.org']);
  assert.equal(x.preferredInstance, 'https://nitter.example.org');
  assert.deepEqual(r.replaced, []);
});

test('an address that would send a site to itself is not kept', () => {
  const r = M.fromLegacy({ redirectSettings: { 'x.com': { enabled: true, preferredInstance: 'https://x.com' } } }, 'firefox');
  assert.deepEqual(r.settings.siteSettings['x.com'].customInstances, []);
  assert.equal(r.settings.siteSettings['x.com'].preferredInstance, PP.SITES.find((x) => x.key === 'x.com').instances[0]);
});

test('unusable saved values are ignored without throwing', () => {
  for (const bad of [null, 'text', 7, [], { redirectSettings: 'x' }, { redirectSettings: { 'youtube.com': 'on' } },
    { redirectSettings: { 'youtube.com': { enabled: 'yes', preferredInstance: 5 } } }, { redirectSettings: { 'nope.example': { enabled: false } } }]) {
    const r = M.fromLegacy(bad, 'firefox');
    if (r.found) assert.deepEqual(Object.keys(r.settings.siteSettings).sort(), PP.SITES.map((s) => s.key).sort());
  }
});

test('nothing from an older version means nothing to migrate', () => {
  assert.deepEqual(M.fromLegacy({}, 'firefox'), { found: false });
  assert.deepEqual(M.fromLegacy(undefined, 'chrome'), { found: false });
});

test('Chrome 1.0.x: the master switch, per-site switches and custom instances carry over', () => {
  const r = M.fromLegacy({
    extensionEnabled: true,
    siteSettings: {
      'youtube.com': { enabled: false, preferredInstance: 'https://yewtu.be', instances: ['https://yewtu.be'], customInstances: [] },
      'medium.com': { enabled: true, preferredInstance: 'https://my.scribe.example', instances: ['https://scribe.rip'], customInstances: ['https://my.scribe.example'] },
      'instagram.com': { enabled: true, preferredInstance: 'https://proxigram.lunar.icu', instances: [], customInstances: [] }
    }
  }, 'chrome');
  const s = r.settings.siteSettings;
  assert.equal(s['youtube.com'].enabled, false);
  assert.deepEqual(s['medium.com'].customInstances, ['https://my.scribe.example']);
  assert.equal(s['medium.com'].preferredInstance, 'https://my.scribe.example');
  assert.deepEqual(r.removed, ['Instagram']);
});

test('Chrome 1.0.x never offered Facebook, so it is not reported as removed', () => {
  const r = M.fromLegacy({ extensionEnabled: true, siteSettings: { 'youtube.com': { enabled: true } } }, 'chrome');
  assert.deepEqual(r.removed, []);
});

test('with the master switch off nothing was redirecting, so nothing is reported as removed', () => {
  const r = M.fromLegacy({ extensionEnabled: false, redirectSettings: live }, 'firefox');
  assert.equal(r.settings.extensionEnabled, false);
  assert.deepEqual(r.removed, []);
});

test('every legacy instance is a normalized https address', () => {
  for (const u of M.LEGACY_INSTANCES) assert.equal(PP.normalizeInstance(u), u, u);
});

test('update note: built from the migration, or from the previous version when nothing was saved', () => {
  const migrated = M.fromLegacy({ redirectSettings: live }, 'firefox');
  const note = M.updateNotice(migrated, undefined, 'firefox');
  assert.deepEqual(note.removed, ['TikTok', 'Facebook', 'IMDb', 'Quora']);
  assert.equal(note.tracking, true);
  assert.ok(note.replaced.some((r) => r.label === 'Reddit' && r.from === 'https://teddit.net'));
  assert.ok(note.replaced.every((r) => PP.SITES.find((s) => s.label === r.label).instances.includes(r.to)), 'each replacement is an instance that is offered now');
  assert.deepEqual(note.switchedOff, ['YouTube Music', 'Google Translate']);
  assert.deepEqual(M.updateNotice({ found: false }, '1.0.0', 'firefox'), { removed: ['Instagram', 'TikTok', 'Facebook', 'IMDb', 'Quora'], replaced: [], switchedOff: ['YouTube Music', 'Google Translate'], tracking: true });
  assert.deepEqual(M.updateNotice(null, '1.0.4', 'chrome'), { removed: ['Instagram', 'TikTok', 'IMDb', 'Quora'], replaced: [], switchedOff: ['YouTube Music', 'Google Translate'], tracking: true });
  assert.equal(M.updateNotice(null, '1.1.0', 'chrome'), null, 'no note for an update from 1.1.x');
  assert.equal(M.updateNotice(null, undefined, 'firefox'), null);
});

test('update note: tracking cleanup is reported even when no service the user had on is gone', () => {
  const note = M.updateNotice({ found: true, removed: [], replaced: [], switchedOff: [] }, undefined, 'firefox');
  assert.deepEqual(note, { removed: [], replaced: [], switchedOff: [], tracking: true });
});
