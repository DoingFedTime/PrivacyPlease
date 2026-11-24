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
