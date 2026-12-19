'use strict';
// What the new lists of front ends (see sites-off.test.js) do to people who already have settings: 1.1.x builds that kept them
// in storage.local, 1.0.x versions that kept them in storage.sync, case by case.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../../src/js/core.js');
const M = require('../../src/js/migrate.js');
const { load, plain } = require('./lib/background.js');

const site = (key) => PP.SITES.find((s) => s.key === key);
const fresh = (key) => site(key).instances[0];
const OFF = ['music.youtube.com', 'translate.google.com', 'stackoverflow.com'];
const OFF_LABELS = ['YouTube Music', 'Google Translate', 'Stack Overflow'];

// What a 1.1.x build before the new lists kept for a person who changed nothing: every site on, each on its old default.
const OLD_DEFAULT = {
  'youtube.com': 'https://yewtu.be', 'music.youtube.com': 'https://beatbump.io', 'twitter.com': 'https://nitter.tiekoetter.is', 'x.com': 'https://nitter.tiekoetter.is',
  'reddit.com': 'https://redlib.thepixora.com', 'translate.google.com': 'https://lingva.ml', 'google.com': 'https://searx.be', 'medium.com': 'https://scribe.nixnet.services',
  'imgur.com': 'https://rimgo.reallyaweso.me', 'stackoverflow.com': 'https://overflow.hostux.net', 'wikipedia.org': 'https://wikiless.tiekoetter.com',
  'tumblr.com': 'https://priviblur.canine.tools', 'twitch.tv': 'https://safetwitch.darkness.services'
};
function old111(change) {
  const siteSettings = {};
  for (const [key, url] of Object.entries(OLD_DEFAULT)) siteSettings[key] = { enabled: true, mode: 'fixed', preferredInstance: url, customInstances: [], deadInstances: [] };
  for (const [key, part] of Object.entries(change || {})) Object.assign(siteSettings[key], part);
  return { extensionEnabled: true, stripTracking: true, siteSettings };
}
const refresh = (change) => M.refreshFrontends(old111(change), 'current');

// ---- 1.1.x settings ----

test('1.1.x, never picked an instance: YouTube, Reddit, Google Search, Medium and Imgur follow the new default, and the move is recorded', () => {
  const r = refresh();
  const s = r.settings.siteSettings;
  for (const key of ['youtube.com', 'reddit.com', 'google.com', 'medium.com', 'imgur.com']) assert.equal(s[key].preferredInstance, fresh(key), key);
  assert.deepEqual(r.replaced, [
    { label: 'YouTube', from: 'https://yewtu.be', to: 'https://invidious.tiekoetter.com' },
    { label: 'Reddit', from: 'https://redlib.thepixora.com', to: 'https://redlib.zanity.net' },
    { label: 'Google Search', from: 'https://searx.be', to: 'https://paulgo.io' },
    { label: 'Medium', from: 'https://scribe.nixnet.services', to: 'https://scribe.rawbit.ninja' },
    { label: 'Imgur', from: 'https://rimgo.reallyaweso.me', to: 'https://rimgo.catsarch.com' }
  ]);
  for (const key of ['twitter.com', 'x.com', 'wikipedia.org', 'tumblr.com', 'twitch.tv']) assert.equal(s[key].preferredInstance, OLD_DEFAULT[key], key + ' is untouched');
});

test('1.1.x, picked an instance that is still offered: it stays, and nothing is recorded for it', () => {
  const r = refresh({
    'youtube.com': { preferredInstance: 'https://yt.chocolatemoo53.com' }, 'reddit.com': { preferredInstance: 'https://safereddit.com' },
    'google.com': { preferredInstance: 'https://search.disroot.org' }, 'imgur.com': { preferredInstance: 'https://imgur.artemislena.eu' }
  });
  const s = r.settings.siteSettings;
  assert.equal(s['youtube.com'].preferredInstance, 'https://yt.chocolatemoo53.com');
  assert.equal(s['reddit.com'].preferredInstance, 'https://safereddit.com');
  assert.equal(s['google.com'].preferredInstance, 'https://search.disroot.org');
  assert.equal(s['imgur.com'].preferredInstance, 'https://imgur.artemislena.eu');
  assert.deepEqual(r.replaced.map((x) => x.label), ['Medium'], 'only the site that stayed on its old default moved');
});

test('1.1.x, picked an instance that was removed: it moves to the new default and the move is recorded', () => {
  for (const [key, from, label] of [['google.com', 'https://anonsearch.win', 'Google Search'], ['imgur.com', 'https://rimgo.hostux.net', 'Imgur'],
    ['imgur.com', 'https://rimgo.ducks.party', 'Imgur'], ['medium.com', 'https://scribe.nixnet.services', 'Medium']]) {
    const r = refresh({ [key]: { preferredInstance: from } });
    assert.equal(r.settings.siteSettings[key].preferredInstance, fresh(key), from);
    assert.ok(r.replaced.some((x) => x.label === label && x.from === from && x.to === fresh(key)), from + ' is recorded');
  }
});

test('1.1.x, an instance of their own stays, whatever the old default was', () => {
  const r = refresh({ 'youtube.com': { customInstances: ['https://my.invidious.example'], preferredInstance: 'https://my.invidious.example' } });
  assert.equal(r.settings.siteSettings['youtube.com'].preferredInstance, 'https://my.invidious.example');
  assert.deepEqual(r.settings.siteSettings['youtube.com'].customInstances, ['https://my.invidious.example']);
  assert.ok(!r.replaced.some((x) => x.label === 'YouTube'));
});

test('1.1.x, a person who stayed on the old default and also made their own instance the choice of Auto keeps Auto and the list of their own', () => {
  const r = refresh({ 'reddit.com': { mode: 'auto', customInstances: ['https://r.example.org'] } });
  const cfg = r.settings.siteSettings['reddit.com'];
  assert.equal(cfg.mode, 'auto');
  assert.deepEqual(cfg.customInstances, ['https://r.example.org']);
  assert.equal(cfg.preferredInstance, 'https://redlib.zanity.net');
});

test('1.1.x, never touched the switch of YouTube Music, Google Translate and Stack Overflow: they are switched off, and listed', () => {
  const r = refresh();
  for (const key of OFF) assert.equal(r.settings.siteSettings[key].enabled, false, key);
  assert.deepEqual(r.switchedOff, OFF_LABELS);
  for (const s of PP.SITES) if (!OFF.includes(s.key)) assert.equal(r.settings.siteSettings[s.key].enabled, true, s.key + ' is left on');
});

test('1.1.x, set one of those sites up themselves: it stays on, whichever way they did it', () => {
  const ways = {
    'an instance of their own': { customInstances: ['https://lingva.example.org'], preferredInstance: 'https://lingva.example.org' },
    'another built-in instance than the old default': { preferredInstance: 'https://lingva.garudalinux.org' },
    'Auto': { mode: 'auto' },
    'Random': { mode: 'random' },
    'a dead mark': { deadInstances: ['https://lingva.garudalinux.org'] }
  };
  for (const [name, change] of Object.entries(ways)) {
    const r = refresh({ 'translate.google.com': change });
    assert.equal(r.settings.siteSettings['translate.google.com'].enabled, true, name);
    assert.ok(!r.switchedOff.includes('Google Translate'), name);
    assert.ok(r.switchedOff.includes('YouTube Music') && r.switchedOff.includes('Stack Overflow'), name + ': the others are still switched off');
  }
});

test('1.1.x, a switch that is already off stays off and is not reported; a site missing from storage gets the default', () => {
  const r = refresh({ 'music.youtube.com': { enabled: false } });
  assert.equal(r.settings.siteSettings['music.youtube.com'].enabled, false);
  assert.deepEqual(r.switchedOff, ['Google Translate', 'Stack Overflow']);
  const stored = old111();
  delete stored.siteSettings['stackoverflow.com'];
  const r2 = M.refreshFrontends(stored, 'current');
  assert.equal(r2.settings.siteSettings['stackoverflow.com'].enabled, false);
  assert.ok(!r2.switchedOff.includes('Stack Overflow'));
});

test('the refresh changes nothing when it is run again on its own result', () => {
  const inputs = [old111(), old111({ 'google.com': { preferredInstance: 'https://anonsearch.win' }, 'imgur.com': { preferredInstance: 'https://rimgo.hostux.net' } }),
    old111({ 'translate.google.com': { mode: 'auto' }, 'youtube.com': { enabled: false, customInstances: ['https://x.example.org'], preferredInstance: 'https://x.example.org' } }),
    old111({ 'reddit.com': { deadInstances: ['https://redlib.thepixora.com'] } })];
  for (const stored of inputs) {
    const once = M.refreshFrontends(stored, 'current');
    const twice = M.refreshFrontends(once.settings, 'current');
    assert.deepEqual(plain(twice.settings), plain(once.settings));
    assert.deepEqual(twice.replaced, []);
    assert.deepEqual(twice.switchedOff, []);
  }
});

test('hostile stored values do not break the refresh', () => {
  for (const bad of [null, undefined, 'x', 7, [], {}, { siteSettings: 'x' }, { siteSettings: { 'youtube.com': 5, 'music.youtube.com': { enabled: 'yes', preferredInstance: {} } } }]) {
    const r = M.refreshFrontends(bad, 'current');
    assert.equal(Object.keys(r.settings.siteSettings).length, PP.SITES.length);
    assert.deepEqual(r.switchedOff, []);
  }
  assert.equal(M.refreshFrontends(old111(), 'nowhere').settings.siteSettings['youtube.com'].preferredInstance, 'https://yewtu.be', 'an unknown origin has no old defaults to move');
});

test('the note: what was replaced and switched off is added to a note that is already there, and nothing is added when nothing changed', () => {
  const had = { removed: ['TikTok'], replaced: [{ label: 'Reddit', from: 'https://teddit.net', to: 'https://redlib.zanity.net' }], tracking: true };
  const note = M.refreshNotice(had, refresh());
  assert.deepEqual(note.removed, ['TikTok']);
  assert.equal(note.replaced.length, 6);
  assert.deepEqual(note.switchedOff, OFF_LABELS);
  assert.equal(note.tracking, true);
  assert.deepEqual(M.refreshNotice(null, refresh()).removed, []);
  assert.equal(M.refreshNotice(null, refresh()).tracking, false, 'the tracking line is only for an update from 1.0.x');
  const nothing = { settings: PP.defaultSettings(), replaced: [], switchedOff: [] };
  assert.equal(M.refreshNotice(had, nothing), had);
  assert.equal(M.refreshNotice(null, nothing), null);
});

// ---- 1.0.x settings ----

test('Firefox 1.0.x: the old defaults of YouTube Music and Google Translate count as never touched; another instance counts as set up', () => {
  const saved = (translate, music) => ({ redirectSettings: {
    'youtube.com': { enabled: true, preferredInstance: 'https://yewtu.be' },
    'music.youtube.com': { enabled: true, preferredInstance: music }, 'translate.google.com': { enabled: true, preferredInstance: translate } } });
  const a = M.fromLegacy(saved('https://lingva.ml', 'https://beatbump.ml'), 'firefox');
  assert.equal(a.settings.siteSettings['music.youtube.com'].enabled, false);
  assert.equal(a.settings.siteSettings['translate.google.com'].enabled, false);
  assert.deepEqual(a.switchedOff, ['YouTube Music', 'Google Translate']);
  assert.equal(a.settings.siteSettings['youtube.com'].enabled, true);
  assert.equal(a.settings.siteSettings['youtube.com'].preferredInstance, fresh('youtube.com'));
  const b = M.fromLegacy(saved('https://lingva.garudalinux.org', 'https://beatbump.io'), 'firefox');
  assert.equal(b.settings.siteSettings['translate.google.com'].enabled, true, 'a built-in instance that was not the default was picked');
  assert.equal(b.settings.siteSettings['music.youtube.com'].enabled, true, 'beatbump.io was not the Firefox default, so somebody picked it');
});

test('Chrome 1.0.x: its own defaults count as never touched, a typed-in address counts as set up, an instance picked from the list stays', () => {
  const chromeSaved = {
    extensionEnabled: true,
    siteSettings: {
      'youtube.com': { enabled: true, preferredInstance: 'https://yewtu.be', instances: [], customInstances: [] },
      'music.youtube.com': { enabled: true, preferredInstance: 'https://beatbump.io', instances: [], customInstances: [] },
      'translate.google.com': { enabled: true, preferredInstance: 'https://my.lingva.example', instances: [], customInstances: ['https://my.lingva.example'] },
      'stackoverflow.com': { enabled: true, preferredInstance: 'https://code.whatever.social', instances: [], customInstances: [] },
      'google.com': { enabled: true, preferredInstance: 'https://searx.be', instances: [], customInstances: [] },
      'reddit.com': { enabled: true, preferredInstance: 'https://safereddit.com', instances: [], customInstances: [] }
    }
  };
  const r = M.fromLegacy(chromeSaved, 'chrome');
  const s = r.settings.siteSettings;
  assert.deepEqual(r.switchedOff, ['YouTube Music', 'Stack Overflow']);
  assert.equal(s['translate.google.com'].enabled, true);
  assert.equal(s['youtube.com'].preferredInstance, fresh('youtube.com'));
  assert.equal(s['google.com'].preferredInstance, 'https://searx.be', 'searx.be was not the Chrome default, so it was a pick');
  assert.equal(s['reddit.com'].preferredInstance, 'https://safereddit.com');
  // the same address in settings written by a 1.1.x build was the default there
  assert.equal(refresh({ 'google.com': { preferredInstance: 'https://searx.be' } }).settings.siteSettings['google.com'].preferredInstance, 'https://paulgo.io');
});

test('Chrome 1.0.2: an instance that its menu offered and that is gone is replaced and recorded, not kept as an address of the person\'s own', () => {
  const saved = (key, url) => ({ extensionEnabled: true, siteSettings: { [key]: { enabled: true, preferredInstance: url, instances: [url], customInstances: [] } } });
  for (const [key, url, label] of [['youtube.com', 'https://vid.puffyan.us', 'YouTube'], ['youtube.com', 'https://invidious.projectsegfau.lt', 'YouTube'],
    ['google.com', 'https://duckduckgo.com', 'Google Search'], ['google.com', 'https://search.brave.com', 'Google Search'], ['twitter.com', 'https://nitter.lacontrevoie.fr', 'Twitter'],
    ['medium.com', 'https://libmedium.batsense.net', 'Medium']]) {
    const r = M.fromLegacy(saved(key, url), 'chrome');
    const cfg = r.settings.siteSettings[key];
    assert.deepEqual(cfg.customInstances, [], url + ' is not an address of their own');
    assert.equal(cfg.preferredInstance, fresh(key), url + ' follows the new default');
    assert.ok(r.replaced.some((x) => x.label === label && x.from === url), url + ' is recorded as replaced');
  }
  const typed = M.fromLegacy(saved('google.com', 'https://search.mine.example'), 'chrome');
  assert.deepEqual(typed.settings.siteSettings['google.com'].customInstances, ['https://search.mine.example'], 'an address typed in is still kept');
});

test('Chrome 1.0.2 (the version on the store): its YouTube Music default beatbump.ml counts as never touched, so the site is switched off like on 1.0.4', () => {
  const saved = (music) => ({
    extensionEnabled: true,
    siteSettings: {
      'youtube.com': { enabled: true, preferredInstance: 'https://yewtu.be', instances: ['https://yewtu.be'], customInstances: [] },
      'music.youtube.com': { enabled: true, preferredInstance: music, instances: [music, 'https://music.youtube.com'], customInstances: [] }
    }
  });
  const untouched = M.fromLegacy(saved('https://beatbump.ml'), 'chrome');
  assert.equal(untouched.settings.siteSettings['music.youtube.com'].enabled, false);
  assert.deepEqual(untouched.switchedOff, ['YouTube Music']);
  assert.equal(untouched.settings.siteSettings['music.youtube.com'].preferredInstance, fresh('music.youtube.com'));
  const picked = M.fromLegacy(saved('https://music.youtube.com'), 'chrome');
  assert.equal(picked.settings.siteSettings['music.youtube.com'].enabled, true, 'another choice counts as set up');
});

test('1.0.x with the master switch off: the sites are still switched off, and nothing is reported as switched off', () => {
  const r = M.fromLegacy({ extensionEnabled: false, redirectSettings: { 'translate.google.com': { enabled: true, preferredInstance: 'https://lingva.ml' } } }, 'firefox');
  assert.equal(r.settings.siteSettings['translate.google.com'].enabled, false);
  assert.deepEqual(r.switchedOff, []);
});

// ---- the background ----

for (const platform of ['chrome', 'firefox']) {
  const started = async (options) => {
    const bg = await load(Object.assign({ platform }, options));
    assert.deepEqual(bg.errors, []);
    const view = (await bg.send({ action: 'getSettings' })).result;
    return { bg, view };
  };
  const localSets = (bg) => bg.calls.storageSets.filter((c) => c.area === 'local');

  test(platform + ': the first start of a 1.1.x build with settings brings them onto the new lists once, and keeps a note', async () => {
    const { bg, view } = await started({ local: old111() });
    for (const key of ['youtube.com', 'reddit.com', 'google.com', 'medium.com', 'imgur.com']) assert.equal(view.sites[key].preferredInstance, fresh(key), key);
    for (const key of OFF) assert.equal(view.sites[key].enabled, false, key);
    assert.equal(bg.data.local.frontendRevision, M.FRONTENDS_REVISION);
    assert.equal(bg.data.local.siteSettings['youtube.com'].preferredInstance, fresh('youtube.com'), 'what is stored changed, not only what is shown');
    assert.deepEqual(plain(view.notice.switchedOff), OFF_LABELS);
    assert.deepEqual(plain(view.notice.replaced.map((r) => r.label)), ['YouTube', 'Reddit', 'Google Search', 'Medium', 'Imgur']);
    assert.equal(view.notice.tracking, false);
  });

  test(platform + ': it runs once: a site the person switches on afterwards stays on after the next start', async () => {
    const first = await started({ local: old111() });
    assert.equal((await first.bg.send({ action: 'saveSettings', data: { sites: { 'translate.google.com': { enabled: true }, 'youtube.com': { preferredInstance: 'https://yewtu.be' } } } })).ok, true);
    const again = await started({ local: plain(first.bg.data.local) });
    assert.equal(again.view.sites['translate.google.com'].enabled, true);
    assert.equal(again.view.sites['youtube.com'].preferredInstance, 'https://yewtu.be', 'yewtu.be picked on purpose after the update is kept');
    assert.deepEqual(localSets(again.bg), [], 'the second start wrote nothing');
  });

  test(platform + ': a note that was already waiting is kept and added to', async () => {
    const waiting = { removed: ['Instagram'], replaced: [], tracking: true };
    const { view } = await started({ local: Object.assign(old111(), { updateNotice: waiting }) });
    assert.deepEqual(plain(view.notice.removed), ['Instagram']);
    assert.equal(view.notice.tracking, true);
    assert.deepEqual(plain(view.notice.switchedOff), OFF_LABELS);
  });

  test(platform + ': settings that need no change get no note, and are marked as done', async () => {
    const stored = PP.defaultSettings();
    const { bg, view } = await started({ local: { extensionEnabled: true, stripTracking: true, siteSettings: stored.siteSettings } });
    assert.equal(view.notice, null);
    assert.equal(bg.data.local.frontendRevision, M.FRONTENDS_REVISION);
  });

  test(platform + ': a fresh install starts on the new defaults and is marked as done', async () => {
    const { bg, view } = await started({});
    assert.equal(view.sites['youtube.com'].preferredInstance, fresh('youtube.com'));
    assert.equal(view.sites['music.youtube.com'].enabled, false);
    assert.equal(view.notice, null);
    assert.equal(bg.data.local.frontendRevision, M.FRONTENDS_REVISION);
  });

  test(platform + ': the update from 1.0.x goes through the same lists, and is marked as done', async () => {
    const live = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'live-1.0.0-redirectSettings.json'), 'utf8'));
    const { bg, view } = await started({ sync: { redirectSettings: live } });
    assert.equal(view.sites['music.youtube.com'].enabled, false);
    assert.equal(view.sites['translate.google.com'].enabled, false);
    assert.equal(view.sites['youtube.com'].preferredInstance, fresh('youtube.com'));
    assert.deepEqual(plain(view.notice.switchedOff), ['YouTube Music', 'Google Translate']);
    assert.equal(bg.data.local.frontendRevision, M.FRONTENDS_REVISION);
  });

  test(platform + ': settings marked with a later revision are left as they are', async () => {
    const { bg, view } = await started({ local: Object.assign(old111(), { frontendRevision: M.FRONTENDS_REVISION + 1 }) });
    assert.equal(view.sites['youtube.com'].preferredInstance, 'https://yewtu.be');
    assert.equal(view.sites['translate.google.com'].enabled, true);
    assert.deepEqual(localSets(bg), []);
  });
}
