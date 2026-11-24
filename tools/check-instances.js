#!/usr/bin/env node
'use strict';
/*
 * Probes the instances in src/js/core.js (and optionally more addresses) the way a person would meet them, and records
 * whether each one serves content. Run it by hand before a release; the extension never does this and never fetches a list.
 *
 *   node tools/check-instances.js [--extra file.json] [--out file.json] [--timeout ms]
 *
 * --extra   a JSON object { "<site key>": ["https://instance", ...] } of further addresses to probe for those sites
 * --out     where to write the result (default tools/results/instances-<date>.json)
 *
 * Per instance it makes two plain GET requests, one second apart from any other request: the home page and one sample page
 * of the kind the extension sends people to. No cookies, no login, a common browser user agent with nothing personal in it.
 * Each answer is read and classed:
 *   content    a normal page came back
 *   challenge  a bot check (Anubis, Cloudflare, Gandalf, a captcha) came back; a person with a browser usually passes it
 *   moved      the address redirects to another host
 *   error      no answer, a certificate or HTTP error, or an empty page
 */
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../src/js/core.js');

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const GAP_MS = 1000;
const MAX_BYTES = 262144;
const MAX_REDIRECTS = 3;

// One page of the kind each front end serves. null: the home page is the only page worth asking for.
const SAMPLE = {
  'youtube.com': '/watch?v=dQw4w9WgXcQ',
  'music.youtube.com': '/explore',
  'twitter.com': '/jack',
  'x.com': '/jack',
  'reddit.com': '/r/privacy',
  'translate.google.com': '/en/de/hello',
  'google.com': '/search?q=privacy',
  'medium.com': null,
  'imgur.com': '/user/imgur',
  'quora.com': '/topic/Privacy',
  'stackoverflow.com': '/questions/11227809/why-is-processing-a-sorted-array-faster-than-processing-an-unsorted-array',
  'wikipedia.org': '/wiki/Privacy?lang=en',
  'tumblr.com': '/staff',
  'twitch.tv': '/twitch'
};

// What a bot check looks like. Words in the body only count for a short page: a front end's normal page may mention anything.
const CHALLENGE_BODY = [/Making sure you.?re not a bot/i, /\/\.within\.website\//i, /<title>\s*Just a moment/i, /cdn-cgi\/challenge-platform/i,
  /<title>[^<]*Checking your browser/i, /Attention Required! \| Cloudflare/i, /Verifying you are human/i, /<title>[^<]*DDoS-Guard/i];
const CHALLENGE_URL = [/\.gandalf\//, /\/cdn-cgi\/(?:challenge|l\/chk)/];
const SHORT_PAGE = 30000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function get(url, timeoutMs, redirects = 0) {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(Object.assign({ ms: Date.now() - started }, r)); } };
    const req = https.get(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.5' }, timeout: timeoutMs }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < MAX_REDIRECTS) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).href; } catch (e) { return done({ error: 'bad redirect' }); }
        if (!next.startsWith('https://')) return done({ error: 'redirect to a non-https address' });
        return sleep(GAP_MS).then(() => get(next, timeoutMs, redirects + 1)).then((r) => done(Object.assign(r, { hops: (r.hops || 0) + 1 })));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= MAX_BYTES) chunks.push(c); });
      res.on('end', () => done({ status: res.statusCode, finalUrl: url, bytes: size, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', (e) => done({ error: e.code || e.message }));
    });
    req.on('timeout', () => { req.destroy(); done({ error: 'timeout' }); });
    req.on('error', (e) => done({ error: e.code || e.message }));
  });
}

function classify(res, expectedHost) {
  if (res.error) return { class: 'error', reason: res.error };
  const urlMark = CHALLENGE_URL.find((re) => re.test(res.finalUrl));
  if (urlMark) return { class: 'challenge', reason: 'sent to a check page: ' + new URL(res.finalUrl).pathname.slice(0, 40) };
  const title = (/<title[^>]*>([^<]*)/i.exec(res.body) || [])[1] || '';
  const bodyMark = CHALLENGE_BODY.find((re) => re.test(res.body));
  if (bodyMark && (res.bytes < SHORT_PAGE || bodyMark.test('<title>' + title))) {
    return { class: 'challenge', reason: 'HTTP ' + res.status + ', bot check page' + (title ? ': ' + title.trim().slice(0, 50) : '') };
  }
  const host = new URL(res.finalUrl).hostname;
  if (res.status < 200 || res.status >= 300) return { class: 'error', reason: 'HTTP ' + res.status };
  if (res.bytes < 300) return { class: 'error', reason: 'only ' + res.bytes + ' bytes' };
  if (host !== expectedHost) return { class: 'moved', reason: 'now at ' + host };
  return { class: 'content', reason: 'HTTP ' + res.status + ', ' + res.bytes + ' bytes' + (title ? ', ' + title.trim().slice(0, 40) : '') };
}

async function probe(site, base, timeoutMs, state) {
  const host = new URL(base).hostname;
  const paceThenGet = async (url) => {
    const wait = state.last + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    const r = await get(url, timeoutMs);
    state.last = Date.now();
    return r;
  };
  const rootRes = await paceThenGet(base + '/');
  const root = Object.assign({ url: base + '/', status: rootRes.status || null, ms: rootRes.ms }, classify(rootRes, host));
  let sample = null;
  const samplePath = SAMPLE[site];
  if (samplePath && root.class !== 'error') {
    const res = await paceThenGet(base + samplePath);
    sample = Object.assign({ url: base + samplePath, status: res.status || null, ms: res.ms }, classify(res, host));
  }
  let verdict = root.class;
  if (root.class === 'content' && sample) verdict = sample.class === 'content' ? 'content' : sample.class === 'challenge' ? 'challenge' : 'home page only';
  return { site, instance: base, verdict, root, sample };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const timeoutMs = Number(opt('--timeout', 10000));
  const extra = opt('--extra') ? JSON.parse(fs.readFileSync(opt('--extra'), 'utf8')) : {};
  const day = new Date().toISOString().slice(0, 10);
  const out = opt('--out', path.join(__dirname, 'results', 'instances-' + day + '.json'));

  const work = [];
  const seen = new Set();
  for (const site of PP.SITES) {
    const builtin = new Set(site.instances);
    for (const url of site.instances.concat(extra[site.key] || [])) {
      const base = PP.normalizeInstance(url);
      if (!base || seen.has(base)) continue;
      seen.add(base);
      work.push({ site: site.key, base, source: builtin.has(base) ? 'built-in' : 'extra' });
    }
  }
  const state = { last: 0 };
  const results = [];
  for (const w of work) {
    const r = await probe(w.site, w.base, timeoutMs, state);
    r.source = w.source;
    results.push(r);
    console.log([r.site.padEnd(22), r.verdict.padEnd(14), r.instance, r.source === 'extra' ? '(extra)' : '', r.root.class !== 'content' ? r.root.reason : (r.sample && r.sample.class !== 'content' ? 'sample: ' + r.sample.reason : '')].join('  '));
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), userAgent: USER_AGENT, requestGapMs: GAP_MS, timeoutMs, results }, null, 2) + '\n');
  const count = (v) => results.filter((r) => r.verdict === v).length;
  console.log('\n' + results.length + ' instances: ' + count('content') + ' content, ' + count('challenge') + ' bot check, ' + count('home page only') + ' home page only, ' +
    count('moved') + ' moved, ' + count('error') + ' error. Written to ' + out);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { classify, SAMPLE };
