'use strict';
// The background with the page that checks a front end: the rules that send a tab to it, what it asks the background and what the
// background keeps, the way out when no front end worked, "try another", and the daily check.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, wait } = require('./lib/background.js');

const HOP = 'chrome-extension://test-id/html/go.html';
const VIDEO = 'https://www.youtube.com/watch?v=abc123';
const yt = (bg) => bg.PP.SITES.find((s) => s.key === 'youtube.com').instances;
const tab = (id, incognito = false) => ({ tab: { id, incognito } });
const fx = (bg, url, tabId = 3) => bg.listener('webRequest.onBeforeRequest').fn({ url, tabId });
const plan = async (bg, url, extra = {}) => (await bg.send({ action: 'failoverPlan', data: Object.assign({ url }, extra) }, tab(7))).result;
const use = (url, state, extra = {}) => Object.assign({ url, state, reason: 'r', ms: 20 }, extra);

test('a new install sends every redirect to the page first; with the check switched off it goes straight to the front end', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const redirects = () => bg.rules().filter((r) => r.action.redirect && r.action.redirect.regexSubstitution);
  assert.ok(redirects().length > 0);
  assert.ok(redirects().every((r) => r.action.redirect.regexSubstitution === HOP + '?o=\\0'), 'every redirect rule');
  const total = bg.rules().length;
  assert.ok((await bg.send({ action: 'saveSettings', data: { checkFirst: false } })).ok);
  assert.ok(redirects().every((r) => !r.action.redirect.regexSubstitution.startsWith(HOP)), 'direct again');
  assert.equal(bg.rules().length, total, 'the same rules otherwise');
  assert.equal(bg.data.local.checkFirst, false);
});

test('Firefox answers with the page and the address after the tracking cleanup; a tracking-only change and a switched-off check go straight', async () => {
  const bg = await load({ platform: 'firefox', hop: true });
  const hit = await fx(bg, VIDEO + '&si=track');
  assert.equal(hit.redirectUrl, HOP + '?o=' + VIDEO);
  const wrapper = await fx(bg, 'https://www.youtube.com/redirect?q=x&utm_source=a');
  assert.deepEqual(plain(wrapper), {}, 'left alone');
  await bg.send({ action: 'saveSettings', data: { checkFirst: false } });
  assert.equal((await fx(bg, VIDEO)).redirectUrl, yt(bg)[0] + '/watch?v=abc123');
});

test('the page asks for a plan and gets the instances in order, with what was left out and why', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a, b, c] = yt(bg);
  const first = await plan(bg, VIDEO + '&si=x');
  assert.deepEqual(plain(first.candidates.map((x) => x.instance)), plain(yt(bg).slice(0, 5)));
  assert.deepEqual(plain(first.candidates.map((x) => x.instance)).slice(0, 3), [a, b, c]);
  assert.equal(first.original, VIDEO);
  await bg.send({ action: 'recordUse', data: { results: [use(a, 'down', { reason: 'did not answer' })] } }, tab(7));
  const next = await plan(bg, VIDEO);
  assert.deepEqual(plain(next.candidates.map((x) => x.instance))[0], b);
  assert.deepEqual(plain(next.candidates.map((x) => x.instance)).slice(-1), [a], 'the one that failed is last, not gone');
  assert.equal(next.candidates[next.candidates.length - 1].late, true);
  assert.equal(next.left[0].instance, a);
  assert.equal(next.left[0].reason, 'did not answer');
  assert.equal(await plan(bg, 'https://example.org/'), null);
  const off = await bg.send({ action: 'failoverPlan', data: { url: 'https://www.youtube.com/' + 'x'.repeat(1048577) } }, tab(7));
  assert.equal(off.ok, false);
});

test('what a visit found is kept as real use; one failure leaves an Auto site where it is, the second in a row moves it, a Fixed pick stays', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a, b] = yt(bg);
  const done = await bg.send({ action: 'recordUse', data: { results: [use(a, 'down'), use(b, 'content')], ok: [b], on: b, note: 'x did not answer' } }, tab(7));
  assert.ok(done.ok, JSON.stringify(done));
  assert.equal(bg.data.local.instanceHealth[a].src, 'use');
  assert.equal(bg.data.local.instanceHealth[a].fails, 1);
  assert.equal(bg.data.local.instanceHealth[b].state, 'content');
  assert.equal(bg.data.local.siteSettings['youtube.com'].preferredInstance, a, 'one failure may be a blip: the setting stays');
  assert.equal((await plan(bg, VIDEO)).candidates[0].instance, b, 'but this link and the next ones try the other first');
  await bg.send({ action: 'recordUse', data: { results: [use(a, 'down')] } }, tab(7));
  assert.equal(bg.data.local.instanceHealth[a].fails, 2);
  assert.equal(bg.data.local.siteSettings['youtube.com'].preferredInstance, b, 'Auto moved to the instance that answered once the same one failed again');
  const fixed = await load({ platform: 'chrome', hop: true });
  await fixed.send({ action: 'saveSettings', data: { sites: { 'youtube.com': { mode: 'fixed' } } } });
  await fixed.send({ action: 'recordUse', data: { results: [use(a, 'down'), use(b, 'content')] } }, tab(7));
  await fixed.send({ action: 'recordUse', data: { results: [use(a, 'down'), use(b, 'content')] } }, tab(7));
  assert.equal(fixed.data.local.siteSettings['youtube.com'].preferredInstance, a, 'a Fixed pick stays, even when it failed');
  const p = await plan(fixed, VIDEO);
  assert.equal(p.candidates[0].instance, b, 'but it is not asked first again while it is known to fail');
  assert.equal(p.left[0].instance, a);
});

test('an instance that answered when its page could not be read is not held to its earlier failure; one that answered with a page is remembered as that', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a, b] = yt(bg);
  await bg.send({ action: 'recordUse', data: { results: [use(a, 'down'), use(b, 'down')] } }, tab(7));
  assert.equal(bg.data.local.instanceHealth[a].fails, 1);
  await bg.send({ action: 'recordUse', data: { results: [], ok: [a], on: a } }, tab(7));
  assert.equal(bg.data.local.instanceHealth[a], undefined, 'reached and not read: the failure is dropped');
  assert.equal(bg.data.local.instanceHealth[b].state, 'down', 'the other keeps its own');
  const p = await plan(bg, VIDEO);
  assert.equal(p.candidates[0].instance, a);
  assert.equal(p.candidates[0].late, false);
  await bg.send({ action: 'recordUse', data: { results: [use(b, 'content')], ok: [b] } }, tab(7));
  assert.deepEqual(plain(Object.keys(bg.data.local.instanceHealth[b]).sort()), ['at', 'ms', 'reason', 'src', 'state']);
});

test('an instance that answered a moment ago is marked fresh; the memory of that is in the session, not on disk', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a] = yt(bg);
  assert.equal((await plan(bg, VIDEO)).candidates[0].fresh, false);
  await bg.send({ action: 'recordUse', data: { results: [], ok: [a], on: a } }, tab(7));
  assert.equal((await plan(bg, VIDEO)).candidates[0].fresh, true);
  assert.ok(bg.data.session.freshOk[a] > 0);
  assert.equal(bg.data.local.freshOk, undefined);
  const again = await load({ platform: 'chrome', hop: true, local: plain(bg.data.local), session: plain(bg.data.session) });
  assert.equal((await plan(again, VIDEO)).candidates[0].fresh, true, 'kept across a restart of the background');
  const later = await load({ platform: 'chrome', hop: true, local: plain(bg.data.local) });
  assert.equal((await plan(later, VIDEO)).candidates[0].fresh, false, 'but not into a new browser session');
});

test('nothing of a private window is kept, and a result for an address no setting uses is refused', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a] = yt(bg);
  const r = await bg.send({ action: 'recordUse', data: { results: [use(a, 'down')], ok: [a], on: a } }, tab(9, true));
  assert.ok(r.ok);
  assert.equal(bg.data.local.instanceHealth, undefined);
  assert.equal((await plan(bg, VIDEO)).candidates[0].fresh, false);
  const bad = await bg.send({ action: 'recordUse', data: { results: [use('https://stranger.example', 'down')] } }, tab(7));
  assert.equal(bad.ok, false);
  assert.equal(bg.data.local.instanceHealth, undefined);
});

test('a result for an address the user added is kept, so a Fixed pick of their own that is down is left out too', async () => {
  const mine = 'https://mine.example';
  const bg = await load({ platform: 'chrome', hop: true });
  await bg.send({ action: 'saveSettings', data: { sites: { 'youtube.com': { customInstances: [mine], preferredInstance: mine, mode: 'fixed' } } } });
  assert.equal((await plan(bg, VIDEO)).candidates[0].instance, mine);
  await bg.send({ action: 'recordUse', data: { results: [use(mine, 'down')] } }, tab(7));
  const p = await plan(bg, VIDEO);
  assert.notEqual(p.candidates[0].instance, mine);
  assert.equal(p.left[0].instance, mine);
});

test('when no front end worked, Chrome leaves that site alone in that tab and nothing else, and forgets it when the tab closes', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const r = await bg.send({ action: 'openOriginalAfterFailure', data: { url: VIDEO, note: 'No private front end worked' } }, tab(5));
  assert.ok(r.ok, JSON.stringify(r));
  const rules = await bg.api.declarativeNetRequest.getSessionRules();
  assert.equal(rules.length, 1);
  assert.deepEqual(plain(rules[0].condition), { tabIds: [5], requestDomains: ['youtube.com', 'www.youtube.com', 'm.youtube.com'], resourceTypes: ['main_frame'] });
  assert.equal(rules[0].action.type, 'allow');
  const found = await bg.send({ action: 'originalFor', data: { tabId: 5, url: undefined } });
  assert.equal(found.result.note, 'No private front end worked');
  await bg.listener('tabs.onRemoved').fn(5);
  await wait(20);
  assert.equal((await bg.api.declarativeNetRequest.getSessionRules()).length, 0);
  assert.equal((await bg.send({ action: 'originalFor', data: { tabId: 5 } })).result.note, null);
});

test('when no front end worked, Firefox leaves that site alone in that tab and still redirects the others there', async () => {
  const bg = await load({ platform: 'firefox', hop: true });
  await bg.send({ action: 'openOriginalAfterFailure', data: { url: VIDEO, note: 'n' } }, tab(5));
  assert.deepEqual(plain(await fx(bg, 'https://www.youtube.com/watch?v=2', 5)), {}, 'YouTube stays in that tab');
  assert.deepEqual(plain(await fx(bg, 'https://m.youtube.com/watch?v=2', 5)), {});
  assert.ok((await fx(bg, 'https://www.reddit.com/r/privacy', 5)).redirectUrl.startsWith(HOP + '?o='), 'Reddit in the same tab is redirected');
  assert.ok((await fx(bg, 'https://www.youtube.com/watch?v=2', 6)).redirectUrl, 'and YouTube in another tab is');
  await bg.listener('tabs.onRemoved').fn(5);
  await wait(20);
  assert.ok((await fx(bg, 'https://www.youtube.com/watch?v=2', 5)).redirectUrl, 'the tab is no longer left alone once it is closed');
});

test('the way out is refused for an address no setting redirects, and for a message that does not come from a tab', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  assert.equal((await bg.send({ action: 'openOriginalAfterFailure', data: { url: 'https://example.org/' } }, tab(5))).ok, false);
  assert.equal((await bg.send({ action: 'openOriginalAfterFailure', data: { url: VIDEO } })).ok, false);
  assert.equal((await bg.send({ action: 'openOriginalAfterFailure', data: { url: 'javascript:alert(1)' } }, tab(5))).ok, false);
  assert.equal((await bg.api.declarativeNetRequest.getSessionRules()).length, 0);
});

test('"try another" sends the tab back to the page, leaving out what it was on and what it gave up on before', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a, b] = yt(bg);
  const first = await bg.send({ action: 'tryAnother', data: { tabId: 4, url: a + '/watch?v=abc123' } });
  assert.ok(first.ok, JSON.stringify(first));
  assert.equal(first.result.url, VIDEO);
  assert.deepEqual(plain(bg.calls.tabUpdates), [{ id: 4, props: { url: HOP + '?skip=' + encodeURIComponent(a) + '&o=' + VIDEO } }]);
  await bg.send({ action: 'tryAnother', data: { tabId: 4, url: b + '/watch?v=abc123' } });
  assert.equal(bg.calls.tabUpdates[1].props.url, HOP + '?skip=' + encodeURIComponent(a + ',' + b) + '&o=' + VIDEO);
  const p = await plan(bg, VIDEO, { skip: [a, b] });
  assert.ok(!p.candidates.some((c) => c.instance === a || c.instance === b));
  const none = await bg.send({ action: 'tryAnother', data: { tabId: 4, url: 'https://example.org/' } });
  assert.equal(none.ok, false);
});

test('Firefox remembers which instance a tab was handed to, so "try another" works without the tab address', async () => {
  const bg = await load({ platform: 'firefox', hop: true });
  const [a, b] = yt(bg);
  await fx(bg, VIDEO, 8);
  await bg.send({ action: 'recordUse', data: { results: [], ok: [b], on: b } }, tab(8));
  const r = await bg.send({ action: 'tryAnother', data: { tabId: 8 } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(bg.calls.tabUpdates[0].props.url, HOP + '?skip=' + encodeURIComponent(b) + '&o=' + VIDEO);
  assert.ok(a);
});

// ---- the daily check ----

const answer = (url, body, status = 200) => ({ type: 'basic', status, url, body: new Response(body).body });
const page = '<!doctype html><title>Video</title><p>' + 'a front end page '.repeat(40) + '</p>';

test('the daily check is off by default, is set up when switched on and taken down when switched off', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  assert.equal(bg.calls.alarmCreates.length, 0);
  await bg.send({ action: 'saveSettings', data: { dailyCheck: true } });
  assert.equal(bg.calls.alarmCreates.length, 1);
  const { name, info } = bg.calls.alarmCreates[0];
  assert.equal(name, 'ppDailyCheck');
  assert.equal(info.periodInMinutes, 1440);
  assert.ok(info.delayInMinutes >= 10 && info.delayInMinutes <= 120, 'a start at a random time of the day');
  await bg.send({ action: 'saveSettings', data: { dailyCheck: true } });
  assert.equal(bg.calls.alarmCreates.length, 1, 'not set up twice');
  await bg.send({ action: 'saveSettings', data: { dailyCheck: false } });
  assert.equal(await bg.api.alarms.get('ppDailyCheck'), null);
});

test('the daily check asks only instances the browser lets it read, of sites that are switched on, at most once a day, and keeps what it finds', async () => {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push({ url, init });
    return answer(url, page);
  };
  const [a, b] = yt(await load({ platform: 'chrome' }));
  const bg = await load({ platform: 'chrome', hop: true, fetch, granted: [a + '/*'] });
  await bg.send({ action: 'saveSettings', data: { dailyCheck: true, sites: { 'reddit.com': { enabled: false } } } });
  assert.ok((await bg.send({ action: 'getSettings' })).result.dailyCheck);
  await bg.listener('alarms.onAlarm').fn({ name: 'someone else' });
  await wait(50);
  assert.equal(asked.length, 0, 'another alarm is not ours');
  await bg.listener('alarms.onAlarm').fn({ name: 'ppDailyCheck' });
  for (let i = 0; i < 60 && asked.length < 2; i++) await wait(100);
  await wait(1500);
  assert.deepEqual(asked.map((r) => r.url), [a + '/', a + '/watch?v=dQw4w9WgXcQ'], 'the home page and the sample page of the one instance it may read');
  for (const r of asked) assert.deepEqual([r.init.credentials, r.init.redirect, r.init.referrerPolicy], ['omit', 'manual', 'no-referrer']);
  assert.equal(bg.data.local.instanceHealth[a].state, 'content');
  assert.equal(bg.data.local.instanceHealth[a].src, undefined, 'a check, not use');
  assert.equal(bg.data.local.instanceHealth[b], undefined);
  assert.ok(!asked.some((r) => /redlib|reddit/.test(r.url)), 'a site that is switched off is not asked');
  const count = asked.length;
  await bg.listener('alarms.onAlarm').fn({ name: 'ppDailyCheck' });
  await wait(1500);
  assert.equal(asked.length, count, 'a second run within a day asks nobody');
});

test('with the daily check off, or the master switch off, the alarm asks nobody', async () => {
  let asked = 0;
  const fetch = async (url) => { asked++; return answer(url, page); };
  const off = await load({ platform: 'chrome', hop: true, fetch, granted: yt(await load({ platform: 'chrome' })).map((u) => u + '/*') });
  await off.listener('alarms.onAlarm').fn({ name: 'ppDailyCheck' });
  await wait(1200);
  assert.equal(asked, 0);
  const master = await load({ platform: 'chrome', hop: true, fetch, granted: yt(off).map((u) => u + '/*') });
  await master.send({ action: 'saveSettings', data: { dailyCheck: true, extensionEnabled: false } });
  await master.listener('alarms.onAlarm').fn({ name: 'ppDailyCheck' });
  await wait(1200);
  assert.equal(asked, 0);
});

test('a browser without alarms runs the rest, and says so', async () => {
  const bg = await load({ platform: 'firefox', hop: true, missing: ['alarms'] });
  assert.equal(bg.thrown, null);
  assert.ok((await bg.send({ action: 'saveSettings', data: { dailyCheck: true } })).ok);
  const check = await bg.send({ action: 'selfCheck', data: { tabId: -1, url: VIDEO } });
  assert.ok(check.result.unavailable.includes('alarms.onAlarm'), JSON.stringify(check.result.unavailable));
});

// ---- what a page of another site must not be able to do ----

test('messages of the page are refused when they come from a frame, so another site cannot embed the page and use them', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const inFrame = { tab: { id: 5, incognito: false }, frameId: 3 };
  for (const message of [{ action: 'failoverPlan', data: { url: VIDEO } }, { action: 'recordUse', data: { results: [], ok: [], on: yt(bg)[0] } }, { action: 'openOriginalAfterFailure', data: { url: VIDEO, note: 'x' } }]) {
    const r = await bg.send(message, inFrame);
    assert.equal(r.ok, false, message.action);
    assert.match(r.error, /frame/);
    const top = await bg.send(message, { tab: { id: 5 }, frameId: 0 });
    assert.equal(top.ok, true, message.action + ' from the top frame');
  }
});

test('"try another" forgets that the instance it turns down answered a moment ago, so it is asked again before it is opened at once', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  const [a, b] = yt(bg);
  await bg.send({ action: 'recordUse', data: { results: [], ok: [a, b], on: a } }, tab(4));
  assert.equal((await plan(bg, VIDEO)).candidates[0].fresh, true);
  await bg.send({ action: 'tryAnother', data: { tabId: 4, url: a + '/watch?v=abc123' } });
  const p = await plan(bg, VIDEO);
  assert.equal(p.candidates.find((x) => x.instance === a).fresh, false);
  assert.equal(p.candidates.find((x) => x.instance === b).fresh, true, 'the others keep it');
});

test('the daily check writes nothing down for a site where no instance answered, and keeps what a site where some did found', async () => {
  const [a, b] = yt(await load({ platform: 'chrome' }));
  const fetch = async (url) => {
    if (url.startsWith(a)) throw new TypeError('offline');
    return answer(url, page);
  };
  const bg = await load({ platform: 'chrome', hop: true, fetch, granted: [a + '/*'] });
  await bg.send({ action: 'saveSettings', data: { dailyCheck: true } });
  await bg.listener('alarms.onAlarm').fn({ name: 'ppDailyCheck' });
  await wait(2500);
  assert.equal(bg.data.local.instanceHealth, undefined, 'every request failed: that looks like being offline, not like a dead instance');
  assert.ok(b);
});

test('the first page of a front end that was fresh tells the background where the tab is, so that "try another" works without the tab address', async () => {
  const bg = await load({ platform: 'firefox', hop: true });
  const [a] = yt(bg);
  await bg.send({ action: 'recordUse', data: { on: a } }, tab(8));
  const r = await bg.send({ action: 'tryAnother', data: { tabId: 8 } });
  assert.equal(r.ok, false, 'no original is known for a tab the extension never redirected');
  await fx(bg, VIDEO, 9);
  await bg.send({ action: 'recordUse', data: { on: a } }, tab(9));
  const again = await bg.send({ action: 'tryAnother', data: { tabId: 9 } });
  assert.ok(again.ok);
  assert.match(bg.calls.tabUpdates[0].props.url, new RegExp('skip=' + encodeURIComponent(a).replace(/\./g, '\\.')));
});

// ---- the setup page and the one note after an update ----

const installed = async (bg, details) => { await bg.listener('runtime.onInstalled').fn(details); await wait(30); };
// what a 1.1.1 build leaves in storage: settings, and none of the keys that came later
const OLD_LOCAL = { extensionEnabled: true, stripTracking: true, checkFirst: false, siteSettings: { 'youtube.com': { enabled: true, mode: 'fixed', preferredInstance: 'https://yewtu.be', customInstances: [], deadInstances: [] } }, frontendRevision: 2 };

test('a new install opens the setup page once and asks for nothing by itself; a restart, an update or a browser update does not open it', async () => {
  const bg = await load({ platform: 'chrome', hop: true });
  await installed(bg, { reason: 'install' });
  assert.deepEqual(plain(bg.calls.tabCreates), [{ url: 'chrome-extension://test-id/html/welcome.html' }]);
  assert.equal(bg.data.local.accessNote, undefined, 'a new install has the setup page, not the note');
  assert.equal(bg.data.local.seenVersion, '1.2.0', 'the version that started is kept');
  assert.equal((await bg.send({ action: 'getSettings' })).result.accessNote, false);
  await installed(bg, { reason: 'update', previousVersion: '1.2.0' });
  await installed(bg, { reason: 'chrome_update' });
  assert.equal(bg.calls.tabCreates.length, 1);
  const again = await load({ platform: 'chrome', hop: true, local: plain(bg.data.local) });
  await installed(again, { reason: 'install' });
  assert.equal(again.calls.tabCreates.length, 0, 'a start that finds its own earlier start is not a new install');
});

test('a profile that a build before 1.2 left settings in gets one note in the popup, with the list of servers to ask for, with or without the browser saying it was an update', async () => {
  for (const reason of ['update', 'install', undefined]) {
    const bg = await load({ platform: 'chrome', hop: true, local: OLD_LOCAL });
    if (reason) await installed(bg, { reason, previousVersion: reason === 'update' ? '1.1.1' : undefined });
    assert.equal(bg.data.local.accessNote, true, String(reason));
    assert.equal(bg.calls.tabCreates.length, 0, 'an update opens no tab, even when the browser calls it an install (an add-on loaded by hand)');
    const view = (await bg.send({ action: 'getSettings' })).result;
    assert.equal(view.accessNote, true);
    assert.deepEqual(plain(view.readPatterns), plain(bg.PP.instancePatterns()), 'the popup asks for exactly the front end servers, nothing wider');
    assert.ok(view.readPatterns.every((p) => /^https:\/\/[^*]+\/\*$/.test(p)));
    const gone = (await bg.send({ action: 'dismissAccessNote' })).result;
    assert.equal(gone.accessNote, false);
    assert.equal(bg.data.local.accessNote, undefined);
    const again = await load({ platform: 'chrome', hop: true, local: plain(bg.data.local) });
    assert.equal((await again.send({ action: 'getSettings' })).result.accessNote, false, 'and it stays gone after a restart');
    await installed(again, { reason: 'update', previousVersion: '1.2.0' });
    assert.equal((await again.send({ action: 'getSettings' })).result.accessNote, false, 'and after an update from 1.2');
  }
});

test('a person on 1.0.x who never saved a setting has nothing in storage, so the update event is what says so; they get the note and no setup page', async () => {
  for (const previousVersion of ['1.0.0', '1.0.4', '1.1.0', undefined]) {
    const bg = await load({ platform: 'chrome', hop: true });
    await installed(bg, { reason: 'update', previousVersion });
    assert.equal(bg.data.local.accessNote, true, String(previousVersion));
    assert.equal(bg.calls.tabCreates.length, 0);
  }
  for (const previousVersion of ['1.2.0', '1.2.1', '1.10.0', '2.0.0']) {
    const bg = await load({ platform: 'firefox', hop: true });
    await installed(bg, { reason: 'update', previousVersion });
    assert.equal(bg.data.local.accessNote, undefined, previousVersion);
  }
});

test('the note comes with the update of a person who had settings of the older kind too, and does not take their other note away', async () => {
  const bg = await load({ platform: 'chrome', hop: true, sync: { extensionEnabled: true, siteSettings: { 'youtube.com': { enabled: true, preferredInstance: 'https://yewtu.be' } } } });
  await installed(bg, { reason: 'update', previousVersion: '1.0.4' });
  const view = (await bg.send({ action: 'getSettings' })).result;
  assert.equal(view.accessNote, true);
  assert.ok(view.notice, 'the note about what changed in 1.0.x is still there');
  await bg.send({ action: 'dismissNotice' });
  assert.equal((await bg.send({ action: 'getSettings' })).result.accessNote, true, 'dismissing one does not dismiss the other');
});
