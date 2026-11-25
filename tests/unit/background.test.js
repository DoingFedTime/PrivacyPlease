'use strict';
// The background is the only place that writes settings. Messages from the popup and the Options page arrive while an
// earlier one is still being stored, so each change has to be applied to the result of the one before it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./lib/background.js');

const off = (key) => ({ action: 'saveSettings', data: { sites: { [key]: { enabled: false } } } });
const enabledOf = (view, key) => view.sites[key].enabled;
const stored = (bg) => plain(bg.data.local.siteSettings);

for (const platform of ['chrome', 'firefox']) {
  test(platform + ': two messages sent at once both take effect', async () => {
    const bg = await load({ platform });
    const [a, b] = await Promise.all([bg.send(off('youtube.com')), bg.send(off('reddit.com'))]);
    assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
    const now = (await bg.send({ action: 'getSettings' })).result;
    assert.equal(enabledOf(now, 'youtube.com'), false);
    assert.equal(enabledOf(now, 'reddit.com'), false);
    assert.equal(stored(bg)['youtube.com'].enabled, false, 'the first change reached storage');
    assert.equal(stored(bg)['reddit.com'].enabled, false, 'the second change reached storage');
  });

  test(platform + ': a burst from two pages loses nothing', async () => {
    const bg = await load({ platform });
    const keys = bg.PP.SITES.map((s) => s.key);
    // the popup toggles the first half, the Options page the second half, all at the same moment
    const answers = await Promise.all(keys.map((k, i) => bg.send(i % 2 ? off(k) : { action: 'saveSettings', data: { sites: { [k]: { enabled: false } }, stripTracking: false } })));
    assert.ok(answers.every((r) => r.ok), JSON.stringify(answers.filter((r) => !r.ok)));
    for (const k of keys) assert.equal(stored(bg)[k].enabled, false, k + ' is off in storage');
    assert.equal(bg.data.local.stripTracking, false);
    const now = (await bg.send({ action: 'getSettings' })).result;
    for (const k of keys) assert.equal(enabledOf(now, k), false, k + ' is off in the answer');
  });

  test(platform + ': messages are applied in the order they arrived', async () => {
    const bg = await load({ platform });
    const answers = await Promise.all([bg.send(off('youtube.com')), bg.send({ action: 'reset' }), bg.send(off('reddit.com'))]);
    assert.ok(answers.every((r) => r.ok));
    const now = (await bg.send({ action: 'getSettings' })).result;
    assert.equal(enabledOf(now, 'youtube.com'), true, 'the reset came after the first change');
    assert.equal(enabledOf(now, 'reddit.com'), false, 'the change after the reset stands');
    assert.equal(stored(bg)['youtube.com'].enabled, true);
    assert.equal(stored(bg)['reddit.com'].enabled, false);
  });

  test(platform + ': a refused change does not hold up or undo the ones around it', async () => {
    const bg = await load({ platform });
    const answers = await Promise.all([
      bg.send(off('youtube.com')),
      bg.send({ action: 'saveSettings', data: { sites: { 'nope.example': { enabled: false } } } }),
      bg.send(off('reddit.com'))
    ]);
    assert.equal(answers[0].ok, true);
    assert.equal(answers[1].ok, false);
    assert.match(answers[1].error, /Unknown site/);
    assert.equal(answers[2].ok, true);
    assert.equal(stored(bg)['youtube.com'].enabled, false);
    assert.equal(stored(bg)['reddit.com'].enabled, false);
  });
}

test('chrome: the browser rules end up exactly as the final settings imply, with no duplicate rule id on the way', async () => {
  const bg = await load({ platform: 'chrome' });
  const keys = bg.PP.SITES.map((s) => s.key);
  const answers = await Promise.all(keys.map((k) => bg.send(off(k))));
  assert.deepEqual(answers.filter((r) => !r.ok), []);
  assert.deepEqual(plain(bg.rules()), plain(bg.PP.buildDnrRules(bg.PP.normalize({ extensionEnabled: true, stripTracking: true, siteSettings: stored(bg) }))));
  assert.equal(bg.rules().length, 0, 'every site is off, so no rule is left');
});

test('importing a file and saving at the same moment keeps both', async () => {
  const bg = await load({ platform: 'chrome' });
  const file = { app: 'privacy-please', format: 1, sites: { 'reddit.com': { customInstances: ['https://red.example.org'] } } };
  const [a, b] = await Promise.all([bg.send({ action: 'importSettings', data: file }), bg.send(off('youtube.com'))]);
  assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
  assert.deepEqual(plain(stored(bg)['reddit.com'].customInstances), ['https://red.example.org']);
  assert.equal(stored(bg)['youtube.com'].enabled, false);
});

test('the first start and a message that arrives during it do not overwrite each other', async () => {
  const bg = await load({ platform: 'chrome', local: { extensionEnabled: true, stripTracking: true, siteSettings: { 'twitch.tv': { enabled: false, preferredInstance: 'https://safetwitch.ducks.party', customInstances: [] } } } });
  const [a] = await Promise.all([bg.send(off('youtube.com'))]);
  assert.ok(a.ok);
  assert.equal(stored(bg)['twitch.tv'].enabled, false, 'what was stored before the start is kept');
  assert.equal(stored(bg)['youtube.com'].enabled, false);
});
