'use strict';
// The built-in instance lists have to agree with the latest recorded probe (tools/check-instances.js): nothing that failed
// is listed, and the default (first) instance of a site is never worse than a later one. The probe is plain: it reads a bot check
// page (Anubis, Cloudflare) as a bot check, which a browser often passes, and it cannot see a captcha behind a page that answers 200.
// For the sites whose order follows what a browser showed (tools/results/browser-*.json), that reading decides the order instead.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');

const dir = path.join(__dirname, '..', '..', 'tools', 'results');
const latest = fs.readdirSync(dir).filter((f) => /^instances-.*\.json$/.test(f)).sort().pop();
const probe = JSON.parse(fs.readFileSync(path.join(dir, latest), 'utf8'));

// best first
const RANK = { content: 0, 'home page only': 1, challenge: 2, moved: 3, error: 4 };
const BROWSER_RANK = { loads: 0, 'passes after a bot check': 1, 'needs a person': 2, broken: 2 };
// The sites whose lists are ordered by the reading in a browser: the plain probe misreads their instances today.
const BY_BROWSER = ['youtube.com', 'reddit.com', 'google.com', 'imgur.com'];
const browserFile = fs.readdirSync(dir).filter((f) => /^browser-.*\.json$/.test(f)).sort().pop();
const browser = new Map(JSON.parse(fs.readFileSync(path.join(dir, browserFile), 'utf8')).results.map((r) => [r.instance, r.reading]));

const verdicts = new Map();
for (const r of probe.results) {
  verdicts.set(r.instance, r.verdict);
  // An address that moved: the new address is as good as the page it answered with there.
  const moved = /^now at (\S+)$/.exec(r.root.reason || '');
  if (r.root.class === 'moved' && moved) verdicts.set('https://' + moved[1], r.sample ? r.sample.class === 'content' ? 'content' : r.sample.class === 'challenge' ? 'challenge' : 'home page only' : 'home page only');
}

test('the latest probe covers every built-in instance', () => {
  for (const site of PP.SITES) for (const url of site.instances) assert.ok(verdicts.has(url), site.key + ' ' + url + ' is not in ' + latest);
});

test('no built-in instance failed the latest probe', () => {
  for (const site of PP.SITES) for (const url of site.instances) assert.notEqual(verdicts.get(url), 'error', site.key + ' ' + url);
});

test('the browser reading covers every built-in instance and uses only known readings', () => {
  for (const site of PP.SITES) for (const url of site.instances) assert.ok(browser.has(url) && BROWSER_RANK[browser.get(url)] !== undefined, site.key + ' ' + url + ' in ' + browserFile);
});

test('the default instance of each site is the best of its list', () => {
  for (const site of PP.SITES) {
    if (BY_BROWSER.includes(site.key)) {
      // A reading in a browser varies from one run to the next for the instances in the middle of a list (a search instance that has no
      // results at that moment, a rate limit), so only the first, which a new install uses, is held to be no worse than any other.
      const ranks = site.instances.map((u) => BROWSER_RANK[browser.get(u)]);
      for (let i = 1; i < ranks.length; i++) assert.ok(ranks[0] <= ranks[i], site.key + ': ' + site.instances[0] + ' is the default but ' + site.instances[i] + ' read better');
      continue;
    }
    const ranks = site.instances.map((u) => RANK[verdicts.get(u)]);
    for (let i = 1; i < ranks.length; i++) assert.ok(ranks[i - 1] <= ranks[i], site.key + ': ' + site.instances[i - 1] + ' is listed before a better instance ' + site.instances[i]);
  }
});

test('the probe was a plain, slow, anonymous one', () => {
  assert.ok(probe.requestGapMs >= 1000);
  assert.match(probe.userAgent, /^Mozilla\/5\.0 \(X11; Linux x86_64; rv:\d+\.0\) Gecko\/20100101 Firefox\/\d+\.0$/, 'a plain browser identification with nothing added');
});
