'use strict';
// What a check finds out about an instance, how that is stored, and what Auto and Random do with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');

const NOW = Date.UTC(2026, 10, 24, 12, 0, 0);
const DAY = 24 * 3600 * 1000;
const site = (key) => PP.SITES.find((s) => s.key === key);
const YT = site('youtube.com').instances;           // four instances
const entry = (state, at = NOW, reason = 'r') => ({ state, reason, ms: 120, at });
const page = (status, body, host = 'inv.example') => ({ status, finalUrl: 'https://' + host + '/', bytes: body.length, body });
const filler = 'x'.repeat(600);

// ---- what a check calls a page ----

test('a 502, a 530 and a bot check page are each called by their real class', () => {
  const bad = PP.classifyProbe(page(502, '<html><title>502 Bad Gateway</title>nginx' + filler), 'inv.example');
  assert.deepEqual(bad, { class: 'error', reason: 'HTTP 502' });
  const cf = PP.classifyProbe(page(530, '<html><title>Error 1016 Origin DNS error | inv.example | Cloudflare</title>' + filler), 'inv.example');
  assert.deepEqual(cf, { class: 'error', reason: 'HTTP 530' });
  for (const [status, body] of [[200, '<title>Making sure you\'re not a bot!</title>' + filler], [403, '<title>Just a moment...</title>' + filler], [503, '<script src="/cdn-cgi/challenge-platform/h/b"></script>' + filler]]) {
    assert.equal(PP.classifyProbe(page(status, body), 'inv.example').class, 'challenge', status + ' ' + body.slice(0, 30));
  }
  assert.equal(PP.classifyProbe(page(200, '<html><title>Video</title>' + filler), 'inv.example').class, 'content');
});

test('three answers for an instance: serves content, needs a browser check, down', () => {
  const ok = PP.classifyProbe(page(200, '<title>Video</title>' + filler), 'inv.example');
  const bot = PP.classifyProbe(page(200, '<title>Just a moment...</title>' + filler), 'inv.example');
  const gateway = PP.classifyProbe(page(502, 'Bad Gateway' + filler), 'inv.example');
  const cloudflare = PP.classifyProbe(page(530, 'Error 1016' + filler), 'inv.example');
  const moved = PP.classifyProbe(page(200, '<html>' + filler, 'elsewhere.example'), 'inv.example');
  const none = PP.classifyProbe({ error: 'no answer within 10 seconds' }, 'inv.example');
  assert.equal(PP.healthOf(ok, ok).state, 'content');
  assert.equal(PP.healthOf(ok, null).state, 'content', 'a site with no sample page needs only the home page');
  assert.equal(PP.healthOf(bot, null).state, 'challenge');
  assert.equal(PP.healthOf(ok, bot).state, 'challenge', 'a bot check on the sample page counts');
  assert.deepEqual(PP.healthOf(gateway, null), { state: 'down', reason: 'HTTP 502' });
  assert.deepEqual(PP.healthOf(cloudflare, null), { state: 'down', reason: 'HTTP 530' });
  assert.equal(PP.healthOf(moved, null).state, 'down');
  assert.match(PP.healthOf(moved, null).reason, /elsewhere\.example/);
  assert.equal(PP.healthOf(none, null).state, 'down');
  const half = PP.healthOf(ok, gateway);
  assert.equal(half.state, 'down');
  assert.match(half.reason, /home page works.*HTTP 502/);
});

test('an instance that answers with a redirect has its own answer, and is not called down', () => {
  const ok = PP.classifyProbe(page(200, '<title>Video</title>' + filler), 'inv.example');
  const redirect = PP.classifyProbe({ redirect: 'answers with a redirect, which the check does not follow' }, 'inv.example');
  assert.deepEqual(redirect, { class: 'redirects', reason: 'answers with a redirect, which the check does not follow' });
  assert.equal(PP.probeVerdict(redirect, null), 'redirects');
  assert.deepEqual(PP.healthOf(redirect, null), { state: 'redirects', reason: 'answers with a redirect, which the check does not follow' });
  assert.equal(PP.healthOf(redirect, ok).state, 'redirects', 'the sample page is not asked when the home page does not serve content, and a redirect there stays a redirect');
  const half = PP.healthOf(ok, redirect);
  assert.equal(half.state, 'redirects', 'a home page that works with a sample page that answers with a redirect');
  assert.equal(half.reason, 'the sample page answers with a redirect, which the check does not follow');
  assert.equal(PP.classifyProbe({ redirect: true }, 'inv.example').reason, 'answers with a redirect');
  assert.equal(PP.classifyProbe({ redirect: 'a\u0000b\n' + 'z'.repeat(500) }, 'inv.example').reason.length <= 90, true, 'the text is cleaned like any other');
  assert.equal(PP.healthOf(PP.classifyProbe({ error: 'timeout' }, 'inv.example'), null).state, 'down', 'an error is still down');
  assert.ok(PP.HEALTH_STATES.includes('redirects'));
});

test('text that came from a server is one short plain line', () => {
  const dirty = 'Bad\u0000 \u202eNews\u202c\r\n\tline\u2028two' + ' z'.repeat(200);
  const clean = PP.cleanText(dirty, 40);
  assert.ok(clean.length <= 40);
  assert.equal(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(clean), false);
  assert.ok(clean.startsWith('Bad News'));
  const res = PP.classifyProbe(page(200, '<title>\u202e<img src=x onerror=alert(1)>' + 'A'.repeat(300) + '</title>' + 'x'.repeat(100000), 'inv.example'), 'inv.example');
  assert.ok(res.reason.length <= 140, res.reason.length + '');
});

// ---- what is stored ----

test('results are stored per built-in instance, stamped, and cleaned', () => {
  const stored = PP.mergeHealth({}, [{ url: YT[0], state: 'content', reason: 'HTTP 200\nok\u202e', ms: 321.7 }, { url: YT[1], state: 'down', reason: 'HTTP 502', ms: null }], NOW);
  assert.deepEqual(stored[YT[0]], { state: 'content', reason: 'HTTP 200 ok', ms: 322, at: NOW });
  assert.deepEqual(stored[YT[1]], { state: 'down', reason: 'HTTP 502', ms: null, at: NOW, fails: 1 });
  const later = PP.mergeHealth(stored, [{ url: YT[0], state: 'down', reason: 'HTTP 530', ms: 5 }], NOW + 1000);
  assert.equal(later[YT[0]].state, 'down');
  assert.equal(later[YT[1]].at, NOW, 'an instance that was not asked again keeps its old result');
});

test('a redirect result is stored and read back as its own state', () => {
  const stored = PP.mergeHealth({}, [{ url: YT[0], state: 'redirects', reason: 'answers with a redirect, which the check does not follow', ms: 40 }], NOW);
  assert.deepEqual(stored[YT[0]], { state: 'redirects', reason: 'answers with a redirect, which the check does not follow', ms: 40, at: NOW });
  assert.deepEqual(PP.normalizeHealth(stored, NOW), stored);
  assert.equal(PP.explain('https://www.youtube.com/watch?v=1', PP.defaultSettings(), { health: stored, now: NOW }).instance.health.state, 'redirects');
});

test('anything that is not a result for an address the settings use is refused, and the old results stay', () => {
  const known = PP.knownInstances(PP.defaultSettings());
  const before = PP.mergeHealth({}, [{ url: YT[0], state: 'content', reason: '', ms: 1 }], NOW, 'check', known);
  for (const bad of [
    [{ url: 'https://evil.example', state: 'content' }], [{ url: YT[0], state: 'great' }], [{ url: 7, state: 'down' }], [null], ['x'],
    [{ url: '__proto__', state: 'down' }], 'not a list', { url: YT[0], state: 'down' }, Array.from({ length: 201 }, () => ({ url: YT[0], state: 'down' }))
  ]) assert.throws(() => PP.mergeHealth(before, bad, NOW + 1, 'check', known), /check result|list of check/, JSON.stringify(bad).slice(0, 60));
  assert.equal(before[YT[0]].state, 'content');
});

test('a stored result is kept only for an address the settings use, and a hostile storage entry is dropped', () => {
  const tampered = {
    [YT[0]]: { state: 'content', reason: '<img src=x onerror=alert(1)>\n', ms: 10, at: NOW },
    'https://custom.example': { state: 'content', reason: 'x', ms: 1, at: NOW },
    [YT[1]]: { state: 'great', reason: 'x', ms: 1, at: NOW },
    [YT[2]]: { state: 'down', reason: 'x', ms: 1, at: NOW + 400 * DAY },
    [YT[3]]: { state: 'down', reason: 'x', ms: 1, at: 'yesterday' }
  };
  const out = PP.normalizeHealth(tampered, NOW, PP.knownInstances(PP.defaultSettings()));
  assert.deepEqual(Object.keys(out), [YT[0]]);
  assert.equal(out[YT[0]].reason, '<img src=x onerror=alert(1)>', 'kept as plain text; every page shows it as text');
  for (const bad of [null, 7, 'x', [], undefined]) assert.deepEqual(PP.normalizeHealth(bad, NOW), {});
});

test('a result older than two weeks counts as unknown', () => {
  assert.equal(PP.rankOf(entry('content', NOW - 13 * DAY), NOW), 0);
  assert.equal(PP.rankOf(entry('content', NOW - 15 * DAY), NOW), null);
  assert.equal(PP.rankOf(undefined, NOW), null);
  assert.equal(PP.rankOf(entry('challenge'), NOW), 1);
  assert.equal(PP.rankOf(entry('redirects'), NOW), 2, 'a redirect is not known to serve content, and is better than down');
  assert.equal(PP.rankOf(entry('down'), NOW), 3);
});

// ---- Auto ----

const auto = (key, extra = {}) => {
  const s = PP.defaultSettings();
  Object.assign(s.siteSettings[key], { mode: 'auto' }, extra);
  return s;
};

test('Auto stays where it is while nothing is known or the instance serves content', () => {
  const s = auto('youtube.com');
  assert.deepEqual(PP.applyAuto(s, {}, NOW).switched, []);
  assert.deepEqual(PP.applyAuto(s, { [YT[0]]: entry('content'), [YT[1]]: entry('content') }, NOW).switched, []);
  assert.deepEqual(PP.applyAuto(s, { [YT[1]]: entry('content') }, NOW).switched, [], 'the current instance was not checked, so it is not known to be bad');
});

test('Auto moves off an instance that is down to the first one that serves content, and says so', () => {
  const s = auto('youtube.com');
  const r = PP.applyAuto(s, { [YT[0]]: entry('down'), [YT[1]]: entry('down'), [YT[2]]: entry('content'), [YT[3]]: entry('content') }, NOW);
  assert.equal(r.settings.siteSettings['youtube.com'].preferredInstance, YT[2]);
  assert.deepEqual(r.switched, [{ key: 'youtube.com', label: 'YouTube', from: YT[0], to: YT[2] }]);
  assert.equal(s.siteSettings['youtube.com'].preferredInstance, YT[0], 'the settings it was given are not changed');
});

test('Auto is sticky: it does not go back when the old instance recovers, and moves again only when its own one fails', () => {
  let s = PP.applyAuto(auto('youtube.com'), { [YT[0]]: entry('down'), [YT[1]]: entry('content') }, NOW).settings;
  assert.equal(s.siteSettings['youtube.com'].preferredInstance, YT[1]);
  const recovered = { [YT[0]]: entry('content', NOW + 1000), [YT[1]]: entry('content', NOW + 1000) };
  s = PP.applyAuto(s, recovered, NOW + 2000).settings;
  assert.equal(s.siteSettings['youtube.com'].preferredInstance, YT[1], 'stays on the new one');
  s = PP.applyAuto(s, { [YT[0]]: entry('content', NOW + 5000), [YT[1]]: entry('down', NOW + 5000) }, NOW + 6000).settings;
  assert.equal(s.siteSettings['youtube.com'].preferredInstance, YT[0], 'the new one failed, so it moves');
});

test('Auto prefers a bot check to a dead instance, and stays when nothing is better', () => {
  const s = auto('youtube.com');
  assert.equal(PP.applyAuto(s, { [YT[0]]: entry('down'), [YT[1]]: entry('down'), [YT[2]]: entry('challenge') }, NOW).settings.siteSettings['youtube.com'].preferredInstance, YT[2]);
  assert.deepEqual(PP.applyAuto(s, { [YT[0]]: entry('down'), [YT[1]]: entry('down'), [YT[2]]: entry('down'), [YT[3]]: entry('down') }, NOW).switched, []);
  const onBot = auto('youtube.com', { preferredInstance: YT[2] });
  assert.equal(PP.applyAuto(onBot, { [YT[2]]: entry('challenge'), [YT[3]]: entry('content') }, NOW).settings.siteSettings['youtube.com'].preferredInstance, YT[3], 'a bot check is left for one that serves content');
  assert.deepEqual(PP.applyAuto(onBot, { [YT[2]]: entry('challenge'), [YT[0]]: entry('down') }, NOW).switched, [], 'but not for a dead one');
});

test('Auto leaves an instance that answers with a redirect for one that serves content, prefers it to a dead one and a bot check to it', () => {
  const onRedirect = auto('youtube.com');
  const to = (s, health) => PP.applyAuto(s, health, NOW).settings.siteSettings['youtube.com'].preferredInstance;
  assert.equal(to(onRedirect, { [YT[0]]: entry('redirects'), [YT[1]]: entry('content') }), YT[1], 'a redirect is left for one that serves content');
  assert.equal(to(onRedirect, { [YT[0]]: entry('redirects'), [YT[1]]: entry('challenge') }), YT[1], 'and for a bot check');
  assert.deepEqual(PP.applyAuto(onRedirect, { [YT[0]]: entry('redirects'), [YT[1]]: entry('down') }, NOW).switched, [], 'but not for a dead one');
  assert.equal(to(onRedirect, { [YT[0]]: entry('down'), [YT[1]]: entry('redirects') }), YT[1], 'a dead instance is left for one that answers with a redirect');
  assert.equal(to(onRedirect, { [YT[0]]: entry('down'), [YT[1]]: entry('redirects'), [YT[2]]: entry('challenge') }), YT[2], 'a bot check is preferred to a redirect');
  const random = PP.defaultSettings(); random.siteSettings['youtube.com'].mode = 'random';
  assert.deepEqual(PP.updatePicks(random, { [YT[0]]: entry('redirects'), [YT[1]]: entry('content') }, {}, NOW, () => 0), { 'youtube.com': YT[1] }, 'Random draws only among instances that served content');
});

test('Auto ignores results that are too old, leaves custom addresses alone and never touches Fixed or Random sites', () => {
  const stale = { [YT[0]]: entry('down', NOW - 20 * DAY), [YT[1]]: entry('content') };
  assert.deepEqual(PP.applyAuto(auto('youtube.com'), stale, NOW).switched, []);
  const custom = auto('youtube.com', { customInstances: ['https://my.example.org'], preferredInstance: 'https://my.example.org' });
  assert.deepEqual(PP.applyAuto(custom, { [YT[0]]: entry('content'), [YT[1]]: entry('content') }, NOW).switched, [], 'a custom address is never known to be bad');
  for (const mode of ['fixed', 'random']) {
    const s = PP.defaultSettings();
    s.siteSettings['youtube.com'].mode = mode;
    assert.deepEqual(PP.applyAuto(s, { [YT[0]]: entry('down'), [YT[1]]: entry('content') }, NOW).switched, [], mode);
  }
});

// ---- Random ----

const fixed = (key, extra = {}) => {
  const s = PP.defaultSettings();
  Object.assign(s.siteSettings[key], { mode: 'fixed' }, extra);
  return s;
};

const random = (key, extra = {}) => {
  const s = PP.defaultSettings();
  Object.assign(s.siteSettings[key], { mode: 'random' }, extra);
  return s;
};

test('Random draws only among instances that served content in a check', () => {
  const s = random('youtube.com');
  const health = { [YT[0]]: entry('down'), [YT[1]]: entry('content'), [YT[2]]: entry('challenge'), [YT[3]]: entry('content') };
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(PP.updatePicks(s, health, {}, NOW, () => (i % 2 ? 0.99 : 0))['youtube.com']);
  assert.deepEqual([...seen].sort(), [YT[1], YT[3]].sort());
  const real = new Set();
  for (let i = 0; i < 200; i++) real.add(PP.updatePicks(s, health, {}, NOW)['youtube.com']);
  assert.deepEqual([...real].sort(), [YT[1], YT[3]].sort(), 'with the real random function too');
});

test('Random keeps its draw while it still serves content, draws again when it does not, and has none when nothing was checked', () => {
  const s = random('youtube.com');
  const both = { [YT[1]]: entry('content'), [YT[3]]: entry('content') };
  assert.equal(PP.updatePicks(s, both, { 'youtube.com': YT[3] }, NOW, () => 0)['youtube.com'], YT[3], 'sticky for the session');
  assert.equal(PP.updatePicks(s, { [YT[1]]: entry('content'), [YT[3]]: entry('down') }, { 'youtube.com': YT[3] }, NOW, () => 0.7)['youtube.com'], YT[1]);
  assert.deepEqual(PP.updatePicks(s, {}, {}, NOW), {});
  assert.deepEqual(PP.updatePicks(s, { [YT[0]]: entry('down') }, { 'youtube.com': YT[0] }, NOW), {});
  assert.deepEqual(PP.updatePicks(PP.defaultSettings(), both, {}, NOW), {}, 'a Fixed site has no draw');
  assert.deepEqual(PP.updatePicks(s, both, { 'youtube.com': 'https://evil.example' }, NOW, () => 0), { 'youtube.com': YT[1] }, 'a draw that is not eligible is dropped');
});

test('the rules use the draw for a Random site and the chosen instance for every other', () => {
  const s = random('youtube.com');
  const used = PP.withPicks(s, { 'youtube.com': YT[3], 'reddit.com': 'https://evil.example' });
  assert.equal(used.siteSettings['youtube.com'].preferredInstance, YT[3]);
  assert.equal(PP.computeRedirect('https://www.youtube.com/watch?v=1', used), YT[3] + '/watch?v=1');
  assert.equal(PP.computeRedirect('https://www.youtube.com/watch?v=1', s), YT[0] + '/watch?v=1', 'without a draw the chosen instance is used');
  assert.equal(used.siteSettings['reddit.com'].preferredInstance, s.siteSettings['reddit.com'].preferredInstance, 'a draw for a site that is not on Random is ignored');
  assert.equal(PP.withPicks(s, { 'youtube.com': 'https://evil.example' }).siteSettings['youtube.com'].preferredInstance, YT[0], 'a draw outside the list is ignored');
  assert.equal(s.siteSettings['youtube.com'].preferredInstance, YT[0], 'the settings are not changed');
  const rules = PP.buildDnrRules(used).filter((r) => r.action.redirect && r.action.redirect.regexSubstitution);
  assert.ok(rules.some((r) => r.action.redirect.regexSubstitution.startsWith(YT[3])));
});

// ---- the setting itself ----

test('every site starts on Auto, and a mode that is not one of the three is dropped or refused', () => {
  const d = PP.defaultSettings();
  for (const s of PP.SITES) assert.equal(d.siteSettings[s.key].mode, 'auto');
  const stored = JSON.parse(JSON.stringify(d));
  stored.siteSettings['youtube.com'].mode = 'random';
  stored.siteSettings['reddit.com'].mode = 'sometimes';
  stored.siteSettings['x.com'].mode = { evil: 1 };
  const out = PP.normalize(stored);
  assert.equal(out.siteSettings['youtube.com'].mode, 'random');
  assert.equal(out.siteSettings['reddit.com'].mode, 'auto');
  assert.equal(out.siteSettings['x.com'].mode, 'auto');
  assert.equal(PP.applyChange(d, { sites: { 'youtube.com': { mode: 'fixed' } } }).siteSettings['youtube.com'].mode, 'fixed');
  for (const bad of ['sometimes', 7, null, {}, '__proto__']) assert.throws(() => PP.applyChange(d, { sites: { 'youtube.com': { mode: bad } } }), /way of choosing/);
});

test('the way of choosing survives an export and an import, and a bad value in a file is skipped and listed', () => {
  const s = fixed('youtube.com');
  s.siteSettings['reddit.com'].mode = 'random';
  const file = JSON.parse(JSON.stringify(PP.exportSettings(s, '1.1.0')));
  assert.equal(file.sites['youtube.com'].mode, 'fixed');
  const back = PP.importSettings(PP.defaultSettings(), file);
  assert.deepEqual(back.settings, s);
  const hostile = { app: 'privacy-please', format: 1, sites: { 'youtube.com': { mode: 'nonsense' }, 'reddit.com': { mode: ['auto'] }, 'x.com': { mode: 'auto' } } };
  const r = PP.importSettings(PP.defaultSettings(), hostile);
  assert.equal(r.settings.siteSettings['youtube.com'].mode, 'auto');
  assert.equal(r.settings.siteSettings['x.com'].mode, 'auto');
  assert.equal(r.report.skipped.filter((l) => /way of choosing/.test(l)).length, 2);
});

test('what the pages render carries the mode, the instance in use, what to ask permission for and what is known', () => {
  const s = random('youtube.com');
  const used = PP.withPicks(s, { 'youtube.com': YT[3] });
  const view = PP.describe(s, [], { health: { [YT[3]]: entry('content', NOW) }, inUse: used, now: NOW });
  assert.equal(view.sites['youtube.com'].mode, 'random');
  assert.equal(view.sites['youtube.com'].inUse, YT[3]);
  assert.equal(view.sites['youtube.com'].preferredInstance, YT[0]);
  assert.deepEqual(view.sites['youtube.com'].checkPatterns.sort(), YT.map((u) => u + '/*').sort());
  assert.deepEqual(Object.keys(view.health), [YT[3]]);
  assert.equal(PP.describe(s, []).sites['youtube.com'].inUse, YT[0], 'without a draw the instance in use is the chosen one');
});

test('every site names a sample page or none, and the two Nitter sites share their instances', () => {
  for (const s of PP.SITES) assert.ok(s.sample === null || /^\/[^\s]*$/.test(s.sample), s.key);
  assert.deepEqual(site('twitter.com').instances, site('x.com').instances);
});
