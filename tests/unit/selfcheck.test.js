'use strict';
// What the self-check page says about an address has to be what the redirect code really does with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');

const settings = () => PP.defaultSettings();
const YT = 'https://www.youtube.com/watch?v=abc123&si=track';
const first = (key) => PP.SITES.find((s) => s.key === key).instances[0];

test('a redirected address says where it goes, which rule matched and what was removed', () => {
  const r = PP.explain(YT, settings(), { permission: true });
  assert.equal(r.verdict, 'redirected');
  assert.equal(r.target, first('youtube.com') + '/watch?v=abc123');
  assert.deepEqual(r.site, { key: 'youtube.com', label: 'YouTube', frontend: 'Invidious', enabled: true, mode: 'fixed', optional: false });
  assert.equal(r.rule.kind, 'redirect');
  assert.ok(new RegExp(r.rule.pattern, 'i').test(YT), 'the pattern shown is the one that matches');
  assert.deepEqual(r.removed, ['si']);
  assert.deepEqual(r.blockers, []);
  assert.deepEqual(r.address, { host: 'www.youtube.com', path: '/watch' }, 'the address shown has no query string');
});

test('a page the extension leaves alone says why', () => {
  const wrapper = PP.explain('https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.org%2F', settings(), { permission: true });
  assert.equal(wrapper.verdict, 'left alone');
  assert.equal(wrapper.rule.kind, 'leave alone');
  const maps = PP.explain('https://www.google.com/maps/place/Berlin', settings(), { permission: true });
  assert.equal(maps.verdict, 'left alone');
  assert.equal(maps.rule, null);
  assert.equal(maps.site.label, 'Google Search');
  assert.equal(PP.explain('https://stackoverflow.com/users/1', settings(), { permission: true }).verdict, 'left alone');
});

test('a rule that is switched off is reported as a rule that matches but is blocked, with the reason', () => {
  const master = settings();
  master.extensionEnabled = false;
  const a = PP.explain(YT, master, { permission: true });
  assert.equal(a.verdict, 'blocked');
  assert.deepEqual(a.blockers, ['master off']);
  assert.equal(a.target, first('youtube.com') + '/watch?v=abc123', 'it shows where the address would go');
  const site = settings();
  site.siteSettings['youtube.com'].enabled = false;
  assert.deepEqual(PP.explain(YT, site, { permission: true }).blockers, ['site off']);
  const both = settings();
  both.extensionEnabled = false;
  both.siteSettings['youtube.com'].enabled = false;
  assert.deepEqual(PP.explain(YT, both, { permission: true }).blockers, ['master off', 'site off']);
  assert.equal(PP.explain('https://www.google.com/maps', master, { permission: true }).verdict, 'left alone', 'an address no rule would touch is not blamed on a switch');
});

test('missing browser access is a blocker, and not knowing is not', () => {
  const wiki = 'https://en.wikipedia.org/wiki/Foo';
  const no = PP.explain(wiki, settings(), { permission: false });
  assert.equal(no.verdict, 'blocked');
  assert.deepEqual(no.blockers, ['no access']);
  assert.equal(no.site.optional, true);
  assert.equal(PP.explain(wiki, settings(), { permission: true }).verdict, 'redirected');
  assert.equal(PP.explain(wiki, settings(), {}).verdict, 'redirected');
  assert.equal(PP.explain('https://en.wikipedia.org/w/index.php?action=edit', settings(), { permission: false }).verdict, 'left alone');
});

test('an address of another site, a front end the extension sent you to, and things that are not web addresses', () => {
  assert.equal(PP.explain('https://example.org/', settings()).verdict, 'not handled');
  assert.equal(PP.explain('https://example.org/', settings()).site, null);
  const back = PP.explain(first('youtube.com') + '/watch?v=1', settings());
  assert.equal(back.verdict, 'not handled');
  assert.equal(back.cameFrom, 'www.youtube.com');
  for (const bad of ['', 'nope', 'about:blank', 'javascript:alert(1)', 'chrome-extension://x/a.html', 'file:///etc/passwd', null, undefined, 7, {}]) {
    const r = PP.explain(bad, settings());
    assert.equal(r.verdict, 'not handled', String(bad));
    assert.equal(r.site, null);
  }
});

test('blog addresses and subdomains are matched like the redirect does', () => {
  assert.equal(PP.explain('https://someone.tumblr.com/post/1', settings()).site.key, 'tumblr.com');
  assert.equal(PP.explain('https://de.m.wikipedia.org/wiki/Foo', settings()).site.key, 'wikipedia.org');
  assert.equal(PP.explain('https://tumblr.com.evil.example/', settings()).site, null);
  assert.equal(PP.explain('https://evil.example/https://www.youtube.com/', settings()).site, null);
});

test('the instance in use and what the last check found about it', () => {
  const now = Date.UTC(2026, 10, 24);
  const s = settings();
  s.siteSettings['youtube.com'].mode = 'auto';
  const url = first('youtube.com');
  const health = { [url]: { state: 'down', reason: 'HTTP 502', ms: 5, at: now - 3600 * 1000 } };
  const r = PP.explain(YT, s, { health, now });
  assert.deepEqual(r.instance, { url, mode: 'auto', builtin: true, dead: 0, health: { state: 'down', reason: 'HTTP 502', at: now - 3600 * 1000, fresh: true } });
  assert.equal(PP.explain(YT, s, { health: { [url]: Object.assign({}, health[url], { at: now - 30 * 24 * 3600 * 1000 }) }, now }).instance.health.fresh, false);
  assert.equal(PP.explain(YT, s, { now }).instance.health, null);
  const custom = PP.applyChange(settings(), { sites: { 'youtube.com': { customInstances: ['https://my.example.org'], preferredInstance: 'https://my.example.org' } } });
  assert.equal(PP.explain(YT, custom, {}).instance.builtin, false);
  const random = settings();
  random.siteSettings['youtube.com'].mode = 'random';
  const drawn = PP.withPicks(random, { 'youtube.com': PP.SITES.find((x) => x.key === 'youtube.com').instances[2] });
  const seen = PP.explain(YT, random, { active: drawn });
  assert.equal(seen.instance.url, PP.SITES.find((x) => x.key === 'youtube.com').instances[2], 'a Random site shows the instance it drew');
  assert.equal(seen.target, PP.SITES.find((x) => x.key === 'youtube.com').instances[2] + '/watch?v=abc123');
});

test('the explanation agrees with the redirect for every case and every hostile address', () => {
  const dir = path.join(__dirname, '..');
  const cases = JSON.parse(fs.readFileSync(path.join(dir, 'cases.json'), 'utf8')).cases.map((c) => c.from);
  const hostile = JSON.parse(fs.readFileSync(path.join(dir, 'fixtures', 'hostile.json'), 'utf8')).urls.map((e) => e.url);
  const s = settings();
  for (const url of cases.concat(hostile)) {
    const want = PP.computeRedirect(url, s);
    const r = PP.explain(url, s, { permission: true });
    assert.equal(r.verdict === 'redirected', want !== null, url + ' -> ' + r.verdict);
    if (want !== null) assert.equal(r.target, want, url);
    assert.ok(['redirected', 'left alone', 'not handled', 'blocked'].includes(r.verdict));
  }
});

test('a very long address is explained quickly', () => {
  const t0 = process.hrtime.bigint();
  PP.explain('https://translate.google.com/?' + 'sl=a&tl=b&'.repeat(30000), settings(), { permission: true });
  PP.explain('https://www.youtube.com/watch?' + 'utm_x=1&'.repeat(30000), settings(), { permission: true });
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 1000);
});
