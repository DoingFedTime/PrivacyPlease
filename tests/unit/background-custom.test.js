'use strict';
// The background with custom redirects: what it stores, what it gives the browser, what it asks the browser to give back, and what it
// shows the pages, against a stand-in for the extension API (tests/unit/lib/background.js). The browser suites check the real thing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./lib/background.js');

const add = (source, target) => ({ action: 'saveSettings', data: { rules: { add: [{ source, target: target || 'https://breeze.example.net' }] } } });
const ok = (answer) => { assert.ok(answer.ok, JSON.stringify(answer)); return answer.result; };
const redirectsOf = (bg) => bg.rules().filter((r) => r.action.redirect && r.action.redirect.regexSubstitution && r.action.redirect.regexSubstitution.startsWith('https://breeze.example.net'));
const firefoxRedirect = async (bg, url) => {
  const entry = bg.listener('webRequest.onBeforeRequest');
  return plain(await entry.fn({ url, tabId: 1, type: 'main_frame' }));
};

test('chrome: a rule is stored, becomes browser rules, and shows as needing permission until it is granted', async () => {
  const bg = await load({ platform: 'chrome' });
  const view = ok(await bg.send(add('fandom.com')));
  assert.deepEqual(plain(view.rules), [{ source: 'fandom.com', target: 'https://breeze.example.net', enabled: true, permissionPatterns: ['*://fandom.com/*'], needsPermission: true }]);
  assert.deepEqual(plain(bg.data.local.customRules), [{ source: 'fandom.com', target: 'https://breeze.example.net', enabled: true }]);
  assert.equal(redirectsOf(bg).length, 1, 'the redirect rule is held even before access is granted: the browser applies it only where it has access');
  assert.equal(bg.rules().length, bg.PP.buildDnrRules(bg.PP.defaultSettings()).length + 6, 'one redirect and five tracking rules');
  bg.granted.push('*://fandom.com/*');
  assert.equal(ok(await bg.send({ action: 'getSettings' })).rules[0].needsPermission, false);
});

test('firefox: the handler answers for a rule, and is registered for every address and main frames only', async () => {
  const bg = await load({ platform: 'firefox' });
  const entry = bg.listener('webRequest.onBeforeRequest');
  assert.deepEqual(plain(entry.rest[0]), { urls: ['*://*/*'], types: ['main_frame'] });
  assert.deepEqual(plain(entry.rest[1]), ['blocking']);
  assert.deepEqual(await firefoxRedirect(bg, 'https://fandom.com/wiki/Luke'), {}, 'nothing before the rule exists');
  ok(await bg.send(add('*.fandom.com', 'https://breeze.example.net/fan')));
  assert.deepEqual(await firefoxRedirect(bg, 'https://starwars.fandom.com/wiki/Luke?utm_source=x&a=1'), { redirectUrl: 'https://breeze.example.net/fan/wiki/Luke?a=1' });
  assert.deepEqual(await firefoxRedirect(bg, 'https://breeze.example.net/fan/wiki/Luke'), {}, 'the target is not redirected again');
  assert.deepEqual(await firefoxRedirect(bg, 'https://www.youtube.com/watch?v=1'), { redirectUrl: bg.PP.SITES.find((x) => x.key === 'youtube.com').instances[0] + '/watch?v=1' }, 'the built-in sites are untouched');
});

for (const platform of ['chrome', 'firefox']) {
  test(platform + ': the rule switch and the master switch stop it, and a rule of the same kind comes back with them', async () => {
    const bg = await load({ platform });
    ok(await bg.send(add('fandom.com')));
    const hit = async () => (platform === 'chrome' ? redirectsOf(bg).length > 0 : !!(await firefoxRedirect(bg, 'https://fandom.com/a')).redirectUrl);
    assert.equal(await hit(), true);
    ok(await bg.send({ action: 'saveSettings', data: { rules: { enabled: { 'fandom.com': false } } } }));
    assert.equal(await hit(), false);
    ok(await bg.send({ action: 'saveSettings', data: { rules: { enabled: { 'fandom.com': true } } } }));
    assert.equal(await hit(), true);
    ok(await bg.send({ action: 'saveSettings', data: { extensionEnabled: false } }));
    assert.equal(await hit(), false);
  });

  test(platform + ': removing a rule removes its browser rules and asks the browser to take back exactly its access', async () => {
    const bg = await load({ platform, granted: ['*://fandom.com/*', '*://*.wikia.example/*'] });
    ok(await bg.send(add('fandom.com')));
    ok(await bg.send(add('*.wikia.example', 'https://mirror.example.net')));
    const view = ok(await bg.send({ action: 'saveSettings', data: { rules: { remove: ['fandom.com'] } } }));
    assert.deepEqual(plain(view.rules.map((r) => r.source)), ['*.wikia.example']);
    assert.deepEqual(plain(bg.calls.permissionRemoves), [['*://fandom.com/*']]);
    assert.deepEqual(plain(bg.granted), ['*://*.wikia.example/*'], 'the other rule keeps its access');
    assert.deepEqual(plain(bg.data.local.customRules.map((r) => r.source)), ['*.wikia.example']);
    if (platform === 'chrome') assert.equal(redirectsOf(bg).length, 0, 'nothing of the removed rule is left (the other rule goes to mirror.example.net)');
    else assert.deepEqual(await firefoxRedirect(bg, 'https://fandom.com/a'), {});
  });

  test(platform + ': a browser that will not take access back does not undo the removal', async () => {
    const bg = await load({ platform, removeFails: true });
    ok(await bg.send(add('fandom.com')));
    const view = ok(await bg.send({ action: 'saveSettings', data: { rules: { remove: ['fandom.com'] } } }));
    assert.deepEqual(plain(view.rules), []);
    assert.equal(bg.calls.permissionRemoves.length, 1);
    assert.deepEqual(plain(bg.data.local.customRules), []);
  });

  test(platform + ': Reset to Defaults removes the rules and gives their access back', async () => {
    const bg = await load({ platform, granted: ['*://fandom.com/*'] });
    ok(await bg.send(add('fandom.com')));
    ok(await bg.send(add('other.example')));
    const view = ok(await bg.send({ action: 'reset' }));
    assert.deepEqual(plain(view.rules), []);
    assert.deepEqual(plain(bg.calls.permissionRemoves[0].slice().sort()), ['*://fandom.com/*', '*://other.example/*']);
    assert.deepEqual(plain(bg.granted), []);
  });

  test(platform + ': a refused rule changes nothing and takes no access back', async () => {
    const bg = await load({ platform });
    ok(await bg.send({ action: 'getSettings' })); // the first start has stored its defaults
    const before = JSON.stringify(bg.data.local);
    for (const [source, target] of [['www.youtube.com', 'https://t.example.net'], ['fandom.com', 'http://t.example.net'], ['yewtu.be', 'https://t.example.net'], ['a.example', 'https://a.example/x']]) {
      const answer = await bg.send(add(source, target));
      assert.equal(answer.ok, false, source);
    }
    assert.equal(JSON.stringify(bg.data.local), before);
    assert.equal(bg.calls.permissionRemoves.length, 0);
  });

  test(platform + ': rules saved earlier are active after a restart, and a damaged entry is dropped', async () => {
    const stored = { extensionEnabled: true, stripTracking: true, siteSettings: {}, customRules: [{ source: 'fandom.com', target: 'https://breeze.example.net', enabled: true }, { source: 'www.youtube.com', target: 'https://t.example.net', enabled: true }, 'junk'] };
    const bg = await load({ platform, local: stored });
    const view = ok(await bg.send({ action: 'getSettings' }));
    assert.deepEqual(plain(view.rules.map((r) => r.source)), ['fandom.com']);
    if (platform === 'chrome') assert.equal(redirectsOf(bg).length, 1);
    else assert.deepEqual(await firefoxRedirect(bg, 'https://fandom.com/x'), { redirectUrl: 'https://breeze.example.net/x' });
  });

  test(platform + ': settings from 1.1.1, with no rules at all, start with none', async () => {
    const stored = { extensionEnabled: true, stripTracking: false, siteSettings: { 'twitch.tv': { enabled: false, preferredInstance: 'https://safetwitch.ducks.party', customInstances: [] } } };
    const bg = await load({ platform, local: stored });
    const view = ok(await bg.send({ action: 'getSettings' }));
    assert.deepEqual(plain(view.rules), []);
    assert.equal(view.stripTracking, false);
    assert.equal(view.sites['twitch.tv'].enabled, false);
    ok(await bg.send({ action: 'saveSettings', data: { stripTracking: true } }));
    assert.deepEqual(plain(bg.data.local.customRules), []);
  });

  test(platform + ': an import preview says what it would do and changes nothing; the import then does it', async () => {
    const bg = await load({ platform });
    ok(await bg.send(add('fandom.com', 'https://old.example.net')));
    const stored = JSON.stringify(bg.data.local);
    const file = { app: 'privacy-please', format: 1, customRules: [{ source: 'fandom.com', target: 'https://new.example.net', enabled: true }, { source: 'fresh.example', target: 'https://t.example.net' }] };
    const preview = ok(await bg.send({ action: 'previewImport', data: file }));
    assert.deepEqual(plain(preview.report.rulesAdded), ['fresh.example goes to https://t.example.net']);
    assert.deepEqual(plain(preview.report.rulesChanged), ['fandom.com goes to https://new.example.net (it went to https://old.example.net)']);
    assert.equal(JSON.stringify(bg.data.local), stored, 'nothing was stored');
    assert.deepEqual(plain(ok(await bg.send({ action: 'getSettings' })).rules.map((r) => r.target)), ['https://old.example.net']);
    const done = ok(await bg.send({ action: 'importSettings', data: file }));
    assert.deepEqual(plain(done.rules.map((r) => [r.source, r.target])), [['fandom.com', 'https://new.example.net'], ['fresh.example', 'https://t.example.net']]);
    assert.deepEqual(plain(done.report.rulesAdded), plain(preview.report.rulesAdded), 'the preview and the import say the same');
    assert.equal(bg.calls.permissionRemoves.length, 0, 'an import asks the browser for nothing and takes nothing back');
    assert.ok(done.rules.every((r) => r.needsPermission), 'imported rules wait for the user to grant access');
  });

  test(platform + ': an import preview of a file that is not settings is an error, like the import', async () => {
    const bg = await load({ platform });
    assert.equal((await bg.send({ action: 'previewImport', data: { hello: 1 } })).ok, false);
    assert.equal((await bg.send({ action: 'previewImport', data: null })).ok, false);
  });

  test(platform + ': the check page names the rule and the access the browser gives', async () => {
    const bg = await load({ platform, granted: ['*://*.fandom.com/*'] });
    ok(await bg.send(add('*.fandom.com')));
    const report = ok(await bg.send({ action: 'selfCheck', data: { url: 'https://starwars.fandom.com/wiki/Luke?utm_source=a' } }));
    assert.equal(report.verdict, 'redirected');
    assert.equal(report.permission, true);
    assert.equal(report.site.label, 'Custom redirect *.fandom.com');
    assert.equal(report.target, 'https://breeze.example.net/wiki/Luke');
    bg.granted.length = 0;
    const blocked = ok(await bg.send({ action: 'selfCheck', data: { url: 'https://starwars.fandom.com/wiki/Luke' } }));
    assert.equal(blocked.verdict, 'blocked');
    assert.deepEqual(plain(blocked.blockers), ['no access']);
    assert.equal(ok(await bg.send({ action: 'selfCheck', data: { url: 'https://other.example/' } })).verdict, 'not handled');
    if (platform === 'chrome') assert.equal(report.rules.expected, report.rules.held);
  });

  test(platform + ': the way back from a rule target', async () => {
    const bg = await load({ platform });
    ok(await bg.send(add('fandom.com', 'https://breeze.example.net/fan')));
    const answer = ok(await bg.send({ action: 'originalFor', data: { tabId: 3, url: 'https://breeze.example.net/fan/wiki/Luke' } }));
    assert.equal(answer.url, 'https://fandom.com/wiki/Luke');
  });
}

test('chrome: fifty rules and every built-in site fit the browser rule limit, and the rules are replaced in one step', async () => {
  const bg = await load({ platform: 'chrome' });
  const rules = Array.from({ length: 50 }, (_, i) => ({ source: 's' + i + '.example.org', target: 'https://t' + i + '.example.net' }));
  ok(await bg.send({ action: 'saveSettings', data: { rules: { add: rules } } }));
  assert.ok(bg.rules().length < 1000, String(bg.rules().length));
  const ids = bg.rules().map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  const more = await bg.send(add('one-more.example.org'));
  assert.equal(more.ok, false);
  assert.match(more.error, /At most 50/);
});
