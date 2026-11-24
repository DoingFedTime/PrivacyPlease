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

test('every site in the table has a sample page entry', () => {
  for (const site of PP.SITES) assert.ok(site.key in SAMPLE, site.key);
});
