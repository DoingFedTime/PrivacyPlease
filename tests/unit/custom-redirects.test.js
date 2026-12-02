'use strict';
// Custom redirects: a site the user names goes to an address the user names. Parsing, the checks that keep a chain or a loop from
// forming, what the rules do to an address (and that Chrome's rules and Firefox's handler agree), and export and import.
const test = require('node:test');
const assert = require('node:assert/strict');
const PP = require('../../src/js/core.js');
const { simulate } = require('./lib/dnr.js');

const rule = (source, target, enabled) => ({ source, target: target || 'https://breeze.example.net', enabled: enabled !== false });
const withRules = (...rules) => Object.assign(PP.defaultSettings(), { customRules: rules });
const add = (settings, ...rules) => PP.applyChange(settings, { rules: { add: rules } });
const refusal = (settings, r) => {
  try { add(settings, r); } catch (e) { return e.message; }
  return null;
};

// ---- parsing ----

test('a source is a host, or a host with its subdomains', () => {
  assert.deepEqual(PP.parseSource('fandom.com'), { source: 'fandom.com', host: 'fandom.com', wildcard: false });
  assert.deepEqual(PP.parseSource('  *.Fandom.COM '), { source: '*.fandom.com', host: 'fandom.com', wildcard: true });
  assert.deepEqual(PP.parseSource('wiki.fandom.com'), { source: 'wiki.fandom.com', host: 'wiki.fandom.com', wildcard: false });
  assert.equal(PP.parseSource('bücher.example').source, 'xn--bcher-kva.example', 'a name with accents is kept in the form browsers use');
});

test('anything that is not a plain site name is refused with a reason', () => {
  for (const bad of ['', '   ', 'com', '*.com', '*', '*.', 'a b.com', 'https://fandom.com', 'fandom.com/wiki', 'fandom.com:8080', 'user@fandom.com', 'fandom.com?x=1',
    'fandom.com#x', '*.*.fandom.com', 'fan*dom.com', 'fandom..com', '.fandom.com', 'fandom.com.', '1.2.3.4', '0x7f.1', '[::1]', 'a\\b.com', 'a%2eb.com', 'x'.repeat(64) + '.com',
    null, undefined, 5, {}, ['fandom.com']]) {
    const p = PP.parseSource(bad);
    assert.equal(typeof p.error, 'string', JSON.stringify(bad));
    assert.equal(p.source, undefined, JSON.stringify(bad));
  }
});

test('the browser is asked for exactly the source, nothing wider', () => {
  assert.deepEqual(PP.patternsOfRule(rule('fandom.com')), ['*://fandom.com/*']);
  assert.deepEqual(PP.patternsOfRule(rule('*.fandom.com')), ['*://*.fandom.com/*']);
  assert.deepEqual(PP.patternsOfRule({ source: 'not a host', target: 'https://x.example' }), []);
});

test('a target is checked like a custom instance: https, no credentials, no query', () => {
  const s = PP.defaultSettings();
  for (const bad of ['http://breeze.example.net', 'https://user:pw@breeze.example.net', 'https://breeze.example.net/?a=1', 'https://breeze.example.net/#x', 'ftp://breeze.example.net',
    'breeze', 'https://localhost', '', null, 12]) {
    assert.match(refusal(s, { source: 'fandom.com', target: bad }), /HTTPS address/, JSON.stringify(bad));
  }
  const ok = add(s, { source: 'fandom.com', target: ' https://Breeze.Example.net/some/path/ ' });
  assert.equal(ok.customRules[0].target, 'https://breeze.example.net/some/path');
});

// ---- what a rule does ----

test('the path and query are kept, tracking parameters go, the fragment stays', () => {
  const s = withRules(rule('fandom.com', 'https://breeze.example.net/fan'));
  assert.equal(PP.computeRedirect('https://fandom.com/wiki/Luke?action=raw&utm_source=a&fbclid=b&x=1#top', s), 'https://breeze.example.net/fan/wiki/Luke?action=raw&x=1#top');
  assert.equal(PP.computeRedirect('http://fandom.com/', s), 'https://breeze.example.net/fan/');
  assert.equal(PP.computeRedirect('https://fandom.com/?q=a%20b&utm_medium=m', s), 'https://breeze.example.net/fan/?q=a%20b');
});

test('without the tracking switch the query is left as it is', () => {
  const s = withRules(rule('fandom.com'));
  s.stripTracking = false;
  assert.equal(PP.computeRedirect('https://fandom.com/a?utm_source=x&b=1', s), 'https://breeze.example.net/a?utm_source=x&b=1');
});

test('a host source matches that host only, a wildcard source the host and every subdomain', () => {
  const exact = withRules(rule('wiki.fandom.com'));
  assert.ok(PP.computeRedirect('https://wiki.fandom.com/a', exact));
  for (const other of ['https://fandom.com/a', 'https://a.wiki.fandom.com/a', 'https://other.fandom.com/a']) assert.equal(PP.computeRedirect(other, exact), null, other);
  const wild = withRules(rule('*.fandom.com'));
  for (const url of ['https://fandom.com/a', 'https://starwars.fandom.com/a', 'https://a.b.starwars.fandom.com/a?x=1']) assert.ok(PP.computeRedirect(url, wild), url);
});

test('a lookalike address never matches a custom redirect', () => {
  for (const source of ['fandom.com', '*.fandom.com']) {
    const s = withRules(rule(source));
    for (const url of ['https://fandom.com.evil.example/a', 'https://evilfandom.com/a', 'https://fandom.com-evil.example/a', 'https://evil.example/fandom.com/a',
      'https://fandom.com@evil.example/a', 'https://evil-fandom.com/a', 'https://fandom.community/a', 'https://xfandom.com/?utm_source=1']) {
      assert.equal(PP.computeRedirect(url, s), null, source + ' ' + url);
    }
  }
});

test('the master switch, the rule switch and a missing rule each stop a redirect', () => {
  const url = 'https://fandom.com/a';
  assert.ok(PP.computeRedirect(url, withRules(rule('fandom.com'))));
  assert.equal(PP.computeRedirect(url, withRules(rule('fandom.com', undefined, false))), null);
  const master = withRules(rule('fandom.com'));
  master.extensionEnabled = false;
  assert.equal(PP.computeRedirect(url, master), null);
  assert.equal(PP.computeRedirect(url, PP.defaultSettings()), null);
});

test('a rule never touches the built-in sites and they never touch a rule', () => {
  const s = withRules(rule('fandom.com'));
  assert.equal(PP.computeRedirect('https://www.youtube.com/watch?v=1', s), PP.SITES.find((x) => x.key === 'youtube.com').instances[0] + '/watch?v=1');
  assert.equal(PP.computeRedirect('https://fandom.com/a', s), 'https://breeze.example.net/a');
});

test('the address a rule sends to is never redirected again', () => {
  const s = withRules(rule('fandom.com', 'https://breeze.example.net'), rule('*.other.example', 'https://elsewhere.example.net'));
  for (const url of ['https://breeze.example.net/a', 'https://elsewhere.example.net/a?utm_source=x']) assert.equal(PP.computeRedirect(url, s), null, url);
});

test('Chrome and Firefox agree on every address', () => {
  const s = withRules(rule('fandom.com', 'https://breeze.example.net/fan'), rule('*.wikia.example', 'https://mirror.example.net'), rule('off.example', 'https://x.example.net', false));
  const rules = PP.buildDnrRules(s);
  const urls = ['https://fandom.com/wiki/Luke', 'https://fandom.com/wiki/Luke?utm_source=a&x=1#top', 'https://fandom.com/?fbclid=1', 'http://fandom.com/a', 'https://www.fandom.com/a',
    'https://wikia.example/a', 'https://a.b.wikia.example/a?gclid=1&q=2', 'https://off.example/a', 'https://evilfandom.com/a', 'https://breeze.example.net/a', 'https://example.org/',
    'https://www.youtube.com/watch?v=1&si=2', 'https://www.reddit.com/r/privacy?utm_source=1', 'https://fandom.com/a?UTM_SOURCE=1', 'https://fandom.com/a?utm_source=1&utm_source=2'];
  for (const url of urls) assert.equal(simulate(rules, url), PP.computeRedirect(url, s), url);
  const unique = new Set(rules.map((r) => r.id));
  assert.equal(unique.size, rules.length, 'every browser rule has its own id');
});

test('every custom rule stays inside what Chrome accepts: no lookahead, under the regex limit, one rule per switch', () => {
  let s = PP.defaultSettings();
  const rules = [];
  for (let i = 0; i < PP.MAX_RULES; i++) rules.push({ source: (i % 2 ? '*.' : '') + 'site' + i + '.example.org', target: 'https://t' + i + '.example.net/p' + i });
  s = add(s, ...rules);
  assert.equal(s.customRules.length, PP.MAX_RULES);
  const dnr = PP.buildDnrRules(s);
  assert.ok(dnr.length < 600, 'the full set is ' + dnr.length + ' rules, Chrome allows 1000 regex rules');
  for (const r of dnr) {
    assert.ok(!/\(\?[=!<]/.test(r.condition.regexFilter), r.condition.regexFilter);
    assert.ok(r.condition.regexFilter.length < 400, 'under the 2KB limit by a wide margin: ' + r.condition.regexFilter.length);
    assert.deepEqual(r.condition.resourceTypes, ['main_frame'], 'top-level navigations only');
  }
  const own = dnr.filter((r) => r.action.redirect && r.action.redirect.regexSubstitution && /example\.net/.test(r.action.redirect.regexSubstitution));
  assert.equal(own.length, PP.MAX_RULES);
  for (const r of own) assert.match(r.action.redirect.regexSubstitution, /\\1$/);
});

test('the Firefox handler only ever sees main frames, and so do the Chrome rules', () => {
  const dnr = PP.buildDnrRules(withRules(rule('fandom.com'), rule('*.a.example')));
  assert.ok(dnr.length > 0);
  assert.ok(dnr.every((r) => r.condition.resourceTypes.length === 1 && r.condition.resourceTypes[0] === 'main_frame'));
});

// ---- the checks ----

test('a source that a built-in site acts on is refused, whatever its form', () => {
  const s = PP.defaultSettings();
  for (const site of PP.SITES) {
    for (const host of site.hosts) {
      for (const source of [host, host.replace(/^\*\./, '')]) assert.match(refusal(s, rule(source)), new RegExp(site.label), source);
      assert.match(refusal(s, rule('*.' + host.replace(/^\*\./, ''))), /already redirects/, '*.' + host);
    }
  }
  for (const source of ['*.google.com', '*.youtube.com', '*.reddit.com', '*.wikipedia.org', 'en.wikipedia.org', 'blog.tumblr.com', '*.twitch.tv']) assert.ok(refusal(s, rule(source)), source);
  assert.equal(refusal(s, rule('googlex.com')), null, 'a different domain is fine');
  assert.equal(refusal(s, rule('notyoutube.com')), null);
});

test('a source that is a front end links are sent to is refused, built-in or added by the user', () => {
  assert.match(refusal(PP.defaultSettings(), rule('yewtu.be')), /front end/);
  assert.match(refusal(PP.defaultSettings(), rule('*.tiekoetter.com')), /front end/);
  const mine = PP.applyChange(PP.defaultSettings(), { sites: { 'reddit.com': { customInstances: ['https://red.example.org'] } } });
  assert.match(refusal(mine, rule('red.example.org')), /front end/);
  assert.match(refusal(mine, rule('*.example.org')), /front end/);
  assert.equal(refusal(mine, rule('blue.example.org')), null);
});

test('a target on its own source, or on a built-in site, is refused', () => {
  const s = PP.defaultSettings();
  assert.match(refusal(s, rule('fandom.com', 'https://fandom.com/mirror')), /came from/);
  assert.match(refusal(s, rule('*.fandom.com', 'https://wiki.fandom.com')), /came from/);
  assert.match(refusal(s, rule('fandom.com', 'https://www.youtube.com')), /YouTube/);
  assert.match(refusal(s, rule('fandom.com', 'https://old.reddit.com/r')), /Reddit/);
  assert.match(refusal(s, rule('fandom.com', 'https://www.google.com')), /Google/);
  assert.equal(refusal(s, rule('fandom.com', 'https://yewtu.be')), null, 'a front end as a target is fine: it is not redirected');
});

test('a chain is refused from both sides, so a loop cannot be built in any order', () => {
  const a = add(PP.defaultSettings(), rule('a.example', 'https://b.example'));
  assert.match(refusal(a, rule('b.example', 'https://a.example')), /second time/, 'the loop a to b to a');
  assert.match(refusal(a, rule('b.example', 'https://c.example')), /second time/, 'a chain a to b to c');
  assert.match(refusal(a, rule('c.example', 'https://a.example')), /second time/, 'a chain c to a to b');
  assert.match(refusal(a, rule('*.b.example', 'https://c.example')), /second time/, 'with a wildcard');
  assert.equal(refusal(a, rule('c.example', 'https://b.example')), null, 'two rules may share a target');
  assert.equal(refusal(a, rule('c.example', 'https://d.example')), null);
});

test('two rules that cover the same pages are refused, a duplicate says so', () => {
  const a = add(PP.defaultSettings(), rule('*.fandom.com', 'https://t.example.net'));
  assert.match(refusal(a, rule('fandom.com')), /same pages/);
  assert.match(refusal(a, rule('wiki.fandom.com')), /same pages/);
  assert.match(refusal(a, rule('*.wiki.fandom.com')), /same pages/);
  assert.match(refusal(a, rule('*.fandom.com')), /already a redirect/);
  const b = add(PP.defaultSettings(), rule('wiki.fandom.com'));
  assert.match(refusal(b, rule('*.fandom.com')), /same pages/);
  assert.equal(refusal(b, rule('other.fandom.com')), null);
});

test('at most fifty rules', () => {
  let s = PP.defaultSettings();
  for (let i = 0; i < 50; i++) s = add(s, rule('s' + i + '.example.org'));
  assert.equal(s.customRules.length, 50);
  assert.match(refusal(s, rule('one-more.example.org')), /At most 50/);
  assert.equal(PP.MAX_RULES, 50);
});

test('an instance cannot be put on a host a rule redirects, and a rule cannot take an instance host', () => {
  const s = add(PP.defaultSettings(), rule('fandom.com'), rule('*.wikia.example'));
  assert.throws(() => PP.applyChange(s, { sites: { 'reddit.com': { customInstances: ['https://fandom.com'] } } }), /custom redirect/);
  assert.throws(() => PP.applyChange(s, { sites: { 'reddit.com': { customInstances: ['https://a.wikia.example/r'] } } }), /custom redirect/);
  assert.doesNotThrow(() => PP.applyChange(s, { sites: { 'reddit.com': { customInstances: ['https://wiki.fandom.com'] } } }), 'a different host than the exact source');
  assert.doesNotThrow(() => PP.applyChange(s, { sites: { 'reddit.com': { customInstances: ['https://fandom.org'] } } }));
});

test('a rule removed and another added in one change are checked in that order', () => {
  const s = add(PP.defaultSettings(), rule('a.example', 'https://b.example'));
  const swapped = PP.applyChange(s, { rules: { remove: ['a.example'], add: [rule('b.example', 'https://a.example')] } });
  assert.deepEqual(swapped.customRules.map((r) => r.source), ['b.example']);
});

test('a refused change changes nothing', () => {
  const s = add(PP.defaultSettings(), rule('fandom.com'));
  const before = JSON.stringify(s);
  assert.throws(() => PP.applyChange(s, { rules: { add: [rule('yewtu.be')] } }));
  assert.throws(() => PP.applyChange(s, { rules: 'nope' }));
  assert.throws(() => PP.applyChange(s, { rules: { enabled: { 'fandom.com': 'yes' } } }));
  assert.equal(JSON.stringify(s), before);
});

test('a rule is switched on and off, and removed', () => {
  let s = add(PP.defaultSettings(), rule('fandom.com'), rule('*.wikia.example'));
  s = PP.applyChange(s, { rules: { enabled: { 'fandom.com': false } } });
  assert.deepEqual(s.customRules.map((r) => [r.source, r.enabled]), [['fandom.com', false], ['*.wikia.example', true]]);
  assert.equal(PP.computeRedirect('https://fandom.com/a', s), null);
  assert.ok(PP.computeRedirect('https://x.wikia.example/a', s));
  s = PP.applyChange(s, { rules: { remove: ['fandom.com'], enabled: { 'gone.example': true } } });
  assert.deepEqual(s.customRules.map((r) => r.source), ['*.wikia.example']);
});

// ---- storage ----

test('what storage holds is cleaned: bad entries drop out, the rest stays in order', () => {
  const stored = PP.defaultSettings();
  stored.customRules = [rule('good.example'), { source: 'bad name', target: 'https://t.example.net' }, { source: 'x.example', target: 'http://t.example.net' }, null, 7, 'x',
    rule('www.youtube.com'), rule('good.example', 'https://other.example.net'), { source: 'later.example', target: 'https://breeze.example.net', enabled: 'maybe' }, rule('loop.example', 'https://good.example')];
  const out = PP.normalize(stored);
  assert.deepEqual(out.customRules, [rule('good.example'), rule('later.example')]);
  assert.deepEqual(PP.normalize(out), out, 'cleaning twice changes nothing');
  assert.deepEqual(PP.normalize({ customRules: 'x' }).customRules, []);
  assert.deepEqual(PP.normalize({}).customRules, []);
  assert.deepEqual(PP.normalize(undefined).customRules, []);
});

test('storage cannot hold more than fifty rules', () => {
  const stored = PP.defaultSettings();
  stored.customRules = Array.from({ length: 80 }, (_, i) => rule('s' + i + '.example.org'));
  assert.equal(PP.normalize(stored).customRules.length, 50);
});

test('a rule that settings which skipped the checks would loop is not built into any rule', () => {
  const s = PP.defaultSettings();
  s.customRules = [rule('a.example', 'https://b.example'), rule('b.example', 'https://a.example'), rule('c.example', 'https://c.example/x'), rule('www.youtube.com'), rule('d.example', 'https://www.reddit.com')];
  assert.equal(PP.activeRules(s).filter((r) => r.site.custom).length, 0);
  assert.equal(PP.buildDnrRules(s).length, PP.buildDnrRules(PP.defaultSettings()).length);
  for (const url of ['https://a.example/x', 'https://b.example/x', 'https://c.example/x', 'https://d.example/x']) assert.equal(PP.computeRedirect(url, s), null, url);
});

test('hostile values in storage are text to the rules, never code', () => {
  const stored = PP.defaultSettings();
  stored.customRules = [{ source: '__proto__', target: 'https://t.example.net' }, { source: 'a.example', target: 'https://t.example.net/\\1\\0{I}' },
    { source: 'constructor.example', target: { toString: () => 'https://t.example.net' } }, { source: 'b.example', target: 'https://t.example.net', enabled: 1 }];
  const out = PP.normalize(stored);
  assert.deepEqual(out.customRules.map((r) => r.source), ['a.example', 'b.example']);
  const got = PP.computeRedirect('https://a.example/x', out);
  assert.equal(got, 'https://t.example.net//1/0%7BI%7D/x', 'a backslash becomes a slash and a placeholder is encoded: nothing in the target is expanded');
  for (const r of PP.buildDnrRules(out)) if (r.action.redirect && (r.action.redirect.regexSubstitution || '').startsWith('https://t.example.net')) assert.ok(!/\\[0-9]/.test(r.action.redirect.regexSubstitution.replace(/\\1$/, '')), r.action.redirect.regexSubstitution);
});

// ---- what the pages show ----

test('describe lists every rule with the permission it needs, and whether the browser has it', () => {
  const s = withRules(rule('fandom.com'), rule('*.wikia.example', undefined, false));
  const none = PP.describe(s, []);
  assert.deepEqual(none.rules.map((r) => [r.source, r.enabled, r.needsPermission, r.permissionPatterns]), [['fandom.com', true, true, ['*://fandom.com/*']], ['*.wikia.example', false, true, ['*://*.wikia.example/*']]]);
  const some = PP.describe(s, [], { grantedRules: ['fandom.com'] });
  assert.deepEqual(some.rules.map((r) => r.needsPermission), [false, true]);
  assert.deepEqual(PP.describe(PP.defaultSettings(), []).rules, []);
});

test('the explanation names the rule, the target and what blocks it', () => {
  const s = withRules(rule('*.fandom.com', 'https://breeze.example.net/fan'));
  const url = 'https://starwars.fandom.com/wiki/Luke?utm_source=a';
  const ok = PP.explain(url, s, { permission: true });
  assert.equal(ok.verdict, 'redirected');
  assert.equal(ok.target, 'https://breeze.example.net/fan/wiki/Luke');
  assert.match(ok.site.label, /\*\.fandom\.com/);
  assert.equal(ok.site.custom, true);
  assert.equal(ok.rule.kind, 'redirect');
  assert.deepEqual(ok.removed, ['utm_source']);
  assert.equal(ok.instance.url, 'https://breeze.example.net/fan');
  assert.equal(ok.instance.custom, true);

  const noAccess = PP.explain(url, s, { permission: false });
  assert.equal(noAccess.verdict, 'blocked');
  assert.deepEqual(noAccess.blockers, ['no access']);

  const off = withRules(rule('*.fandom.com', 'https://breeze.example.net/fan', false));
  const stopped = PP.explain(url, off, { permission: true });
  assert.equal(stopped.verdict, 'blocked');
  assert.deepEqual(stopped.blockers, ['site off']);
  const master = withRules(rule('*.fandom.com'));
  master.extensionEnabled = false;
  assert.deepEqual(PP.explain(url, master, { permission: true }).blockers, ['master off']);

  assert.equal(PP.explain('https://other.example/', s).verdict, 'not handled');
  assert.equal(PP.explain('https://breeze.example.net/fan/wiki/Luke', s).cameFrom, 'fandom.com');
});

test('"open the original" goes back to the source, the host itself for a source with subdomains', () => {
  const s = withRules(rule('fandom.com', 'https://breeze.example.net/fan'), rule('*.wikia.example', 'https://mirror.example.net'));
  assert.equal(PP.originalFor('https://breeze.example.net/fan/wiki/Luke?a=1', s), 'https://fandom.com/wiki/Luke?a=1');
  assert.equal(PP.originalFor('https://breeze.example.net/fan', s), 'https://fandom.com/');
  assert.equal(PP.originalFor('https://breeze.example.net/other', s), null, 'outside the target path');
  assert.equal(PP.originalFor('https://mirror.example.net/page', s), 'https://wikia.example/page');
  assert.equal(PP.originalFor('http://mirror.example.net/page', s), null);
  assert.equal(PP.originalFor('https://unrelated.example/page', s), null);
});

// ---- export and import ----

test('the export carries the rules, and importing it into a clean install brings them back', () => {
  const s = withRules(rule('fandom.com', 'https://breeze.example.net/fan'), rule('*.wikia.example', 'https://mirror.example.net', false));
  const file = PP.exportSettings(s, '1.2.0');
  assert.deepEqual(file.customRules, s.customRules);
  const { settings, report } = PP.importSettings(PP.defaultSettings(), JSON.parse(JSON.stringify(file)));
  assert.deepEqual(settings.customRules, s.customRules);
  assert.deepEqual(report.rulesAdded, ['fandom.com goes to https://breeze.example.net/fan', '*.wikia.example goes to https://mirror.example.net (switched off)']);
  assert.deepEqual(report.rulesChanged, []);
  assert.ok(report.applied.includes('custom redirects'));
});

test('an import lists every rule it adds and every rule it changes', () => {
  const current = withRules(rule('fandom.com', 'https://old.example.net'), rule('keep.example'), rule('flip.example'));
  const file = { app: 'privacy-please', format: 1, customRules: [rule('fandom.com', 'https://new.example.net'), rule('flip.example', 'https://breeze.example.net', false), rule('fresh.example', 'https://other.example.net')] };
  const { settings, report } = PP.importSettings(current, file);
  assert.deepEqual(report.rulesAdded, ['fresh.example goes to https://other.example.net']);
  assert.deepEqual(report.rulesChanged, ['fandom.com goes to https://new.example.net (it went to https://old.example.net)', 'flip.example is switched off']);
  assert.deepEqual(settings.customRules.map((r) => r.source), ['fandom.com', 'keep.example', 'flip.example', 'fresh.example'], 'a rule the file does not name stays');
  assert.equal(settings.customRules[0].target, 'https://new.example.net');
});

test('an import that brings no rule says nothing about rules and leaves them alone', () => {
  const current = withRules(rule('fandom.com'));
  const { settings, report } = PP.importSettings(current, { app: 'privacy-please', format: 1, stripTracking: false });
  assert.deepEqual(report.rulesAdded, []);
  assert.deepEqual(report.rulesChanged, []);
  assert.deepEqual(settings.customRules, current.customRules);
  const file = { app: 'privacy-please', format: 1, customRules: [] };
  assert.deepEqual(PP.importSettings(current, file).settings.customRules, current.customRules, 'an empty list removes nothing: an import adds and changes only');
});

test('an import skips what does not pass the checks, lists why, and applies the rest', () => {
  const current = withRules(rule('a.example', 'https://b.example'));
  const file = {
    app: 'privacy-please', format: 1,
    customRules: [rule('www.youtube.com'), rule('b.example', 'https://a.example'), { source: 'bad name', target: 'https://t.example.net' }, { source: 'c.example', target: 'http://t.example.net' }, 'x', null,
      rule('yewtu.be'), rule('self.example', 'https://self.example/x'), rule('ok.example', 'https://t.example.net')]
  };
  const { settings, report } = PP.importSettings(current, file);
  assert.deepEqual(settings.customRules.map((r) => r.source), ['a.example', 'ok.example']);
  assert.equal(report.skipped.length, 8, JSON.stringify(report.skipped));
  assert.deepEqual(report.rulesAdded, ['ok.example goes to https://t.example.net']);
});

test('an import stops at fifty rules, and says so', () => {
  const file = { app: 'privacy-please', format: 1, customRules: Array.from({ length: 70 }, (_, i) => rule('s' + i + '.example.org')) };
  const { settings, report } = PP.importSettings(PP.defaultSettings(), file);
  assert.equal(settings.customRules.length, 50);
  assert.ok(report.skipped.some((t) => /only the first 50/.test(t)));
  assert.equal(report.rulesAdded.length, 50, 'every rule that was added is listed, none is cut off');
  const full = withRules(...Array.from({ length: 50 }, (_, i) => rule('s' + i + '.example.org')));
  const more = PP.importSettings(full, { app: 'privacy-please', format: 1, customRules: [rule('extra.example.org')] });
  assert.equal(more.settings.customRules.length, 50);
  assert.ok(more.report.skipped.some((t) => /at most 50/.test(t)));
});

test('an import with a list that is not a list, or entries of the wrong kind, changes nothing', () => {
  const current = withRules(rule('fandom.com'));
  for (const bad of ['x', 5, {}, true]) {
    const { settings, report } = PP.importSettings(current, { app: 'privacy-please', format: 1, customRules: bad });
    assert.deepEqual(settings.customRules, current.customRules);
    assert.ok(report.skipped.some((t) => /not a list/.test(t)));
  }
});

test('a file cannot put an instance on a host a rule redirects', () => {
  const current = withRules(rule('fandom.com'));
  const lib = { redlib: ['https://fandom.com', 'https://red.example.org'] };
  const { settings, report } = PP.importSettings(current, lib);
  assert.deepEqual(settings.customRules, current.customRules, 'the rule is not dropped to make room');
  assert.deepEqual(settings.siteSettings['reddit.com'].customInstances, ['https://red.example.org']);
  assert.ok(report.skipped.some((t) => /fandom\.com/.test(t)));
  const own = PP.importSettings(current, { app: 'privacy-please', format: 1, sites: { 'reddit.com': { customInstances: ['https://fandom.com/r'] } } });
  assert.deepEqual(own.settings.siteSettings['reddit.com'].customInstances, []);
});

test('a file that carries a rule and an instance on the same host keeps the instance, lists the rule as skipped', () => {
  const file = { app: 'privacy-please', format: 1, sites: { 'reddit.com': { customInstances: ['https://both.example.org'] } }, customRules: [rule('both.example.org')] };
  const { settings, report } = PP.importSettings(PP.defaultSettings(), file);
  assert.deepEqual(settings.customRules, []);
  assert.deepEqual(settings.siteSettings['reddit.com'].customInstances, ['https://both.example.org']);
  assert.ok(report.skipped.some((t) => /both\.example\.org/.test(t)));
});

test('a file from an older version, with no rules, imports as it did', () => {
  const old = { app: 'privacy-please', format: 1, version: '1.1.1', extensionEnabled: true, stripTracking: false, sites: { 'youtube.com': { enabled: false } } };
  const { settings, report } = PP.importSettings(withRules(rule('fandom.com')), old);
  assert.equal(settings.stripTracking, false);
  assert.equal(settings.siteSettings['youtube.com'].enabled, false);
  assert.deepEqual(settings.customRules.map((r) => r.source), ['fandom.com']);
  assert.ok(!report.applied.includes('custom redirects'));
});
