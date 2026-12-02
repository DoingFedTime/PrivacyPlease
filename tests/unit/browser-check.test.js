'use strict';
// The browser reading (tools/browser-check.js) that the release gate relies on: the jobs come from the site table, the readings are the ones the
// gate and the instance tests know, and a real headless Chrome reads local pages the way the tool says it does. No web address outside this machine is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PP = require('../../src/js/core.js');
const { EXPECT, CHECK, buildJobs, readingOf, findChrome, launch, readPage } = require('../../tools/browser-check.js');
const { PASS } = require('../../tools/release-gate.js');

test('every site in the table has an expected text, and no entry is left over', () => {
  assert.deepEqual(Object.keys(EXPECT).sort(), PP.SITES.map((s) => s.key).sort());
  for (const s of PP.SITES) {
    assert.doesNotThrow(() => new RegExp(EXPECT[s.key].expect, 'i'), s.key);
    assert.ok(s.sample || EXPECT[s.key].path, s.key + ' has no sample page and no path in EXPECT');
  }
});

test('the jobs are every instance of the table once, on the sample page of its site', () => {
  const jobs = buildJobs(PP.SITES);
  const all = new Set(PP.SITES.flatMap((s) => s.instances));
  assert.equal(jobs.length, all.size);
  assert.deepEqual(new Set(jobs.map((j) => j.instance)), all);
  const yt = PP.SITES.find((s) => s.key === 'youtube.com');
  assert.ok(jobs.some((j) => j.url === yt.instances[0] + yt.sample && j.site === 'youtube.com'));
  // Twitter and X share one list: each instance is read once, under the first site.
  assert.ok(jobs.filter((j) => j.site === 'twitter.com').length > 0);
  assert.equal(jobs.filter((j) => j.site === 'x.com').length, 0);
  // A site with no sample page in the table is asked for the page in EXPECT, not the home page.
  const medium = jobs.find((j) => j.site === 'medium.com');
  assert.equal(medium.url, medium.instance + EXPECT['medium.com'].path);
  assert.ok(jobs.every((j) => j.url.startsWith('https://')));
});

test('--only keeps the named sites, and extra addresses are read for their site', () => {
  const jobs = buildJobs(PP.SITES, { 'tenor.com': ['https://tenor.example'] }, ['tenor.com', 'genius.com']);
  assert.deepEqual([...new Set(jobs.map((j) => j.site))].sort(), ['genius.com', 'tenor.com']);
  assert.ok(jobs.some((j) => j.instance === 'https://tenor.example' && j.url.startsWith('https://tenor.example/view/')));
});

test('a site that is not in EXPECT is refused, not read blind', () => {
  assert.throws(() => buildJobs([{ key: 'new.example', sample: '/x', instances: ['https://i.example'] }]), /no expected text for new\.example/);
});

test('the four readings are the ones the gate and the order test know; only two pass', () => {
  assert.equal(readingOf(true, false), 'loads');
  assert.equal(readingOf(true, true), 'passes after a bot check');
  assert.equal(readingOf(false, true), 'needs a person');
  assert.equal(readingOf(false, false), 'broken');
  assert.deepEqual([readingOf(true, false), readingOf(true, true)], PASS);
});

test('the bot check wording that was seen on front ends is recognised, and a plain page is not', () => {
  for (const t of ['Making sure you\'re not a bot!', 'Just a moment...', 'Prove You\'re Human', 'Gandalf is checking your connection', 'Please complete this check to confirm you are not a bot', 'Performing security verification', 'Automated verification failed']) assert.match(t, CHECK, t);
  for (const t of ['Rick Astley - Never Gonna Give You Up', 'rimgo imgur 431290 pts', 'Hmm Suspect GIF']) assert.doesNotMatch(t, CHECK, t);
});

test('the browser is taken from --chrome, then CHROME_BIN, then the path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-find-chrome-'));
  try {
    const bin = path.join(dir, 'chromium');
    fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
    assert.equal(findChrome('/x/chrome', { CHROME_BIN: '/y/chrome' }, dir), '/x/chrome');
    assert.equal(findChrome(undefined, { CHROME_BIN: '/y/chrome' }, dir), '/y/chrome');
    assert.equal(findChrome(undefined, {}, dir), bin);
    assert.equal(findChrome(undefined, {}, path.join(dir, 'none')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const chrome = findChrome(undefined, process.env, process.env.PATH);
test('a real headless Chrome reads local pages: loads, passes a check, needs a person, broken, and keeps no cookie between addresses', { skip: chrome ? false : 'no Chrome or Chromium on this machine', timeout: 120000 }, async () => {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url + ' ' + (req.headers.cookie || ''));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const filler = '<p>' + 'a plain line of text that makes the page long enough. '.repeat(12) + '</p>';
    if (req.url === '/ok') return res.end('<title>Page</title><body>The real page says Hello Reader.' + filler);
    if (req.url === '/setcookie') { res.setHeader('Set-Cookie', 'seen=1; Path=/'); return res.end('<body>cookie set Hello Reader'); }
    if (req.url === '/cookie') return res.end('<body>' + (req.headers.cookie ? 'Hello Reader with a cookie' : 'nothing sent'));
    if (req.url === '/auto') return res.end('<title>Just a moment...</title><body>Checking your browser<script>setTimeout(function(){document.title="Page";document.body.innerText="The real page says Hello Reader."},2000)</script>');
    if (req.url === '/person') return res.end('<title>Prove You\'re Human</title><body>Prove You\'re Human. I\'m a scraper. Click the dog\'s nose.');
    return res.end('<title>Home</title><body>The home page, not the sample page.' + filler);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  // A temporary folder of this test's own: after the run nothing of the browser may be left in it (its profile, its sockets, its temporary files).
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-bc-'));
  const tmpBefore = process.env.TMPDIR;
  process.env.TMPDIR = scratch;
  let browser = null;
  try {
    browser = await launch(chrome);
    const read = (p) => readPage(browser, { url: base + p, expect: 'Hello Reader' }, 6);
    assert.equal((await read('/ok')).reading, 'loads');
    assert.equal((await read('/auto')).reading, 'passes after a bot check');
    assert.equal((await read('/person')).reading, 'needs a person');
    assert.equal((await read('/home')).reading, 'broken');
    assert.equal((await readPage(browser, { url: 'http://127.0.0.1:1/', expect: 'Hello Reader' }, 6)).reading, 'broken');
    // A cookie set by one address is not sent with the next one.
    await read('/setcookie');
    assert.equal((await read('/cookie')).reading, 'broken');
    assert.ok(!hits.some((h) => h.startsWith('/cookie seen=1')), 'a cookie was kept: ' + hits.join(' | '));
    // The user agent is an ordinary Chrome one.
    assert.doesNotMatch(browser.userAgent, /Headless/);
  } finally {
    if (browser) await browser.stop();
    server.closeAllConnections();
    server.close();
    if (tmpBefore === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpBefore;
  }
  const left = fs.readdirSync(scratch);
  fs.rmSync(scratch, { recursive: true, force: true });
  assert.deepEqual(left, [], 'the temporary profile and the browser\'s own temporary files were removed');
});
