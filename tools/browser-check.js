#!/usr/bin/env node
'use strict';
/*
 * Reads every built-in instance the way a person meets it, in a real browser, and writes tools/results/browser-<date>.json, which the
 * release gate (tools/release-gate.js, run by ./build.sh --release) reads. The plain probe (tools/check-instances.js) cannot tell a bot
 * check that a browser passes by itself from one that needs a person, and it cannot see a captcha behind a page that answers 200.
 *
 *   node tools/browser-check.js [--out file.json] [--only site.key,site.key] [--extra file.json] [--wait seconds] [--chrome path]
 *
 * --out     where to write the reading (default tools/results/browser-<today>.json)
 * --only    read only the instances of these sites; needs --out, because the result is not the full reading the release gate uses
 * --extra   a JSON object { "<site key>": ["https://instance", ...] } of further addresses to read for those sites
 * --wait    the most seconds to wait for a page to show its text (default 25)
 * --chrome  the Chrome or Chromium to start (default: CHROME_BIN, then google-chrome, chromium and the like on PATH)
 *
 * The site list, the instance lists and the sample page of each site come from src/js/core.js, so a new site or instance is read without
 * touching this file; only what a real page of a new site says (EXPECT below) has to be added.
 *
 * How it reads: it starts its own headless Chrome with a new temporary profile, and every address is opened in a context of its own
 * (no cookies, no cache, nothing from an earlier address), one tab at a time with a pause between addresses, so no host is asked for more
 * than one page at once. The user agent is an ordinary Chrome one (the word Headless taken out) with nothing personal in it. A page is
 * read once a second until it shows the text of the real page or the wait is over:
 *   loads                      the sample page showed
 *   passes after a bot check   the sample page showed after an automatic check of a few seconds
 *   needs a person             a check that the browser could not pass (an image or button to answer) came first and stayed
 *   broken                     the page loaded but not the sample page (an error or the home page), or the address did not answer
 * It needs network, so it is run outside the sandbox the browser tests use. The browser and its profile are removed when it ends.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const PP = require('../src/js/core.js');
const { judge } = require('./release-gate.js');

const RESULTS_DIR = path.join(__dirname, 'results');
const GAP_MS = 1000;
const WAIT_SECONDS = 25;
// A page that is not the expected one but has this much text, a few seconds in and with no bot check seen, is not waited for any longer.
const EARLY_SECONDS = 8;
const EARLY_TEXT = 300;

// What the real sample page says, for each site (a regular expression, matched case-insensitively against the text of the page), and for a
// site whose table entry has no sample page (`sample: null`) the page to ask for. An instance that answers with its home page or an error
// page does not contain it. One entry for every site in src/js/core.js: tests/unit/browser-check.test.js refuses a site without one.
const EXPECT = {
  'youtube.com': { expect: 'Rick Astley' },
  'music.youtube.com': { expect: 'Explore|Trending|Charts' },
  'twitter.com': { expect: 'Followers' },
  'x.com': { expect: 'Followers' },
  'reddit.com': { expect: 'controversial' },
  'translate.google.com': { expect: 'Hallo' },
  'google.com': { expect: 'Wikipedia' },
  'medium.com': { path: '/@ftrain/big-data-small-effort-b62607a43a8c', expect: 'Big Data' },
  'imgur.com': { expect: '\\bpts\\b' },
  'stackoverflow.com': { expect: 'sorted array' },
  'wikipedia.org': { expect: 'From Wikipedia, the free encyclopedia' },
  'tumblr.com': { expect: 'staff' },
  'twitch.tv': { expect: 'Followers' },
  'genius.com': { expect: 'Naughty Boy' },
  'goodreads.com': { expect: 'Fitzgerald' },
  'ultimate-guitar.com': { expect: 'Wonderwall' },
  'soundcloud.com': { expect: 'followers' },
  'pixiv.net': { expect: 'Following|Followers|フォロー' },
  'tenor.com': { expect: 'Hmm Suspect' }
};

// The wording of the bot checks seen on front ends (Anubis, Cloudflare, Gandalf, the captcha pages of Invidious and Redlib, and the like).
const CHECK = /Making sure you.?re not a bot|Verifying your browser|Checking if wolf|Just a moment|Checking your browser|Oh noes|Prove You.?re Human|Anubis|Gandalf|Performing security verification|complete this check|not a bot|I'?m a scraper|Automated verification|Prouve ton humanit|security check|captcha/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The addresses to read: for each site of the table, each of its instances once (Twitter and X share one list, and an instance is read
 * under the first site that has it), plus the instances of `extra` ({ siteKey: [instance, ...] }). Returns [{ site, instance, url, expect }].
 */
function buildJobs(sites, extra, only) {
  const jobs = [];
  const seen = new Set();
  for (const site of sites) {
    if (only && !only.includes(site.key)) continue;
    const want = EXPECT[site.key];
    if (!want) throw new Error('browser-check: no expected text for ' + site.key + ' (add it to EXPECT)');
    const page = site.sample || want.path || '';
    for (const instance of site.instances.concat((extra && extra[site.key]) || [])) {
      if (seen.has(instance)) continue;
      seen.add(instance);
      jobs.push({ site: site.key, instance, url: instance + page, expect: want.expect });
    }
  }
  return jobs;
}

/** What a person meets, from what was seen: ok (the expected text showed), seenCheck (a bot check showed first). */
function readingOf(ok, seenCheck) {
  if (ok) return seenCheck ? 'passes after a bot check' : 'loads';
  return seenCheck ? 'needs a person' : 'broken';
}

/** One DevTools connection: call(method, params) resolves with the result, or rejects on an error answer or after `timeoutMs`. */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('DevTools connection failed')); });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    const p = d.id && pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    clearTimeout(p.timer);
    if (d.error) p.reject(new Error(d.error.message)); else p.resolve(d.result || {});
  };
  ws.onclose = () => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('DevTools connection closed')); } pending.clear(); };
  return {
    call: (method, params = {}, timeoutMs = 10000, sessionId) => new Promise((resolve, reject) => {
      const i = ++id;
      const timer = setTimeout(() => { pending.delete(i); reject(new Error(method + ' timed out')); }, timeoutMs);
      pending.set(i, { resolve, reject, timer });
      ws.send(JSON.stringify(Object.assign({ id: i, method, params }, sessionId ? { sessionId } : {})));
    }),
    close: () => ws.close()
  };
}

/** The Chrome or Chromium to start, or null. */
function findChrome(explicit, env, pathVar) {
  if (explicit) return explicit;
  if (env.CHROME_BIN) return env.CHROME_BIN;
  for (const dir of String(pathVar || '').split(path.delimiter)) {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
      const p = path.join(dir, name);
      try { fs.accessSync(p, fs.constants.X_OK); return p; } catch (e) { /* not here */ }
    }
  }
  return null;
}

/** Starts a headless browser with a new temporary profile. Returns { port, cdp, version, userAgent, stop() }; stop() closes the browser and removes the profile. */
async function launch(chrome) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-browser-check-'));
  const child = spawn(chrome, [
    '--headless=new', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--remote-allow-origins=*',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-default-apps',
    '--disable-background-networking', '--disable-component-update', '--disable-breakpad', '--no-pings', '--password-store=basic',
    '--use-mock-keychain', '--disable-features=Translate,MediaRouter,OptimizationHints', 'about:blank'
  ], { stdio: 'ignore' });
  let exited = false;
  child.on('exit', () => { exited = true; });
  child.on('error', () => { exited = true; });
  // The browser is given time to leave by itself (it removes its own socket from the temporary folder then); only a browser that does not is stopped.
  let cdp = null;
  const stop = async () => {
    if (cdp) { await cdp.call('Browser.close').catch(() => {}); cdp.close(); cdp = null; }
    for (let i = 0; i < 50 && !exited; i++) await sleep(100);
    if (!exited) {
      child.kill('SIGTERM');
      for (let i = 0; i < 50 && !exited; i++) await sleep(100);
      if (!exited) child.kill('SIGKILL');
    }
    // The profile is a folder this run made in the temporary folder: nothing else is removed.
    if (path.basename(profile).startsWith('pp-browser-check-') && path.dirname(profile) === os.tmpdir()) fs.rmSync(profile, { recursive: true, force: true });
  };
  try {
    const file = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(file); i++) {
      if (exited) throw new Error('the browser ' + chrome + ' did not start');
      await sleep(100);
    }
    if (!fs.existsSync(file)) throw new Error('the browser ' + chrome + ' did not open its DevTools port');
    const [port, browserPath] = fs.readFileSync(file, 'utf8').trim().split('\n');
    const wsUrl = 'ws://127.0.0.1:' + port + browserPath;
    cdp = await connect(wsUrl);
    const v = await cdp.call('Browser.getVersion');
    return { port, cdp, version: v.product, userAgent: v.userAgent.replace('HeadlessChrome', 'Chrome'), stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

/**
 * Opens one address in a context of its own and reads it once a second. Returns { reading, seconds, finalUrl, title, text }.
 * `expect` is a regular expression source.
 */
async function readPage(browser, job, waitSeconds) {
  const want = new RegExp(job.expect, 'i');
  const { browserContextId } = await browser.cdp.call('Target.createBrowserContext');
  let page;
  try {
    const { targetId } = await browser.cdp.call('Target.createTarget', { url: 'about:blank', browserContextId });
    page = await connect('ws://127.0.0.1:' + browser.port + '/devtools/page/' + targetId);
    await page.call('Page.enable');
    await page.call('Emulation.setUserAgentOverride', { userAgent: browser.userAgent, acceptLanguage: 'en-US,en;q=0.9' });
    const nav = await page.call('Page.navigate', { url: job.url }, 30000);
    if (nav.errorText) return { reading: 'broken', seconds: 0, finalUrl: job.url, title: '', text: nav.errorText };
    let seen = { u: job.url, t: '', x: '' };
    let ok = false;
    let seenCheck = false;
    let secs = 0;
    for (; secs < waitSeconds; secs++) {
      await sleep(1000);
      try {
        const r = await page.call('Runtime.evaluate', { expression: 'JSON.stringify({u: location.href, t: document.title, x: (document.body && document.body.innerText || "").slice(0, 40000)})', returnByValue: true });
        seen = JSON.parse(r.result.value);
      } catch (e) { continue; }
      if (want.test(seen.x)) { ok = true; break; }
      if (CHECK.test(seen.t + ' ' + seen.x.slice(0, 400))) seenCheck = true;
      else if (!seenCheck && secs >= EARLY_SECONDS && seen.x.length > EARLY_TEXT) break;
    }
    return { reading: readingOf(ok, seenCheck), seconds: ok ? secs + 1 : Math.min(secs + 1, waitSeconds), finalUrl: seen.u, title: seen.t, text: seen.x };
  } finally {
    if (page) page.close();
    await browser.cdp.call('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

/** Reads every job, one at a time. Returns the result rows ({ site, instance, reading, seconds, note? }). */
async function readAll(browser, jobs, waitSeconds, log) {
  const results = [];
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    if (i) await sleep(GAP_MS);
    let r;
    try { r = await readPage(browser, job, waitSeconds); } catch (e) { r = { reading: 'broken', seconds: 0, title: '', text: 'the browser could not read it: ' + e.message }; }
    const row = { site: job.site, instance: job.instance, reading: r.reading, seconds: r.seconds };
    // What the page said, for a reading that is not a pass, so that a person can see why.
    if (r.reading !== 'loads' && r.reading !== 'passes after a bot check') row.note = ((r.title ? r.title + ': ' : '') + r.text).replace(/\s+/g, ' ').trim().slice(0, 140);
    results.push(row);
    if (log) log(row.reading.padEnd(25) + ' ' + job.site.padEnd(21) + ' ' + job.instance.replace('https://', '') + (row.note ? '  | ' + row.note.slice(0, 60) : ''));
  }
  return results;
}

const WHAT = 'What a person meets, read in a browser by tools/browser-check.js: each instance opened on a page of the kind the extension sends people to (a headless Chrome with a new profile, an ordinary user agent, a context of its own for every address, up to {WAIT} seconds, waiting for the text of the real page). The plain check in instances-<date>.json reads a bot check page (Anubis, Cloudflare, and the like) as a bot check even where a browser passes it, and the other way round.';
const READINGS = {
  loads: 'the sample page showed',
  'passes after a bot check': 'the sample page showed after an automatic check of a few seconds',
  'needs a person': 'a check that the browser could not pass (an image or button to answer) came first',
  broken: 'the page loaded but the sample page did not show (an error or the home page), or the address did not answer'
};

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const today = new Date().toISOString().slice(0, 10);
  const out = path.resolve(opt('--out', path.join(RESULTS_DIR, 'browser-' + today + '.json')));
  const only = opt('--only') ? opt('--only').split(',') : null;
  const extra = opt('--extra') ? JSON.parse(fs.readFileSync(opt('--extra'), 'utf8')) : null;
  const wait = Number(opt('--wait', WAIT_SECONDS));
  if (only && !opt('--out')) { console.error('browser-check: --only reads part of the list, so it needs --out (the default file is the full reading the release gate uses)'); process.exit(2); }
  const chrome = findChrome(opt('--chrome'), process.env, process.env.PATH);
  if (!chrome) { console.error('browser-check: no Chrome or Chromium found (use --chrome <path> or CHROME_BIN)'); process.exit(2); }
  if (!(wait > 0)) { console.error('browser-check: --wait must be a number of seconds'); process.exit(2); }

  const jobs = buildJobs(PP.SITES, extra, only);
  console.log('browser-check: ' + jobs.length + ' addresses, one at a time, ' + GAP_MS / 1000 + ' s apart, up to ' + wait + ' s each');
  const browser = await launch(chrome);
  let results;
  try {
    results = await readAll(browser, jobs, wait, console.log);
  } finally {
    await browser.stop();
  }
  const reading = { generated: today, what: WHAT.replace('{WAIT}', String(wait)), browser: browser.version, userAgent: browser.userAgent, readings: READINGS, results };
  if (only) reading.partial = 'read only for ' + only.join(', ');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const part = out + '.part';
  fs.writeFileSync(part, JSON.stringify(reading, null, 2) + '\n');
  fs.renameSync(part, out);
  const counts = {};
  for (const r of results) counts[r.reading] = (counts[r.reading] || 0) + 1;
  console.log('browser-check: wrote ' + out + ' ' + JSON.stringify(counts));
  const verdict = judge(reading, PP.defaultSettings(), Date.now(), 14);
  console.log(verdict.problems.length ? 'the release gate would refuse this reading:\n  ' + verdict.problems.join('\n  ') : 'the release gate would pass this reading (' + verdict.checked + ' defaults checked)');
}

if (require.main === module) main().catch((e) => { console.error('browser-check: ' + e.message); process.exit(1); });
module.exports = { EXPECT, CHECK, buildJobs, readingOf, findChrome, launch, readPage, readAll };
