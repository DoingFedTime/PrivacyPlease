'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');

const concrete = (host) => host.replace(/^\*\./, 'en.');

test('a lookalike host never matches a redirect or a tracking rule', () => {
  const settings = PP.defaultSettings();
  const tails = ['/watch?v=1&utm_source=x&gclid=y&si=z&q=cats&sl=en&tl=de&text=hi', '/', '/wiki/Foo', '/search?q=cats&gclid=1', '/questions/1/x?ref=a'];
  for (const site of PP.SITES) {
    for (const host of site.hosts) {
      const h = concrete(host);
      const bad = [];
      for (const tail of tails) {
        bad.push('https://' + h + '.evil.example' + tail);        // the real host as a prefix of another domain
        bad.push('http://' + h + '.evil.example' + tail);
        bad.push('https://evil.example/' + h + tail);             // the real host inside the path
        bad.push('https://' + h + '@evil.example' + tail);        // the real host as credentials
        bad.push('https://evil-' + host.replace(/^\*\./, '') + tail);  // the real domain as the tail of another name
        bad.push('https://' + h + '-evil.example' + tail);
      }
      for (const url of bad) assert.equal(PP.computeRedirect(url, settings), null, url);
    }
  }
});

test('the Google Translate tracking rule needs the host to end where the path starts', () => {
  const settings = PP.defaultSettings();
  assert.equal(PP.computeRedirect('https://translate.google.com.evil.example/?utm_source=1', settings), null);
  assert.equal(PP.computeRedirect('https://translate.google.com.evil.example/?sl=en&tl=de&text=a', settings), null);
});

test('every built-in instance is an address no rule redirects', () => {
  for (const site of PP.SITES) for (const inst of site.instances) assert.equal(PP.loopOwner(inst), null, inst);
});

const refused = (siteKey, address) => {
  assert.throws(() => PP.applyChange(PP.defaultSettings(), { sites: { [siteKey]: { customInstances: [address] } } }), /instance|redirect|address/i, siteKey + ' ' + address);
};

test('a custom instance that another site redirects is refused', () => {
  refused('twitter.com', 'https://x.com');
  refused('x.com', 'https://twitter.com');
  refused('x.com', 'https://www.twitter.com');
  refused('x.com', 'https://mobile.twitter.com');
  refused('twitter.com', 'https://www.x.com');
  refused('youtube.com', 'https://music.youtube.com');
  refused('reddit.com', 'https://old.reddit.com');
  refused('imgur.com', 'https://www.imgur.com');
});

test('the same addresses are dropped when they arrive from storage', () => {
  const stored = PP.defaultSettings();
  stored.siteSettings['twitter.com'].customInstances = ['https://x.com', 'https://nitter.example.org'];
  stored.siteSettings['x.com'].customInstances = ['https://twitter.com'];
  const out = PP.normalize(stored);
  assert.deepEqual(out.siteSettings['twitter.com'].customInstances, ['https://nitter.example.org']);
  assert.deepEqual(out.siteSettings['x.com'].customInstances, []);
});

test('an address no site redirects is accepted as a custom instance', () => {
  const next = PP.applyChange(PP.defaultSettings(), { sites: { 'twitter.com': { customInstances: ['https://nitter.example.org/path'], preferredInstance: 'https://nitter.example.org/path' } } });
  assert.equal(next.siteSettings['twitter.com'].preferredInstance, 'https://nitter.example.org/path');
});

const fs = require('node:fs');
const path = require('node:path');
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cases.json'), 'utf8'));

test('every case in cases.json goes where it says, with the default instance', () => {
  const settings = PP.defaultSettings();
  for (const c of cases) {
    const site = PP.SITES.find((s) => s.key === c.site);
    const want = c.to === null ? null : c.to.replace('{I}', site.instances[0]);
    assert.equal(PP.computeRedirect(c.from, settings), want, c.from);
  }
});

test('every site in the table has at least one case', () => {
  for (const s of PP.SITES) assert.ok(cases.some((c) => c.site === s.key && c.to !== null), s.key);
});

// ---- export and import ----

test('an export imports back to the same settings', () => {
  const s = PP.defaultSettings();
  s.extensionEnabled = false;
  s.stripTracking = false;
  s.siteSettings['youtube.com'].enabled = false;
  s.siteSettings['reddit.com'].customInstances = ['https://red.example.org', 'https://red2.example.org/lib'];
  s.siteSettings['reddit.com'].preferredInstance = 'https://red2.example.org/lib';
  s.siteSettings['medium.com'].preferredInstance = s.siteSettings['medium.com'].preferredInstance === PP.SITES.find((x) => x.key === 'medium.com').instances[1]
    ? PP.SITES.find((x) => x.key === 'medium.com').instances[0] : PP.SITES.find((x) => x.key === 'medium.com').instances[1];
  const file = JSON.parse(JSON.stringify(PP.exportSettings(s, '1.1.0')));
  const back = PP.importSettings(PP.defaultSettings(), file);
  assert.deepEqual(back.settings, s);
  assert.deepEqual(back.report.skipped, []);
});

test('import validates every address and reports what it skipped', () => {
  const file = {
    app: 'privacy-please', format: 1,
    sites: {
      'reddit.com': { customInstances: ['http://insecure.example', 'https://user:pw@host.example', 'https://ok.example.org', 'javascript:alert(1)', 'https://x.com', 5, null], preferredInstance: 'https://not-listed.example' },
      'nope.example': { enabled: false }
    }
  };
  const { settings, report } = PP.importSettings(PP.defaultSettings(), file);
  assert.deepEqual(settings.siteSettings['reddit.com'].customInstances, ['https://ok.example.org']);
  assert.equal(settings.siteSettings['reddit.com'].preferredInstance, PP.SITES.find((x) => x.key === 'reddit.com').instances[0]);
  assert.ok(report.skipped.length >= 6, report.skipped.join(' | '));
  assert.ok(report.skipped.some((l) => /unknown site/.test(l)));
});

test('import ignores prototype tricks and keys it does not know', () => {
  const file = JSON.parse('{"app":"privacy-please","format":1,"__proto__":{"polluted":true},"sites":{"__proto__":{"enabled":false},"constructor":{"enabled":false},"youtube.com":{"enabled":false,"__proto__":{"x":1}}}}');
  const { settings } = PP.importSettings(PP.defaultSettings(), file);
  assert.equal(({}).polluted, undefined);
  assert.equal(settings.siteSettings['youtube.com'].enabled, false);
  assert.equal(Object.keys(settings.siteSettings).length, PP.SITES.length);
});

test('import refuses things that are not a settings file', () => {
  for (const bad of [null, 7, 'text', [], {}, { app: 'something-else' }, { app: 'privacy-please' }, { app: 'privacy-please', format: 2 }]) {
    assert.throws(() => PP.importSettings(PP.defaultSettings(), bad), /settings file|newer version|LibRedirect/, JSON.stringify(bad));
  }
});

test('a LibRedirect export maps its instance lists onto our sites, address by address', () => {
  const lib = {
    theme: 'dark', version: '3.5.1',
    youtube: { enabled: true, frontend: 'invidious' },
    invidious: ['https://yewtu.be', 'https://inv.my-own.example', 'http://abc.onion', 'https://x.com'],
    twitter: { enabled: false, frontend: 'nitter' },
    nitter: ['https://nitter.my-own.example'],
    reddit: { enabled: true, frontend: 'libreddit' },
    redlib: ['https://redlib.my-own.example'],
    search: { enabled: true, frontend: 'searxng' },
    searxng: [], rimgo: ['https://rimgo.my-own.example/path']
  };
  const before = PP.defaultSettings();
  before.siteSettings['youtube.com'].enabled = false;
  const { settings, report } = PP.importSettings(before, lib);
  const s = settings.siteSettings;
  assert.equal(s['youtube.com'].preferredInstance, 'https://yewtu.be', 'the first usable address is chosen');
  assert.deepEqual(s['youtube.com'].customInstances, ['https://inv.my-own.example']);
  assert.equal(s['youtube.com'].enabled, false, 'on and off choices are not imported');
  assert.deepEqual(s['twitter.com'].customInstances, ['https://nitter.my-own.example']);
  assert.deepEqual(s['x.com'].customInstances, ['https://nitter.my-own.example']);
  assert.deepEqual(s['reddit.com'].customInstances, [], 'a service where LibRedirect uses another front end is skipped');
  assert.ok(report.skipped.some((l) => /Reddit: LibRedirect uses libreddit/.test(l)));
  assert.deepEqual(s['imgur.com'].customInstances, ['https://rimgo.my-own.example/path']);
  assert.ok(report.skipped.some((l) => /abc\.onion/.test(l)) && report.skipped.some((l) => /x\.com/.test(l)));
});

test('a LibRedirect file with nothing we handle is refused', () => {
  assert.throws(() => PP.importSettings(PP.defaultSettings(), { piped: ['https://piped.example'], invidious: [] }), /no instances/);
});

// ---- the way back ----

test('the original of a redirected address redirects to that same address again', () => {
  const settings = PP.defaultSettings();
  for (const c of cases) {
    if (c.to === null) continue;
    const site = PP.SITES.find((s) => s.key === c.site);
    const target = c.to.replace('{I}', site.instances[0]);
    const original = PP.originalFor(target, settings);
    assert.ok(original, 'no way back from ' + target);
    assert.equal(PP.computeRedirect(original, settings), target, original + ' (from ' + target + ')');
  }
});

test('the way back works for custom instances and instances with a path', () => {
  const settings = PP.defaultSettings();
  settings.siteSettings['reddit.com'].customInstances = ['https://red.example.org/lib'];
  assert.equal(PP.originalFor('https://red.example.org/lib/r/privacy?x=1', settings), 'https://www.reddit.com/r/privacy?x=1');
  assert.equal(PP.originalFor('https://red.example.org/other/r/privacy', settings), null);
});

test('there is no way back from an address that is not an instance, or that is not safe', () => {
  const settings = PP.defaultSettings();
  for (const url of ['https://example.org/', 'https://www.youtube.com/watch?v=1', 'http://yewtu.be/watch?v=1', 'https://user:pw@yewtu.be/watch?v=1', 'not a url', '', 'javascript:alert(1)']) {
    assert.equal(PP.originalFor(url, settings), null, url);
  }
});

test('the way back always ends on a host the extension acts on', () => {
  const settings = PP.defaultSettings();
  for (const site of PP.SITES) {
    for (const rest of ['/', '//evil.example/x', '/%2F%2Fevil.example/', '/a/b?c=d&lang=../../x', '/@evil.example/p', '/en/de/%0d%0a']) {
      const original = PP.originalFor(site.instances[0] + rest, settings);
      if (original === null) continue;
      const host = new URL(original).hostname;
      assert.ok(PP.SITES.some((s) => s.hosts.some((h) => h.startsWith('*.') ? host === h.slice(2) || host.endsWith(h.slice(1)) : host === h)), original);
    }
  }
});

// ---- custom instances for every service ----

test('every service accepts a custom instance and sends its links there', () => {
  const custom = (key) => 'https://my.' + key.replace(/\./g, '-') + '.example.org';
  const change = {};
  for (const s of PP.SITES) change[s.key] = { customInstances: [custom(s.key)], preferredInstance: custom(s.key) };
  const settings = PP.applyChange(PP.defaultSettings(), { sites: change });
  for (const c of cases) {
    if (c.to === null) continue;
    const want = c.to.replace('{I}', custom(c.site));
    assert.equal(PP.computeRedirect(c.from, settings), want, c.from);
  }
  // the browser rules for Chrome point at the same place
  const rules = PP.buildDnrRules(settings).filter((r) => r.action.type === 'redirect' && r.action.redirect.regexSubstitution);
  for (const s of PP.SITES) assert.ok(rules.some((r) => r.action.redirect.regexSubstitution.startsWith(custom(s.key))), s.key);
});

test('a custom instance can carry a path, and a trailing slash is dropped', () => {
  const next = PP.applyChange(PP.defaultSettings(), { sites: { 'reddit.com': { customInstances: ['https://example.org/redlib/'], preferredInstance: 'https://example.org/redlib' } } });
  assert.equal(PP.computeRedirect('https://www.reddit.com/r/privacy', next), 'https://example.org/redlib/r/privacy');
});
