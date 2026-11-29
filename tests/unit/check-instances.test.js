'use strict';
// The release-time probe has to call a bot check, an error page and a moved host by what they are, not by the HTTP status.
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, SAMPLE } = require('../../tools/check-instances.js');
const PP = require('../../src/js/core.js');

const page = (body, status = 200, host = 'inv.example') => ({ status, finalUrl: 'https://' + host + '/', bytes: body.length, body });
const filler = 'x'.repeat(600);

test('a normal page is content', () => {
  assert.equal(classify(page('<html><title>Video</title>' + filler + '</html>'), 'inv.example').class, 'content');
});

test('a bot check is a challenge even when the status is 200 or 403 or 503', () => {
  for (const [body, status] of [['<title>Making sure you\'re not a bot!</title>' + filler, 200], ['<title>Just a moment...</title>' + filler, 403],
    ['<script src="/cdn-cgi/challenge-platform/h/b"></script>' + filler, 503], ['<script src="/.within.website/x/cmd/anubis/static/js/main.mjs"></script>' + filler, 200]]) {
    assert.equal(classify(page(body, status), 'inv.example').class, 'challenge', body.slice(0, 40));
  }
});

test('being sent to a check page is a challenge', () => {
  const res = { status: 200, finalUrl: 'https://inv.example/.gandalf/check?gandalf_id=1', bytes: 51823, body: '<html>' + 'y'.repeat(900) };
  assert.equal(classify(res, 'inv.example').class, 'challenge');
});

test('a large normal page that mentions a bot check is still content', () => {
  const body = '<html><title>Video</title>' + 'z'.repeat(60000) + 'Making sure you are not a bot' + '</html>';
  assert.equal(classify(page(body), 'inv.example').class, 'content');
});

test('error statuses, empty pages and network failures are errors', () => {
  assert.equal(classify(page('Bad Gateway' + filler, 502), 'inv.example').class, 'error');
  assert.equal(classify(page('Cloudflare 530' + filler, 530), 'inv.example').class, 'error');
  assert.equal(classify(page('ok', 200), 'inv.example').class, 'error');
  assert.equal(classify({ error: 'CERT_HAS_EXPIRED' }, 'inv.example').class, 'error');
  assert.equal(classify({ error: 'timeout' }, 'inv.example').class, 'error');
});

test('an address that now redirects to another host is moved', () => {
  const r = classify(page('<html>' + filler, 200, 'nitter.example.is'), 'nitter.example.com');
  assert.equal(r.class, 'moved');
  assert.match(r.reason, /nitter\.example\.is/);
});

test('a redirect that was not followed is a redirect, not an error', () => {
  const r = classify({ redirect: 'more than 3 redirects in a row' }, 'inv.example');
  assert.deepEqual(r, { class: 'redirects', reason: 'more than 3 redirects in a row' });
  assert.equal(PP.probeVerdict(r, null), 'redirects');
  assert.equal(PP.probeVerdict({ class: 'content', reason: 'x' }, r), 'redirects');
});

test('every site in the table has a sample page entry', () => {
  for (const site of PP.SITES) assert.ok(site.key in SAMPLE, site.key);
});

// ---- the tool against servers on this machine ----
// The tool asks over https, so the fixture servers use a certificate made for 127.0.0.1 and the tool runs in a child process that trusts it
// (NODE_EXTRA_CA_CERTS is read when node starts). Nothing but 127.0.0.1 is contacted; the tool's one second between requests applies.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync, spawn } = require('node:child_process');

const BIG = '<!doctype html><title>Video</title><p>' + 'A page of the kind a front end serves. '.repeat(20) + '</p>';

test('on local servers: a redirect within a server is followed, one that is not followed is "redirects", an error is still an error', async () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-check-instances-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'), '-days', '2',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const tls = { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) };
  // each server plays one instance: what / and the sample page answer
  const behaviours = {
    movesWithin: (p) => (p === '/' ? [302, { Location: '/home' }, ''] : p === '/home' ? [200, {}, BIG] : [200, {}, BIG]),
    loops: (p) => [302, { Location: p }, ''],
    toHttp: (p) => [302, { Location: 'http://127.0.0.1:9/' }, ''],
    sampleLoops: (p) => (p === '/' ? [200, {}, BIG] : [302, { Location: p }, '']),
    gateway: (p) => [502, {}, 'Bad Gateway'],
    fine: (p) => [200, {}, BIG]
  };
  const servers = {};
  const bases = {};
  for (const [name, fn] of Object.entries(behaviours)) {
    servers[name] = https.createServer(tls, (req, res) => { const [code, headers, body] = fn(req.url.split('?')[0]); res.writeHead(code, headers); res.end(body); });
    await new Promise((resolve) => servers[name].listen(0, '127.0.0.1', resolve));
    bases[name] = 'https://127.0.0.1:' + servers[name].address().port;
  }
  const child = `
    const tool = require(${JSON.stringify(path.resolve(__dirname, '../../tools/check-instances.js'))});
    (async () => {
      const bases = JSON.parse(process.argv[1]);
      const state = { last: 0 };
      const out = {};
      for (const [name, base] of Object.entries(bases)) { const r = await tool.probe('youtube.com', base, 5000, state); out[name] = { verdict: r.verdict, root: r.root.class, reason: r.root.reason, sample: r.sample && r.sample.class, sampleReason: r.sample && r.sample.reason }; }
      console.log(JSON.stringify(out));
    })();`;
  const proc = spawn(process.execPath, ['-e', child, JSON.stringify(bases)], { env: { ...process.env, NODE_EXTRA_CA_CERTS: path.join(dir, 'cert.pem') } });
  let stdout = '', stderr = '';
  proc.stdout.on('data', (d) => { stdout += d; });
  proc.stderr.on('data', (d) => { stderr += d; });
  const code = await new Promise((resolve) => proc.on('close', resolve));
  for (const s of Object.values(servers)) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(code, 0, stderr);
  const got = JSON.parse(stdout);
  assert.equal(got.fine.verdict, 'content');
  assert.equal(got.movesWithin.verdict, 'content', 'a redirect from / to /home on the same server is followed and the page is read: ' + JSON.stringify(got.movesWithin));
  assert.equal(got.loops.verdict, 'redirects', 'redirects in a row without end are not followed for ever: ' + JSON.stringify(got.loops));
  assert.match(got.loops.reason, /more than 3 redirects/);
  assert.equal(got.toHttp.verdict, 'redirects', 'a redirect to a page that is not https is not followed');
  assert.match(got.toHttp.reason, /non-https/);
  assert.equal(got.sampleLoops.verdict, 'redirects', 'a home page that works and a sample page that redirects without end: ' + JSON.stringify(got.sampleLoops));
  assert.equal(got.gateway.verdict, 'error', 'a 502 is still an error');
});
