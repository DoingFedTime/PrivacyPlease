'use strict';
// An instance the user marks dead stays out until the user clears the mark: never used, never chosen by Auto or Random.
const test = require('node:test');
const assert = require('node:assert/strict');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');
const { load, plain } = require('./lib/background.js');

const NOW = Date.UTC(2026, 10, 24, 12, 0, 0);
const YT = PP.SITES.find((s) => s.key === 'youtube.com').instances;
const entry = (state) => ({ state, reason: 'r', ms: 5, at: NOW });
const mark = (settings, ...urls) => PP.applyChange(settings, { sites: { 'youtube.com': { deadInstances: urls } } });
const dead = (settings) => settings.siteSettings['youtube.com'].deadInstances;
const chosen = (settings) => settings.siteSettings['youtube.com'].preferredInstance;

test('nothing is marked dead to begin with, and a mark on the chosen instance moves the choice to the next one', () => {
  const d = PP.defaultSettings();
  for (const s of PP.SITES) assert.deepEqual(d.siteSettings[s.key].deadInstances, []);
  const marked = mark(d, YT[0]);
  assert.deepEqual(dead(marked), [YT[0]]);
  assert.equal(chosen(marked), YT[1]);
  assert.equal(PP.computeRedirect('https://www.youtube.com/watch?v=1', marked), YT[1] + '/watch?v=1', 'links no longer go there');
  const other = mark(d, YT[2]);
  assert.equal(chosen(other), YT[0], 'a mark on another instance leaves the choice alone');
});

test('a mark stays until it is cleared, and clearing it brings the instance back', () => {
  let s = mark(PP.defaultSettings(), YT[0], YT[1]);
  assert.equal(chosen(s), YT[2]);
  s = PP.applyChange(s, { sites: { 'reddit.com': { enabled: false } } });
  assert.deepEqual(dead(s), [YT[0], YT[1]], 'saving something else keeps the marks');
  s = PP.applyChange(s, { sites: { 'youtube.com': { deadInstances: [YT[1]] } } });
  assert.deepEqual(dead(s), [YT[1]]);
  assert.equal(PP.applyChange(s, { sites: { 'youtube.com': { preferredInstance: YT[0] } } }).siteSettings['youtube.com'].preferredInstance, YT[0], 'a cleared instance can be chosen again');
});

test('a dead instance cannot be chosen, an unknown one cannot be marked, and one instance always stays', () => {
  const s = mark(PP.defaultSettings(), YT[1]);
  assert.throws(() => PP.applyChange(s, { sites: { 'youtube.com': { preferredInstance: YT[1] } } }), /marked dead/);
  for (const bad of ['https://nope.example', 7, null, {}, ['x']]) assert.throws(() => mark(PP.defaultSettings(), bad), /Not an instance/, JSON.stringify(bad));
  assert.throws(() => mark(PP.defaultSettings(), ...YT), /at least one instance/i);
  const withCustom = PP.applyChange(PP.defaultSettings(), { sites: { 'youtube.com': { customInstances: ['https://my.example.org'] } } });
  assert.doesNotThrow(() => PP.applyChange(withCustom, { sites: { 'youtube.com': { deadInstances: YT } } }), 'a custom address counts as an instance that stays');
  assert.equal(chosen(PP.applyChange(withCustom, { sites: { 'youtube.com': { deadInstances: YT } } })), 'https://my.example.org');
});

test('a mark on an address the user added goes when the address goes, and can be set in the same change that adds it', () => {
  const mine = 'https://my.example.org';
  const s = PP.applyChange(PP.defaultSettings(), { sites: { 'youtube.com': { customInstances: [mine], deadInstances: [mine] } } });
  assert.deepEqual(dead(s), [mine]);
  assert.deepEqual(dead(PP.applyChange(s, { sites: { 'youtube.com': { customInstances: [] } } })), []);
  const stored = JSON.parse(JSON.stringify(s));
  stored.siteSettings['youtube.com'].customInstances = [];
  assert.deepEqual(dead(PP.normalize(stored)), [], 'and so when it is read from storage');
});

test('what storage holds is cleaned: unknown, repeated and non-text marks go, all dead means none, a dead choice moves', () => {
  const base = PP.defaultSettings();
  base.siteSettings['youtube.com'].deadInstances = [YT[0], YT[0], 'https://nope.example', 5, null, { a: 1 }];
  const out = PP.normalize(base);
  assert.deepEqual(dead(out), [YT[0]]);
  assert.equal(chosen(out), YT[1], 'the default choice was dead, so the next one is chosen');
  base.siteSettings['youtube.com'].deadInstances = YT.slice();
  assert.deepEqual(dead(PP.normalize(base)), [], 'every instance dead would leave nothing to use, so the marks are dropped');
  for (const junk of ['x', 7, {}, null, true]) {
    const s = JSON.parse(JSON.stringify(PP.defaultSettings()));
    s.siteSettings['youtube.com'].deadInstances = junk;
    assert.deepEqual(dead(PP.normalize(s)), [], JSON.stringify(junk));
  }
});

test('Auto never moves to a dead instance, however good its last check was, and Random never draws one', () => {
  const s = mark(PP.defaultSettings(), YT[1]);
  s.siteSettings['youtube.com'].mode = 'auto';
  const health = { [YT[0]]: entry('down'), [YT[1]]: entry('content'), [YT[2]]: entry('content') };
  assert.equal(chosen(PP.applyAuto(s, health, NOW).settings), YT[2], 'the first instance that serves content and is not dead');
  const r = JSON.parse(JSON.stringify(s));
  r.siteSettings['youtube.com'].mode = 'random';
  for (let i = 0; i < 60; i++) assert.equal(PP.updatePicks(r, { [YT[1]]: entry('content'), [YT[2]]: entry('content') }, {}, NOW, () => i / 60)['youtube.com'], YT[2]);
  assert.deepEqual(PP.updatePicks(r, { [YT[1]]: entry('content') }, {}, NOW), {}, 'only a dead one served content, so there is no draw');
  assert.equal(PP.withPicks(r, { 'youtube.com': YT[1] }).siteSettings['youtube.com'].preferredInstance, chosen(r), 'a draw of a dead instance is ignored');
});

test('marks are part of a backup, and a file cannot mark what is not an instance or everything', () => {
  const s = mark(PP.defaultSettings(), YT[0], YT[3]);
  const file = JSON.parse(JSON.stringify(PP.exportSettings(s, '1.1.0')));
  assert.deepEqual(file.sites['youtube.com'].deadInstances, [YT[0], YT[3]]);
  const back = PP.importSettings(PP.defaultSettings(), file);
  assert.deepEqual(back.settings, s);
  const hostile = { app: 'privacy-please', format: 1, sites: { 'youtube.com': { deadInstances: [YT[1], 'https://nope.example', 7, null] }, 'reddit.com': { deadInstances: PP.SITES.find((x) => x.key === 'reddit.com').instances } } };
  const r = PP.importSettings(PP.defaultSettings(), hostile);
  assert.deepEqual(dead(r.settings), [YT[1]]);
  assert.deepEqual(r.settings.siteSettings['reddit.com'].deadInstances, []);
  assert.equal(r.report.skipped.filter((l) => /not marked dead/.test(l)).length, 3);
  assert.ok(r.report.skipped.some((l) => /every instance was marked dead/.test(l)));
  const withDefaultDead = mark(PP.defaultSettings(), YT[0]);
  const lib = PP.importSettings(withDefaultDead, { invidious: [YT[0]] });
  assert.notEqual(chosen(lib.settings), YT[0], 'a LibRedirect list cannot bring a dead choice back');
});

test('the self-check says how many instances of the site are marked dead', () => {
  const s = mark(PP.defaultSettings(), YT[0], YT[1]);
  assert.equal(PP.explain('https://www.youtube.com/watch?v=1', s).instance.dead, 2);
});

test('in the background: a mark moves the rules, survives a restart and a check that says the instance is fine', async () => {
  const bg = await load({ platform: 'chrome' });
  const target = () => { const r = bg.rules().find((x) => x.action.redirect && x.action.redirect.regexSubstitution && /youtube/.test(x.condition.regexFilter) && !/redirect/.test(x.condition.regexFilter)); return r && r.action.redirect.regexSubstitution.replace(/\\1$/, ''); };
  await bg.send({ action: 'getSettings' }); // the first answer comes once the start has put its rules in place
  assert.equal(target(), YT[0]);
  const saved = await bg.send({ action: 'saveSettings', data: { sites: { 'youtube.com': { deadInstances: [YT[0]] } } } });
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.equal(saved.result.sites['youtube.com'].preferredInstance, YT[1]);
  assert.deepEqual(plain(saved.result.sites['youtube.com'].deadInstances), [YT[0]]);
  assert.equal(target(), YT[1]);
  await bg.send({ action: 'saveSettings', data: { sites: { 'youtube.com': { mode: 'auto' } } } });
  const checked = await bg.send({ action: 'recordHealth', data: [{ url: YT[0], state: 'content', reason: 'ok', ms: 1 }, { url: YT[1], state: 'down', reason: 'HTTP 502', ms: 1 }, { url: YT[2], state: 'content', reason: 'ok', ms: 1 }] });
  assert.equal(checked.result.sites['youtube.com'].preferredInstance, YT[2], 'Auto skips the dead one that now serves content');
  assert.deepEqual(plain(checked.result.sites['youtube.com'].deadInstances), [YT[0]], 'and the check did not clear the mark');
  const again = await load({ platform: 'chrome', local: plain(bg.data.local) });
  const view = (await again.send({ action: 'getSettings' })).result;
  assert.deepEqual(plain(view.sites['youtube.com'].deadInstances), [YT[0]]);
  const refused = await bg.send({ action: 'saveSettings', data: { sites: { 'youtube.com': { preferredInstance: YT[0] } } } });
  assert.equal(refused.ok, false);
  const cleared = await bg.send({ action: 'saveSettings', data: { sites: { 'youtube.com': { deadInstances: [] } } } });
  assert.deepEqual(plain(cleared.result.sites['youtube.com'].deadInstances), []);
});
