'use strict';
// Health memory from real use, the order in which instances are tried, how one probe is judged, and the address of the page that does it.
const test = require('node:test');
const assert = require('node:assert/strict');
const PP = require('../../src/js/core.js');
const F = require('../../src/js/failover.js');
const { simulate } = require('./lib/dnr.js');

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const site = (key) => PP.SITES.find((s) => s.key === key);
const YT = site('youtube.com').instances;
const entry = (state, at = NOW, extra = {}) => Object.assign({ state, reason: 'r', ms: 100, at }, extra);
const use = (state, at = NOW, extra = {}) => entry(state, at, Object.assign({ src: 'use' }, extra));
const defaults = () => PP.defaultSettings();
const cfgOf = (settings, key = 'youtube.com') => settings.siteSettings[key];
const page = (status, body, host = 'inv.example') => ({ status, finalUrl: 'https://' + host + '/watch', bytes: body.length, body });
const filler = 'x'.repeat(600);
const VIDEO = 'https://www.youtube.com/watch?v=abc123';

// ---- health memory ----

test('a result from real use is remembered with where it came from, and a failure seen while every instance failed is marked soft', () => {
  const known = PP.knownInstances(defaults());
  const merged = PP.mergeHealth({}, [{ url: YT[0], state: 'down', reason: 'did not answer', ms: 5000, soft: true }, { url: YT[1], state: 'content', reason: 'HTTP 200', ms: 120 }], NOW, 'use', known);
  assert.deepEqual(merged[YT[0]], { state: 'down', reason: 'did not answer', ms: 5000, at: NOW, src: 'use', soft: true });
  assert.deepEqual(merged[YT[1]], { state: 'content', reason: 'HTTP 200', ms: 120, at: NOW, src: 'use' });
  const checked = PP.mergeHealth({}, [{ url: YT[0], state: 'down', reason: 'x', ms: 1, soft: true, src: 'use' }], NOW, 'check', known);
  assert.deepEqual(Object.keys(checked[YT[0]]).sort(), ['at', 'ms', 'reason', 'state'], 'a check carries no source and no soft mark, whatever the result says');
});

test('a bot check that a browser passes by itself is kept as such, and only a bot check can be', () => {
  const merged = PP.mergeHealth({}, [{ url: YT[0], state: 'challenge', reason: 'x', ms: 1, auto: true }, { url: YT[1], state: 'down', reason: 'x', ms: 1, auto: true }], NOW, 'use');
  assert.equal(merged[YT[0]].auto, true);
  assert.equal(merged[YT[1]].auto, undefined);
});

test('Anubis is a bot check that solves itself; Cloudflare, Gandalf and a captcha are not', () => {
  const anubis = PP.classifyProbe(page(200, '<title>Making sure you\'re not a bot!</title>' + filler), 'inv.example');
  assert.deepEqual([anubis.class, anubis.auto], ['challenge', true]);
  const anubisScript = PP.classifyProbe(page(200, '<script src="/.within.website/x/cmd/anubis/static/js/main.mjs"></script>' + filler), 'inv.example');
  assert.equal(anubisScript.auto, true);
  for (const body of ['<title>Just a moment...</title>' + filler, '<script src="/cdn-cgi/challenge-platform/h/b"></script>' + filler, '<title>Verifying you are human</title>' + filler]) {
    const r = PP.classifyProbe(page(403, body), 'inv.example');
    assert.equal(r.class, 'challenge');
    assert.equal(r.auto, undefined, body.slice(0, 30));
  }
  assert.equal(PP.classifyProbe({ status: 200, finalUrl: 'https://inv.example/.gandalf/check?x=1', bytes: 5e4, body: 'y'.repeat(900) }, 'inv.example').auto, undefined);
  assert.equal(PP.healthOf(anubis, null).auto, true, 'the verdict of a check says so too');
  assert.equal(PP.healthOf(PP.classifyProbe(page(403, '<title>Just a moment...</title>' + filler), 'inv.example'), null).auto, undefined);
});

test('a failure seen in real use is believed for half an hour, a soft one is not believed by Auto at all, a check result for two weeks', () => {
  assert.equal(PP.rankOf(use('down', NOW - 29 * MIN), NOW), 3);
  assert.equal(PP.rankOf(use('down', NOW - 31 * MIN), NOW), null);
  assert.equal(PP.rankOf(use('down', NOW, { soft: true }), NOW), null);
  assert.equal(PP.rankOf(use('content', NOW - 10 * DAY), NOW), 0, 'a success is believed as long as a check result');
  assert.equal(PP.rankOf(entry('down', NOW - 3 * DAY), NOW), 3, 'a check result of three days ago still counts for Auto');
});

test('the memory holds results for addresses the user added, and never more than the limit, oldest dropped first', () => {
  const s = defaults();
  s.siteSettings['youtube.com'].customInstances = ['https://mine.example'];
  s.customRules = [{ source: 'fandom.com', target: 'https://breeze.example.net', enabled: true }];
  const known = PP.knownInstances(s);
  assert.ok(known.has('https://mine.example') && known.has('https://breeze.example.net') && known.has(YT[0]));
  const out = PP.mergeHealth({}, [{ url: 'https://mine.example', state: 'content', reason: '', ms: 1 }], NOW, 'use', known);
  assert.equal(out['https://mine.example'].state, 'content');
  assert.throws(() => PP.mergeHealth({}, [{ url: 'https://stranger.example', state: 'down', reason: '', ms: 1 }], NOW, 'use', known), /check result/);
  const many = {};
  for (let i = 0; i < PP.MAX_HEALTH + 40; i++) many['https://i' + i + '.example'] = entry('content', NOW - i * 1000);
  const kept = PP.normalizeHealth(many, NOW);
  assert.equal(Object.keys(kept).length, PP.MAX_HEALTH);
  assert.ok(kept['https://i0.example'] && !kept['https://i' + (PP.MAX_HEALTH + 39) + '.example'], 'the oldest are the ones that go');
});

// ---- the order in which instances are tried ----

test('the instance in use is tried first, then those that served content, then those not known, then bot checks that solve themselves last of the known', () => {
  const s = defaults();
  const health = { [YT[1]]: entry('content'), [YT[3]]: entry('challenge', NOW, { auto: true }) };
  const { order } = F.order(site('youtube.com'), cfgOf(s), health, NOW);
  assert.deepEqual(order, [YT[0], YT[1], YT[3], YT[2], YT[4]]);
});

test('an instance that failed in the last half hour is left out, and comes back after that', () => {
  const s = defaults();
  const health = { [YT[0]]: use('down', NOW - 10 * MIN), [YT[2]]: entry('down', NOW - 5 * MIN) };
  const first = F.order(site('youtube.com'), cfgOf(s), health, NOW);
  assert.deepEqual(first.order, [YT[1], YT[3], YT[4]]);
  assert.deepEqual(first.left, [YT[0], YT[2]]);
  const later = F.order(site('youtube.com'), cfgOf(s), health, NOW + 40 * MIN);
  assert.deepEqual(later.order, [YT[0], YT[1], YT[2], YT[3], YT[4]], 'unknown again, tried in the list\'s own order with the chosen one first');
  assert.deepEqual(later.left, []);
});

test('a failure seen while every instance failed is believed for five minutes only', () => {
  const health = { [YT[0]]: use('down', NOW - 4 * MIN, { soft: true }) };
  assert.deepEqual(F.order(site('youtube.com'), cfgOf(defaults()), health, NOW).left, [YT[0]]);
  assert.deepEqual(F.order(site('youtube.com'), cfgOf(defaults()), health, NOW + 2 * MIN).left, []);
});

test('a bot check that needs a person counts like a failure; one that solves itself does not', () => {
  const health = { [YT[0]]: use('challenge', NOW), [YT[1]]: use('challenge', NOW, { auto: true }) };
  const out = F.order(site('youtube.com'), cfgOf(defaults()), health, NOW);
  assert.deepEqual(out.left, [YT[0]]);
  assert.equal(out.order[0], YT[1], 'the chosen one is out, so the first of the rest: the one whose check solves itself, which stands better than an unknown one');
  assert.equal(F.standing(use('challenge', NOW, { auto: true }), NOW), 0.5);
  assert.equal(F.standing(use('challenge', NOW), NOW + 31 * MIN), 1, 'a bot check seen long ago is not held against it');
});

test('a Fixed pick that is not known to fail is first even when others are known to serve content; an instance marked dead is never in the list', () => {
  const s = defaults();
  Object.assign(cfgOf(s), { mode: 'fixed', preferredInstance: YT[2], deadInstances: [YT[1]] });
  const health = { [YT[0]]: entry('content'), [YT[1]]: entry('content') };
  const { order } = F.order(site('youtube.com'), cfgOf(s), health, NOW);
  assert.equal(order[0], YT[2]);
  assert.ok(!order.includes(YT[1]));
  assert.deepEqual(order, [YT[2], YT[0], YT[3], YT[4]]);
});

test('"try another" leaves the instances it names out', () => {
  assert.deepEqual(F.order(site('youtube.com'), cfgOf(defaults()), {}, NOW, [YT[0], YT[1]]).order, [YT[2], YT[3], YT[4]]);
});

test('an instance the user added comes after the built-in ones that are not known to fail', () => {
  const s = defaults();
  cfgOf(s).customInstances = ['https://mine.example'];
  const { order } = F.order(site('youtube.com'), cfgOf(s), {}, NOW);
  assert.equal(order[order.length - 1], 'https://mine.example');
});

// ---- the plan for one address ----

const activeOf = (settings, picks) => PP.withPicks(settings, picks || {});

test('the plan lists where the page would go on each instance, with the tracking cleaned, and the address to open when nothing works', () => {
  const s = defaults();
  const plan = F.plan('https://www.youtube.com/watch?v=abc123&si=track&t=30', s, activeOf(s), {}, NOW);
  assert.deepEqual(plan.site, { key: 'youtube.com', label: 'YouTube', frontend: 'Invidious', custom: false });
  assert.equal(plan.original, 'https://www.youtube.com/watch?v=abc123&t=30');
  assert.deepEqual(plan.candidates.map((c) => c.instance), YT.slice(0, F.LIMITS.maxTries));
  assert.deepEqual(plan.candidates.map((c) => c.to), YT.slice(0, F.LIMITS.maxTries).map((i) => i + '/watch?v=abc123&t=30'));
  assert.deepEqual(plan.left, []);
});

test('the plan names what was left out and how long ago it failed', () => {
  const s = defaults();
  const plan = F.plan(VIDEO, s, activeOf(s), { [YT[0]]: use('down', NOW - 12 * MIN) }, NOW);
  assert.equal(plan.candidates[0].instance, YT[1]);
  assert.deepEqual(plan.left, [{ instance: YT[0], state: 'down', reason: 'r', ago: 12 }]);
});

test('an instance that answered in the last five minutes is marked fresh, so the page opens it at once', () => {
  const s = defaults();
  const plan = F.plan(VIDEO, s, activeOf(s), {}, NOW, { fresh: { [YT[0]]: NOW - 4 * MIN, [YT[1]]: NOW - 6 * MIN } });
  assert.deepEqual(plan.candidates.map((c) => c.fresh), [true, false, false, false, false]);
});

test('a Random site is tried from the instance it drew', () => {
  const s = defaults();
  cfgOf(s).mode = 'random';
  const plan = F.plan(VIDEO, s, activeOf(s, { 'youtube.com': YT[2] }), { [YT[2]]: entry('content') }, NOW);
  assert.equal(plan.candidates[0].instance, YT[2]);
});

test('a site that is switched off, or a link the rules leave alone, is simply opened; an address of no listed site has no plan', () => {
  const s = defaults();
  cfgOf(s).enabled = false;
  assert.deepEqual(F.plan(VIDEO, s, activeOf(s), {}, NOW), { passthrough: true, original: VIDEO });
  const on = defaults();
  const wrapper = 'https://www.youtube.com/redirect?q=x';
  assert.equal(F.plan(wrapper, on, activeOf(on), {}, NOW).passthrough, true);
  for (const bad of ['https://example.org/', 'javascript:alert(1)', 'not an address', 'ftp://www.youtube.com/', 'chrome-extension://x/go.html']) assert.equal(F.plan(bad, on, activeOf(on), {}, NOW), null, bad);
});

test('a custom redirect has one candidate, its target', () => {
  const s = defaults();
  s.customRules = [{ source: '*.fandom.com', target: 'https://breeze.example.net/fan', enabled: true }];
  const plan = F.plan('https://starwars.fandom.com/wiki/Luke', s, activeOf(s), {}, NOW);
  assert.equal(plan.site.custom, true);
  assert.deepEqual(plan.candidates.map((c) => [c.instance, c.to]), [['https://breeze.example.net/fan', 'https://breeze.example.net/fan/wiki/Luke']]);
});

test('a plan never offers an address that the rules would redirect again', () => {
  for (const s of PP.SITES) {
    const settings = defaults();
    settings.siteSettings[s.key].enabled = true;
    const sample = { 'youtube.com': VIDEO, 'twitter.com': 'https://twitter.com/jack', 'x.com': 'https://x.com/jack', 'reddit.com': 'https://www.reddit.com/r/privacy', 'google.com': 'https://www.google.com/search?q=cats',
      'translate.google.com': 'https://translate.google.com/?sl=en&tl=de&text=hi' }[s.key];
    if (!sample) continue;
    const plan = F.plan(sample, settings, activeOf(settings), {}, NOW);
    assert.ok(plan.candidates.length > 0, s.key);
    for (const c of plan.candidates) assert.equal(PP.computeRedirect(c.to, settings), null, c.to);
  }
});

// ---- judging one probe ----

test('a page that came back is delivered, and is remembered as serving content', () => {
  const v = F.judge(page(200, '<title>Video</title>' + filler), 'inv.example');
  assert.deepEqual([v.deliver, v.kind], [true, 'content']);
  assert.equal(v.record.state, 'content');
});

test('a server that answers but whose page cannot be read is delivered and nothing is remembered about its content', () => {
  const v = F.judge({ opaque: true, ms: 40 }, 'inv.example');
  assert.deepEqual(v, { deliver: true, kind: 'reached', text: '', record: null });
});

test('no answer and a timeout are not delivered, with their own words, and are remembered as down', () => {
  const none = F.judge({ error: 'no readable answer', ms: 12 }, 'inv.example');
  assert.deepEqual([none.deliver, none.kind, none.text, none.record.state], [false, 'unreachable', 'did not answer', 'down']);
  const slow = F.judge({ error: 'no answer within 5 seconds', timedOut: true, ms: 5000 }, 'inv.example');
  assert.equal(slow.text, 'did not answer within 5 seconds');
  assert.equal(slow.record.ms, 5000);
});

test('an error that says something about the instance is remembered; one that says something about the page is not, but neither is delivered', () => {
  for (const status of [403, 502, 503, 504, 520, 530]) {
    const v = F.judge(page(status, 'Bad Gateway' + filler), 'inv.example');
    assert.equal(v.deliver, false, String(status));
    assert.equal(v.record && v.record.state, 'down', String(status));
    assert.equal(v.text, 'answered with an error (HTTP ' + status + ')');
  }
  for (const status of [400, 404, 410, 429, 500, 501]) {
    const v = F.judge(page(status, 'Not here' + filler), 'inv.example');
    assert.equal(v.deliver, false, String(status));
    assert.equal(v.record, null, status + ' is held against the page, not the instance');
  }
  const empty = F.judge(page(200, 'ok'), 'inv.example');
  assert.deepEqual([empty.deliver, empty.text, empty.record.state], [false, 'sent an empty page', 'down']);
});

test('a bot check that needs a person is not delivered; one that a browser solves is', () => {
  const human = F.judge(page(403, '<title>Just a moment...</title>' + filler), 'inv.example');
  assert.deepEqual([human.deliver, human.kind, human.text, human.record.state], [false, 'bot check', 'showed a bot check', 'challenge']);
  const anubis = F.judge(page(200, '<title>Making sure you\'re not a bot!</title>' + filler), 'inv.example');
  assert.deepEqual([anubis.deliver, anubis.kind, anubis.record.auto], [true, 'check', true]);
});

test('a redirect that was not followed is delivered: the instance may simply move the page', () => {
  const v = F.judge({ redirect: 'answers with a redirect, which the check does not follow' }, 'inv.example');
  assert.deepEqual([v.deliver, v.kind, v.record.state], [true, 'redirect', 'redirects']);
});

test('what a visit remembers: every failure is soft when nothing was delivered, and none is when something was', () => {
  const bad = (instance) => ({ instance, verdict: F.judge({ error: 'no readable answer' }, 'x') });
  const good = { instance: YT[1], verdict: F.judge(page(200, '<title>V</title>' + filler), 'inv.example') };
  const skipped = { instance: YT[2], verdict: { deliver: false, kind: 'skipped', text: 'was skipped', record: null } };
  const lost = F.tally([bad(YT[0]), skipped], false);
  assert.deepEqual(lost.map((r) => [r.url, r.state, r.soft]), [[YT[0], 'down', true]]);
  const won = F.tally([bad(YT[0]), good], true);
  assert.deepEqual(won.map((r) => [r.url, r.state, r.soft]), [[YT[0], 'down', undefined], [YT[1], 'content', undefined]]);
});

// ---- the page's address ----

test('the address of the page carries the original as it is, and what to skip; anything else is not read', () => {
  const hop = 'chrome-extension://abc/html/go.html';
  const url = F.hopUrl(hop, 'https://www.youtube.com/watch?v=1&t=2');
  assert.equal(url, hop + '?o=https://www.youtube.com/watch?v=1&t=2');
  assert.deepEqual(F.parseHop(new URL(url).search), { original: 'https://www.youtube.com/watch?v=1&t=2', skip: [] });
  const again = F.hopUrl(hop, 'https://www.reddit.com/r/privacy?o=skip=x', ['https://a.example', 'https://b.example']);
  assert.deepEqual(F.parseHop(new URL(again).search), { original: 'https://www.reddit.com/r/privacy?o=skip=x', skip: ['https://a.example', 'https://b.example'] });
  for (const bad of ['', '?', '?o=', '?x=1', '?skip=a', '?o', 'o=https://x']) assert.equal(F.parseHop(bad), null, JSON.stringify(bad));
  assert.equal(F.parseHop('?skip=%E0%A4%A&o=https://x.example/'), null, 'a skip list that is not valid text is refused');
  assert.equal(F.parseHop('?skip=' + encodeURIComponent(Array.from({ length: 40 }, (_, i) => 'https://i' + i + '.example').join(',')) + '&o=https://x.example/').skip.length, 12);
});

test('a tab that comes back to the page three times within ten seconds is looping', () => {
  assert.equal(F.looping([NOW - 9000, NOW - 4000, NOW], NOW), true);
  assert.equal(F.looping([NOW - 30000, NOW - 4000, NOW], NOW), false);
  assert.equal(F.looping([NOW - 4000, NOW], NOW), false);
});

test('only the site of the original is left alone in a tab after no front end worked', () => {
  const s = defaults();
  assert.deepEqual(F.exemptDomains(VIDEO, s), ['youtube.com', 'www.youtube.com', 'm.youtube.com']);
  assert.deepEqual(F.exemptDomains('https://en.wikipedia.org/wiki/Cat', s), ['wikipedia.org']);
  s.customRules = [{ source: '*.fandom.com', target: 'https://breeze.example.net', enabled: true }];
  assert.deepEqual(F.exemptDomains('https://starwars.fandom.com/wiki/Luke', s), ['fandom.com']);
  assert.deepEqual(F.exemptDomains('https://example.org/', s), []);
  assert.deepEqual(F.exemptDomains('nonsense', s), []);
});

// ---- the redirect rules ----

test('with the page in between, every redirect rule sends the address to the page and only that, and the other rules stay as they were', () => {
  const s = defaults();
  const hop = 'chrome-extension://abc/html/go.html';
  const plain = PP.buildDnrRules(s);
  const hopped = PP.buildDnrRules(s, hop);
  assert.equal(hopped.length, plain.length);
  hopped.forEach((r, i) => {
    const was = plain[i];
    if (was.action.redirect && was.action.redirect.regexSubstitution) {
      assert.equal(r.action.redirect.regexSubstitution, hop + '?o=\\0');
      assert.deepEqual([r.id, r.priority, r.condition], [was.id, was.priority, was.condition]);
    } else assert.deepEqual(r, was);
  });
});

test('the page is given the address after the tracking cleanup, for every address of cases.json', () => {
  const s = defaults();
  const hop = 'chrome-extension://abc/html/go.html';
  const rules = PP.buildDnrRules(s, hop);
  for (const c of require('../cases.json').cases) {
    if (c.optional) continue;
    const direct = PP.computeRedirect(c.from, s);
    const through = simulate(rules, c.from);
    if (direct === null || direct === PP.resolve(c.from, s).cleaned) assert.equal(through, direct, c.from);
    else assert.equal(through, hop + '?o=' + PP.resolve(c.from, s).cleaned, c.from);
  }
});

test('a Firefox redirect goes where the rules say, once the page that checks is out of the way', () => {
  const s = defaults();
  for (const c of require('../cases.json').cases) {
    if (c.optional) continue;
    const r = PP.resolve(c.from, s);
    const direct = PP.computeRedirect(c.from, s);
    assert.equal(r.to || (r.cleaned !== c.from ? r.cleaned : null), direct, c.from);
  }
});

// ---- the settings ----

test('new installs check before opening, start on Auto and have the daily check off; the daily check is never read from a file', () => {
  const d = defaults();
  assert.deepEqual([d.checkFirst, d.dailyCheck, cfgOf(d).mode], [true, false, 'auto']);
  const out = PP.applyChange(d, { checkFirst: false, dailyCheck: true });
  assert.deepEqual([out.checkFirst, out.dailyCheck], [false, true]);
  assert.deepEqual([PP.normalize({ checkFirst: 'yes', dailyCheck: 1 }).checkFirst, PP.normalize({ dailyCheck: 1 }).dailyCheck], [true, false]);
  const file = JSON.parse(JSON.stringify(PP.exportSettings(Object.assign(defaults(), { dailyCheck: true, checkFirst: false }), '1.2.0')));
  assert.equal(file.checkFirst, false);
  assert.equal('dailyCheck' in file, false, 'the file does not carry it');
  const imported = PP.importSettings(defaults(), Object.assign({}, file, { dailyCheck: true })).settings;
  assert.deepEqual([imported.checkFirst, imported.dailyCheck], [false, false], 'a file that says daily check does not switch it on');
});

test('a person who chose Fixed before keeps it', () => {
  const stored = JSON.parse(JSON.stringify(defaults()));
  stored.siteSettings['youtube.com'].mode = 'fixed';
  delete stored.checkFirst;
  const out = PP.normalize(stored);
  assert.equal(out.siteSettings['youtube.com'].mode, 'fixed');
  assert.equal(out.siteSettings['reddit.com'].mode, 'auto');
  assert.equal(out.checkFirst, true, 'settings from before the page existed get it');
});
