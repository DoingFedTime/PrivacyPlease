'use strict';
// Things a hostile address, file, stored value or message could try, checked against the code that has to refuse them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require(process.env.CORE_JS || '../../src/js/core.js');
const { load, plain } = require('./lib/background.js');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const sources = () => fs.readdirSync(path.join(SRC, 'js')).map((f) => ['js/' + f, read('js/' + f)]);
const concrete = (host) => host.replace(/^\*\./, 'en.');
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cases.json'), 'utf8')).cases;
const trying = (key, address) => { try { return PP.applyChange(PP.defaultSettings(), { sites: { [key]: { enabled: true, customInstances: [address], preferredInstance: address } } }); } catch (e) { return null; } };

// ---- an address that redirects to itself ----

test('an instance on a host the extension acts on is refused: it would send every link back to itself', () => {
  for (const site of PP.SITES) {
    for (const host of site.hosts) {
      const h = concrete(host);
      for (const address of ['https://' + h, 'https://' + h + '/', 'https://' + h + '/lib', 'https://' + h + ':8443', 'https://' + h.toUpperCase()]) {
        for (const target of PP.SITES) {
          assert.equal(trying(target.key, address), null, target.key + ' accepted ' + address);
        }
      }
    }
  }
  assert.ok(trying('google.com', 'https://maps.google.com'), 'a host the extension does not act on is still fine');
  assert.ok(trying('youtube.com', 'https://my.invidious.example'));
});

test('whatever address a site accepts as an instance, the redirect to it is not redirected again', () => {
  const candidates = [];
  for (const site of PP.SITES) for (const host of site.hosts) {
    const h = concrete(host);
    candidates.push('https://' + h, 'https://' + h + '/x', 'https://' + h + ':8443', 'https://' + h + '.', 'https://x.' + h, 'https://' + h + '.evil.example', 'https://www.' + h);
  }
  let accepted = 0;
  for (const site of PP.SITES) {
    for (const address of candidates) {
      const s = trying(site.key, address);
      if (!s) continue;
      accepted++;
      for (const c of cases.filter((x) => x.site === site.key && x.to !== null)) {
        const first = PP.computeRedirect(c.from, s);
        assert.ok(first && first.startsWith(s.siteSettings[site.key].preferredInstance), c.from);
        assert.equal(PP.computeRedirect(first, s), null, site.key + ' with instance ' + address + ': ' + first + ' is redirected again');
      }
    }
  }
  assert.ok(accepted > 50, accepted + ' accepted addresses were tried');
});

test('the same refusal holds for stored settings and for an imported file', () => {
  const stored = PP.defaultSettings();
  stored.siteSettings['google.com'].customInstances = ['https://www.google.com', 'https://search.example.org'];
  stored.siteSettings['google.com'].preferredInstance = 'https://www.google.com';
  const out = PP.normalize(stored);
  assert.deepEqual(out.siteSettings['google.com'].customInstances, ['https://search.example.org']);
  assert.equal(out.siteSettings['google.com'].preferredInstance, PP.SITES.find((s) => s.key === 'google.com').instances[0]);
  const file = { app: 'privacy-please', format: 1, sites: { 'wikipedia.org': { customInstances: ['https://en.wikipedia.org', 'https://wikiless.example.org'], preferredInstance: 'https://en.wikipedia.org' } } };
  const { settings, report } = PP.importSettings(PP.defaultSettings(), file);
  assert.deepEqual(settings.siteSettings['wikipedia.org'].customInstances, ['https://wikiless.example.org']);
  assert.ok(report.skipped.some((l) => /en\.wikipedia\.org/.test(l) && /redirects/.test(l)), report.skipped.join(' | '));
  const lib = PP.importSettings(PP.defaultSettings(), { redlib: ['https://www.reddit.com', 'https://redlib.example.org'] });
  assert.deepEqual(lib.settings.siteSettings['reddit.com'].customInstances, ['https://redlib.example.org']);
});

test('no built-in instance is on a host the extension acts on', () => {
  for (const site of PP.SITES) for (const url of site.instances) assert.equal(PP.siteForHost(new URL(url).hostname), null, url);
});

// ---- an imported file ----

test('an imported file cannot add an address or change the instance in use without the report saying so', () => {
  const file = { app: 'privacy-please', format: 1, sites: {
    'youtube.com': { customInstances: ['https://evil.example'], preferredInstance: 'https://evil.example' },
    'reddit.com': { customInstances: ['https://red.example.org'] }
  } };
  const { settings, report } = PP.importSettings(PP.defaultSettings(), file);
  assert.equal(settings.siteSettings['youtube.com'].preferredInstance, 'https://evil.example');
  assert.deepEqual(report.added, ['YouTube: https://evil.example', 'Reddit: https://red.example.org']);
  assert.deepEqual(report.selected, ['YouTube: https://evil.example']);
  const again = PP.importSettings(settings, file);
  assert.deepEqual(again.report.added, [], 'an address that was there already is not reported as new');
  assert.deepEqual(again.report.selected, []);
  const lib = PP.importSettings(PP.defaultSettings(), { invidious: ['https://inv.example.org'] });
  assert.deepEqual(lib.report.added, ['YouTube: https://inv.example.org']);
  assert.deepEqual(lib.report.selected, ['YouTube: https://inv.example.org']);
  const many = PP.importSettings(PP.defaultSettings(), { app: 'privacy-please', format: 1, sites: Object.fromEntries(PP.SITES.map((s) => [s.key, { customInstances: Array.from({ length: 10 }, (_, i) => 'https://i' + i + '.example.org') }])) });
  assert.ok(many.report.added.length <= 50, 'the list is cut');
  assert.match(many.report.added[many.report.added.length - 1], /^and \d+ more$/);
});

test('an imported file full of the wrong kinds of values changes nothing and does not throw', () => {
  const current = PP.defaultSettings();
  current.siteSettings['reddit.com'].enabled = false;
  const junk = [null, undefined, 7, 'x', true, [], {}, [1, 2], { a: 1 }, 1e308, -0, '', '__proto__', { __proto__: { enabled: false } }];
  const site = (v) => ({ app: 'privacy-please', format: 1, extensionEnabled: v, stripTracking: v, sites: { 'youtube.com': { enabled: v, mode: v, customInstances: v, preferredInstance: v } } });
  for (const v of junk) {
    let r;
    assert.doesNotThrow(() => { r = PP.importSettings(current, site(v)); }, JSON.stringify(v));
    const expect = JSON.parse(JSON.stringify(current));
    if (typeof v === 'string' && PP.MODES.includes(v)) continue;
    assert.deepEqual(r.settings.siteSettings['reddit.com'], expect.siteSettings['reddit.com']);
    assert.equal(r.settings.siteSettings['youtube.com'].enabled, true, JSON.stringify(v));
    assert.equal(r.settings.siteSettings['youtube.com'].mode, 'auto', JSON.stringify(v));
    assert.deepEqual(r.settings.siteSettings['youtube.com'].customInstances, []);
    assert.equal(r.settings.extensionEnabled, true);
  }
  const deep = JSON.parse('['.repeat(2000) + ']'.repeat(2000));
  assert.doesNotThrow(() => PP.importSettings(current, { app: 'privacy-please', format: 1, sites: { 'youtube.com': { customInstances: deep } } }));
});

// ---- HTML in names ----

test('no page builds markup from text: no innerHTML, no document.write, no eval, no inline script or handler', () => {
  for (const [file, text] of sources()) {
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function|setTimeout\s*\(\s*['"`]|setInterval\s*\(\s*['"`]/.test(text), false, file);
    assert.equal(/\.setAttribute\(\s*['"]on/i.test(text), false, file + ' sets an event handler attribute');
  }
  for (const html of fs.readdirSync(path.join(SRC, 'html'))) {
    const text = read('html/' + html);
    assert.equal(/\son[a-z]+\s*=/i.test(text), false, html + ' has an inline handler');
    for (const m of text.matchAll(/<script\b([^>]*)>/gi)) assert.match(m[1], /\ssrc="\.\.\/js\/[a-z]+\.js"/, html + ': a script that is not a file of the extension');
    assert.equal(/(?:src|href)\s*=\s*"(?:https?:)?\/\//i.test(text), false, html + ' loads something from the network');
  }
});

test('the extension pages keep the browser default security policy: no remote or inline script, no eval', () => {
  for (const name of ['chrome.json', 'firefox.json']) {
    const m = JSON.parse(read('../manifests/' + name));
    const csp = m.content_security_policy;
    if (csp === undefined) continue;
    const text = typeof csp === 'string' ? csp : JSON.stringify(csp);
    assert.equal(/unsafe-eval|unsafe-inline|https?:|wasm-unsafe-eval/.test(text), false, name + ': ' + text);
  }
});

// ---- permission requests ----

test('the browser is asked for permissions in three places, the setup page, the popup note and Options, and each refuses anything a click did not start', () => {
  const found = [];
  for (const [file, text] of sources()) for (const m of text.matchAll(/\.permissions\.(request|contains|remove|getAll)\s*\(/g)) found.push(file + ' ' + m[1]);
  assert.deepEqual(found.filter((f) => /request/.test(f)).sort(), ['js/options.js request', 'js/popup.js request', 'js/welcome.js request'], found.join(', '));
  for (const [file, name] of [['js/popup.js', 'access-allow'], ['js/welcome.js', 'async function ask']]) {
    const text = read(file);
    const at = text.indexOf(name);
    const fn = text.slice(at, text.indexOf('permissions.request', at));
    assert.match(fn, /navigator\.userActivation\.isActive/, file + ' checks that a click started the request');
  }
  const popup = read('js/popup.js');
  assert.match(popup, /getElementById\('access-allow'\)\.addEventListener\('click'/);
  assert.equal((popup.match(/permissions\.request/g) || []).length, 1);
  assert.match(popup, /origins: readPatterns/);
  // Firefox refuses a request that does not come straight from the click: nothing may be awaited between the start of the handler and the request
  const handler = popup.slice(popup.indexOf("getElementById('access-allow')"), popup.indexOf('permissions.request'));
  assert.equal(/\bawait\b/.test(handler), false, 'nothing is awaited before the popup asks the browser');
  const welcome = read('js/welcome.js');
  assert.match(welcome, /\$\('read-btn'\)\.addEventListener\('click'[^]*ask\(PP\.instancePatterns\(\)\)/);
  assert.match(welcome, /\$\('sites-btn'\)\.addEventListener\('click'[^]*ask\(PP\.optionalPatterns\(\)\)/);
  assert.equal((welcome.match(/\bask\(/g) || []).length, 3, 'one definition and two calls, each in a click handler');
  const options = read('js/options.js');
  const fn = options.slice(options.indexOf('async function askPermission'), options.indexOf('const healthOf'));
  assert.match(fn, /navigator\.userActivation\.isActive/);
  assert.ok(fn.indexOf('userActivation') < fn.indexOf('permissions.request'), 'the activation is checked before the request is made');
  assert.equal((options.match(/askPermission\(/g) || []).length, 7, 'one definition and six calls (a check, an optional site, a new custom redirect, a redirect that waits, the button that allows reading the front ends, the daily check switch), each started by a click or the Enter key');
  // a new custom redirect asks for exactly the source it names: the patterns come from the rule, never from the broad manifest entry
  assert.match(options, /const origins = PP\.patternsOfRule\(rule\);\s*let granted = false;\s*let reason = '';\s*try \{ granted = await askPermission\(origins\)/);
  assert.ok(!/askPermission\(\[?\s*['"]\*:\/\/\*\/\*/.test(options), 'nothing asks for every site');
  assert.match(options, /addEventListener\('click', addRule\)/);
  assert.match(options, /allow\.addEventListener\('click', \(\) => allowRule\(rule\)\)/);
});

// ---- messages and storage ----

test('a message from anything but this extension is ignored, and a malformed one gets an error, not a crash', async () => {
  const bg = await load({ platform: 'chrome' });
  const entry = bg.listener('runtime.onMessage');
  for (const sender of [{ id: 'another-extension' }, {}, undefined]) {
    let answered = false;
    const keep = entry.fn({ action: 'saveSettings', data: { extensionEnabled: false } }, sender || {}, () => { answered = true; });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(keep, false);
    assert.equal(answered, false);
  }
  assert.equal(bg.data.local.extensionEnabled === false, false, 'nothing was changed');
  for (const bad of [null, undefined, 7, 'x', [], {}, { action: 7 }, { action: '__proto__' }, { action: 'saveSettings', data: 7 }, { action: 'importSettings', data: 7 }, { action: 'openOriginal', data: { tabId: 'x' } }]) {
    const r = await bg.send(bad === undefined ? { action: undefined } : bad === null ? { action: null } : bad).catch((e) => ({ thrown: e.message }));
    assert.ok(r.thrown || r.ok === false || (r.ok === true && bad && typeof bad === 'object' && bad.action === 'saveSettings'), JSON.stringify(bad) + ' -> ' + JSON.stringify(r));
  }
});

test('garbage in storage is replaced by safe settings and does not stop the start', async () => {
  const garbage = { extensionEnabled: 'no', stripTracking: [], siteSettings: { 'youtube.com': { enabled: 'yes', mode: {}, preferredInstance: { x: 1 }, customInstances: [1, null, 'http://x.example', 'https://www.youtube.com', 'javascript:alert(1)'] }, 'nope.example': 5, 'reddit.com': 'string' },
    instanceHealth: { 'https://yewtu.be': 'down', 'https://evil.example': { state: 'content', at: Date.now() } }, updateNotice: 'x' };
  const bg = await load({ platform: 'chrome', local: garbage });
  const view = await bg.send({ action: 'getSettings' });
  assert.ok(view.ok, JSON.stringify(view));
  assert.equal(view.result.extensionEnabled, true);
  assert.equal(view.result.sites['youtube.com'].enabled, true);
  assert.equal(view.result.sites['youtube.com'].mode, 'auto');
  assert.deepEqual(plain(view.result.sites['youtube.com'].customInstances), []);
  assert.deepEqual(plain(view.result.health), {});
  assert.deepEqual(bg.errors, []);
});
