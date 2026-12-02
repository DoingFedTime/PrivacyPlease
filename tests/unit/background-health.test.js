'use strict';
// The background keeps what a check found, moves Auto sites, draws for Random sites, and refuses results it cannot trust.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./lib/background.js');

const probe = (url, state, reason = 'HTTP 200') => ({ url, state, reason, ms: 50 });
const yt = (bg) => bg.PP.SITES.find((s) => s.key === 'youtube.com').instances;
const setMode = (bg, key, mode, extra = {}) => bg.send({ action: 'saveSettings', data: { sites: { [key]: Object.assign({ mode }, extra) } } });
const chromeTarget = (bg) => {
  const rule = bg.rules().find((r) => r.action.redirect && r.action.redirect.regexSubstitution && /youtube/.test(r.condition.regexFilter) && !/redirect/.test(r.condition.regexFilter));
  return rule && rule.action.redirect.regexSubstitution.replace(/\\1$/, '');
};

test('a result for an Auto site that is down moves it, in storage and in the browser rules, and the answer says so', async () => {
  const bg = await load({ platform: 'chrome' });
  const [a, b] = yt(bg);
  assert.ok((await setMode(bg, 'youtube.com', 'auto')).ok);
  assert.equal(chromeTarget(bg), a);
  const r = await bg.send({ action: 'recordHealth', data: [probe(a, 'down', 'HTTP 502'), probe(b, 'content')] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(plain(r.result.switched), [{ key: 'youtube.com', label: 'YouTube', from: a, to: b }]);
  assert.equal(r.result.sites['youtube.com'].preferredInstance, b);
  assert.equal(bg.data.local.siteSettings['youtube.com'].preferredInstance, b, 'stored');
  assert.equal(chromeTarget(bg), b, 'the rules follow');
  assert.equal(bg.data.local.instanceHealth[a].reason, 'HTTP 502');
  assert.equal(r.result.health[a].state, 'down');
});

test('a Fixed site does not move on a result, and a site switched to Auto afterwards moves at once', async () => {
  const bg = await load({ platform: 'firefox' });
  const [a, b] = yt(bg);
  await setMode(bg, 'youtube.com', 'fixed');
  const r = await bg.send({ action: 'recordHealth', data: [probe(a, 'down'), probe(b, 'content')] });
  assert.equal(r.result.sites['youtube.com'].preferredInstance, a);
  assert.equal(r.result.switched.length, 0);
  const saved = await setMode(bg, 'youtube.com', 'auto');
  assert.deepEqual(plain(saved.result.switched), [{ key: 'youtube.com', label: 'YouTube', from: a, to: b }]);
  const hit = await bg.listener('webRequest.onBeforeRequest').fn({ url: 'https://www.youtube.com/watch?v=1', tabId: 3 });
  assert.equal(hit.redirectUrl, b + '/watch?v=1');
});

test('a Random site sends links only to an instance that served content, and keeps the same one across a restart of the background', async () => {
  const bg = await load({ platform: 'firefox' });
  const [a, b, c, d] = yt(bg);
  await setMode(bg, 'youtube.com', 'random');
  const none = await bg.listener('webRequest.onBeforeRequest').fn({ url: 'https://www.youtube.com/watch?v=1', tabId: 3 });
  assert.equal(none.redirectUrl, a + '/watch?v=1', 'nothing checked yet: the chosen instance');
  const r = await bg.send({ action: 'recordHealth', data: [probe(a, 'down'), probe(b, 'challenge'), probe(c, 'content'), probe(d, 'content')] });
  const pick = r.result.sites['youtube.com'].inUse;
  assert.ok([c, d].includes(pick), pick);
  assert.equal(r.result.sites['youtube.com'].preferredInstance, a, 'the chosen instance is not rewritten');
  for (let i = 0; i < 5; i++) {
    const hit = await bg.listener('webRequest.onBeforeRequest').fn({ url: 'https://www.youtube.com/watch?v=1', tabId: 3 });
    assert.equal(hit.redirectUrl, pick + '/watch?v=1');
  }
  // the browser session goes on, the background starts again: same storage, same session storage
  const again = await load({ platform: 'firefox', local: plain(bg.data.local), session: plain(bg.data.session) });
  const view = (await again.send({ action: 'getSettings' })).result;
  assert.equal(view.sites['youtube.com'].inUse, pick, 'the draw is kept for the session');
  // a new browser session: nothing in session storage
  const fresh = await load({ platform: 'firefox', local: plain(bg.data.local) });
  assert.ok([c, d].includes((await fresh.send({ action: 'getSettings' })).result.sites['youtube.com'].inUse));
});

test('a Random site on Chrome has its rules pointed at the draw', async () => {
  const bg = await load({ platform: 'chrome' });
  const [a, b, c] = yt(bg);
  await setMode(bg, 'youtube.com', 'random');
  await bg.send({ action: 'recordHealth', data: [probe(a, 'down'), probe(b, 'down'), probe(c, 'content')] });
  assert.equal(chromeTarget(bg), c);
  await bg.send({ action: 'recordHealth', data: [probe(c, 'down')] });
  assert.equal(chromeTarget(bg), a, 'no instance serves content any more: the chosen instance again');
});

test('results that are not for a built-in instance, or that are malformed, are refused and nothing changes', async () => {
  const bg = await load({ platform: 'chrome' });
  const [a] = yt(bg);
  await bg.send({ action: 'recordHealth', data: [probe(a, 'content')] });
  const before = plain(bg.data.local);
  for (const bad of [[probe('https://evil.example', 'down')], [probe(a, 'excellent')], 'x', null, [null], { url: a }]) {
    const r = await bg.send({ action: 'recordHealth', data: bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(plain(bg.data.local), before);
});

test('what a server said is stored as short plain text', async () => {
  const bg = await load({ platform: 'chrome' });
  const [a] = yt(bg);
  const r = await bg.send({ action: 'recordHealth', data: [probe(a, 'challenge', 'bot check page: ' + 'A'.repeat(400) + '\n\u0007')] });
  assert.ok(r.ok);
  const reason = bg.data.local.instanceHealth[a].reason;
  assert.ok(reason.length <= 90 && !/[\u0000-\u001f]/.test(reason), reason);
});

test('stored results come back after a restart, tampered entries do not, and "forget" removes them', async () => {
  const [a, b] = yt(await load({ platform: 'chrome' }));
  const bg = await load({ platform: 'chrome', local: { instanceHealth: {
    [a]: { state: 'down', reason: 'HTTP 502', ms: 5, at: Date.now() - 1000 },
    'https://evil.example': { state: 'content', reason: 'x', ms: 1, at: Date.now() },
    [b]: { state: 'great', reason: 'x', ms: 1, at: Date.now() }
  } } });
  const view = (await bg.send({ action: 'getSettings' })).result;
  assert.deepEqual(Object.keys(view.health), [a]);
  const gone = (await bg.send({ action: 'clearHealth' })).result;
  assert.deepEqual(plain(gone.health), {});
  assert.equal(bg.data.local.instanceHealth, undefined);
});

test('a check result and a save at the same moment keep both', async () => {
  const bg = await load({ platform: 'chrome' });
  const [a, b] = yt(bg);
  await setMode(bg, 'youtube.com', 'auto');
  const [x, y] = await Promise.all([bg.send({ action: 'recordHealth', data: [probe(a, 'down'), probe(b, 'content')] }), bg.send({ action: 'saveSettings', data: { sites: { 'reddit.com': { enabled: false } } } })]);
  assert.ok(x.ok && y.ok);
  assert.equal(bg.data.local.siteSettings['youtube.com'].preferredInstance, b);
  assert.equal(bg.data.local.siteSettings['reddit.com'].enabled, false);
});
