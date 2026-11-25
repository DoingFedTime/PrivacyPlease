'use strict';
// A browser that lacks one API (Firefox for Android lacks several) must not stop the extension's other listeners. The
// background is run with parts of the extension API removed, which is what a missing API looks like to it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./lib/background.js');

const YT = 'https://www.youtube.com/watch?v=abc123';
const off = (key) => ({ action: 'saveSettings', data: { sites: { [key]: { enabled: false } } } });

const CASES = {
  firefox: [['tabs.onRemoved'], ['runtime.onInstalled'], ['storage.session'], ['permissions'], ['tabs'], ['webRequest'],
    ['tabs', 'runtime.onInstalled', 'storage.session', 'permissions']],
  chrome: [['tabs.onRemoved'], ['runtime.onInstalled'], ['storage.session'], ['permissions'], ['tabs'], ['declarativeNetRequest.getSessionRules'],
    ['tabs', 'runtime.onInstalled', 'storage.session', 'permissions']]
};

for (const platform of Object.keys(CASES)) {
  for (const missing of CASES[platform]) {
    const name = platform + ' without ' + missing.join(', ');
    test(name + ': the script runs to the end and the popup and Options still get answers', async () => {
      const bg = await load({ platform, missing });
      assert.equal(bg.thrown, null, 'the script threw: ' + (bg.thrown && bg.thrown.message));
      assert.deepEqual(bg.errors, []);
      assert.ok(bg.listener('runtime.onMessage'), 'the message listener is registered');
      const view = await bg.send({ action: 'getSettings' });
      assert.ok(view.ok, JSON.stringify(view));
      assert.equal(view.result.sites['youtube.com'].enabled, true);
      const saved = await bg.send(off('youtube.com'));
      assert.ok(saved.ok, JSON.stringify(saved));
      assert.equal(bg.data.local.siteSettings['youtube.com'].enabled, false);
      if (platform === 'chrome') assert.ok(bg.rules().every((r) => !/youtube\.com/.test(r.condition.regexFilter) || /music/.test(r.condition.regexFilter)), 'the rules follow the change');
    });

    test(name + ': every listener whose event exists is registered', async () => {
      const bg = await load({ platform, missing });
      const events = { 'runtime.onInstalled': 'runtime.onInstalled', 'tabs.onRemoved': 'tabs.onRemoved', 'webRequest.onBeforeRequest': 'webRequest.onBeforeRequest' };
      for (const event of Object.keys(events)) {
        const gone = missing.some((m) => event === m || event.startsWith(m + '.'));
        const applies = event.startsWith('webRequest') ? platform === 'firefox' : true;
        assert.equal(!!bg.listener(event), applies && !gone, event);
      }
    });

    test(name + ': the self-check says what the browser lacks', async () => {
      const bg = await load({ platform, missing });
      const r = (await bg.send({ action: 'selfCheck', data: { tabId: null, url: YT } })).result;
      const lacks = plain(r.unavailable);
      for (const event of ['runtime.onInstalled', 'tabs.onRemoved', 'webRequest.onBeforeRequest']) {
        const gone = missing.some((m) => event === m || event.startsWith(m + '.')) && (platform === 'firefox' || !event.startsWith('webRequest'));
        assert.equal(lacks.includes(event), gone, event + ' in ' + JSON.stringify(lacks));
      }
    });
  }
}

test('firefox without session storage: a redirect still happens, and the way back is remembered in memory', async () => {
  const bg = await load({ platform: 'firefox', missing: ['storage.session'] });
  const yewtu = bg.PP.SITES.find((s) => s.key === 'youtube.com').instances[0];
  const hit = await bg.listener('webRequest.onBeforeRequest').fn({ url: YT, tabId: 5 });
  assert.equal(hit.redirectUrl, yewtu + '/watch?v=abc123');
  const back = await bg.send({ action: 'originalFor', data: { tabId: 5 } });
  assert.equal(back.result.url, YT);
});

test('firefox without the tabs API: a redirect still happens', async () => {
  const bg = await load({ platform: 'firefox', missing: ['tabs'] });
  const hit = await bg.listener('webRequest.onBeforeRequest').fn({ url: YT, tabId: 5 });
  assert.match(hit.redirectUrl, /^https:\/\/.+\/watch\?v=abc123$/);
});

test('without webRequest nothing can be redirected, and the self-check says so', async () => {
  const bg = await load({ platform: 'firefox', missing: ['webRequest'] });
  const r = (await bg.send({ action: 'selfCheck', data: { tabId: null, url: YT } })).result;
  assert.ok(r.unavailable.includes('webRequest.onBeforeRequest'));
});
