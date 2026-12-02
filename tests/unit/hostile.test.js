'use strict';
// Addresses and settings a hostile page, link or file could present.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');
const { simulate } = require('./lib/dnr.js');
const { everySiteOn } = require('./lib/settings.js');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'hostile.json'), 'utf8'));
const settings = everySiteOn(PP.defaultSettings());
const defaultOf = (key) => PP.SITES.find((s) => s.key === key).instances[0];
const expected = (e) => (e.to === null ? null : e.to.replace('{I}', defaultOf(e.site)));

test('each hostile address goes where the fixture says, and never off the instance host', () => {
  for (const e of fixture.urls) {
    const got = PP.computeRedirect(e.url, settings);
    assert.equal(got, expected(e), e.name + ': ' + e.url);
    if (got !== null) {
      assert.equal(new URL(got).origin, new URL(defaultOf(e.site)).origin, e.name + ' left the instance host: ' + got);
      assert.ok(!/[\r\n\u0000]/.test(got), e.name + ' carries a raw control character');
    }
  }
});

test('the rules built for Chrome agree with the Firefox handler on every hostile address and every case', () => {
  const rules = PP.buildDnrRules(settings);
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cases.json'), 'utf8')).cases;
  const urls = fixture.urls.filter((e) => !e.chromeDiffers).map((e) => e.url).concat(cases.map((c) => c.from));
  for (const url of urls) assert.equal(simulate(rules, url), PP.computeRedirect(url, settings), url);
});

test('every regex is inside the subset Chrome accepts (no look-around, no back references, short)', () => {
  for (const on of [true, false]) {
    const s = PP.defaultSettings();
    s.stripTracking = on;
    for (const rule of PP.buildDnrRules(s)) {
      const re = rule.condition.regexFilter;
      assert.ok(!/\(\?[=!<]/.test(re), 'look-around in ' + re);
      assert.ok(!/\\[1-9]/.test(re), 'back reference in ' + re);
      assert.ok(re.length < 400, 'long regex (' + re.length + ') ' + re.slice(0, 60));
    }
  }
});

test('a redirect pattern consumes the whole address up to the fragment, so Chrome keeps nothing of the original', () => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cases.json'), 'utf8')).cases;
  const urls = fixture.urls.map((e) => e.url).concat(cases.map((c) => c.from), ['https://www.youtube.com/watch?v=1#t=1', 'https://en.wikipedia.org/wiki/A?b=1#c']);
  let checked = 0;
  for (const { rule } of PP.activeRules(settings)) {
    if (rule.allow || rule.track) continue;
    for (const url of urls) {
      const m = new RegExp(rule.regex, 'i').exec(url);
      if (!m) continue;
      checked++;
      const rest = url.slice(m.index + m[0].length);
      assert.ok(rest === '' || rest.startsWith('#'), rule.regex + ' leaves "' + rest.slice(0, 40) + '" of ' + url);
    }
  }
  assert.ok(checked > 40, 'only ' + checked + ' matches checked');
});

test('addresses typed as an instance: the table in the fixture', () => {
  for (const e of fixture.instances) assert.equal(PP.normalizeInstance(e.input), e.normalized, JSON.stringify(e.input));
  for (const bad of fixture.notInstances) assert.equal(PP.normalizeInstance(bad), null, JSON.stringify(bad));
});

test('very long addresses are answered quickly, for every site', () => {
  const budgetMs = 250;
  const long = (host, path, filler) => 'https://' + host + path + filler;
  const attacks = [
    '&a'.repeat(50000), '&sl=x'.repeat(30000), 'sl=a&tl=b&'.repeat(30000), '&utm_x=1'.repeat(30000) + '&v=1', '?'.repeat(100000), '/'.repeat(100000),
    'x=1&'.repeat(20000) + 'sl=a&' + 'y=1&'.repeat(20000) + 'tl=b&' + 'z&'.repeat(20000) + 'text=c'
  ];
  for (const site of PP.SITES) {
    const host = site.hosts[0].replace(/^\*\./, 'en.');
    for (const a of attacks) {
      for (const url of [long(host, '/watch?', a), long(host, '/search?q=cats&', a), long(host, '/?', a), long(host, '/wiki/' + a.slice(0, 2000), '?x=1')]) {
        const t0 = process.hrtime.bigint();
        PP.computeRedirect(url, settings);
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        assert.ok(ms < budgetMs, site.key + ': ' + ms.toFixed(0) + ' ms for ' + url.slice(0, 80) + '... (' + url.length + ' characters)');
      }
    }
  }
});

test('an imported file cannot make the extension read an unbounded list', () => {
  const many = Array.from({ length: 200000 }, (_, i) => 'https://i' + i + '.example.org');
  const t0 = process.hrtime.bigint();
  const { settings: next, report } = PP.importSettings(PP.defaultSettings(), { app: 'privacy-please', format: 1, sites: { 'reddit.com': { customInstances: many } } });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, ms.toFixed(0) + ' ms');
  assert.equal(next.siteSettings['reddit.com'].customInstances.length, PP.MAX_CUSTOM);
  assert.ok(report.skipped.some((l) => /only the first/.test(l)));
  const lib = PP.importSettings(PP.defaultSettings(), { redlib: many });
  assert.equal(lib.settings.siteSettings['reddit.com'].customInstances.length, PP.MAX_CUSTOM);
});
