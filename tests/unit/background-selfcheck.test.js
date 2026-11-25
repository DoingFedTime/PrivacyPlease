'use strict';
// The background adds what only the browser knows to the self-check: access, held rules, and what happened to the tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./lib/background.js');

const YT = 'https://www.youtube.com/watch?v=abc123';
const ask = async (bg, data) => (await bg.send({ action: 'selfCheck', data })).result;

test('chrome: access, held rules and the engine', async () => {
  const probe = await load({ platform: 'chrome' });
  const granted = probe.PP.patternsFor(probe.PP.SITES.find((s) => s.key === 'youtube.com'));
  const bg = await load({ platform: 'chrome', granted });
  const r = await ask(bg, { tabId: null, url: YT });
  assert.equal(r.verdict, 'redirected');
  assert.equal(r.permission, true);
  assert.equal(r.engine, 'chrome');
  assert.deepEqual(plain(r.rules), { expected: bg.rules().length, held: bg.rules().length });
  assert.ok(r.rules.expected > 0);
  assert.equal(r.tab, null);
  const withheld = await load({ platform: 'chrome', granted: [] });
  const w = await ask(withheld, { tabId: null, url: YT });
  assert.equal(w.permission, false);
  assert.equal(w.verdict, 'blocked');
  assert.deepEqual(plain(w.blockers), ['no access']);
  const other = await ask(withheld, { tabId: null, url: 'https://example.org/' });
  assert.equal(other.permission, null, 'an address of no listed site is not asked about');
});

test('firefox: no stored rules, and a tab the user took back to the original is reported as left alone', async () => {
  const bg = await load({ platform: 'firefox' });
  const yewtu = bg.PP.SITES.find((s) => s.key === 'youtube.com').instances[0];
  // the tab was sent from YouTube by the request handler
  await bg.listener('webRequest.onBeforeRequest').fn({ url: YT, tabId: 4 });
  const before = await ask(bg, { tabId: 4, url: yewtu + '/watch?v=abc123' });
  assert.equal(before.engine, 'firefox');
  assert.equal(before.rules, undefined);
  assert.equal(before.tab.skipped, false);
  assert.equal(before.tab.cameFrom, 'www.youtube.com');
  const back = await bg.send({ action: 'openOriginal', data: { tabId: 4, url: yewtu + '/watch?v=abc123' } });
  assert.ok(back.ok, JSON.stringify(back));
  const after = await ask(bg, { tabId: 4, url: YT });
  assert.equal(after.tab.skipped, true);
});

test('chrome: a tab that was sent back to the original shows as left alone', async () => {
  const bg = await load({ platform: 'chrome' });
  const yewtu = bg.PP.SITES.find((s) => s.key === 'youtube.com').instances[0];
  assert.equal((await ask(bg, { tabId: 9, url: yewtu + '/watch?v=abc123' })).tab.skipped, false);
  assert.ok((await bg.send({ action: 'openOriginal', data: { tabId: 9, url: yewtu + '/watch?v=abc123' } })).ok);
  assert.equal((await ask(bg, { tabId: 9, url: YT })).tab.skipped, true);
  assert.equal((await ask(bg, { tabId: 10, url: YT })).tab.skipped, false, 'another tab is not');
});

test('input that is not an address or a tab is refused or ignored', async () => {
  const bg = await load({ platform: 'chrome' });
  for (const bad of [7, null, undefined, {}, 'x'.repeat(5000)]) {
    const r = await bg.send({ action: 'selfCheck', data: { tabId: 1, url: bad } });
    assert.equal(r.ok, false, String(bad).slice(0, 20));
  }
  assert.equal((await bg.send({ action: 'selfCheck' })).ok, false);
  for (const tabId of [-1, 1.5, '3', null, NaN]) assert.equal((await ask(bg, { tabId, url: YT })).tab, null, String(tabId));
  assert.equal((await ask(bg, { tabId: 1, url: 'javascript:alert(1)' })).verdict, 'not handled');
});
