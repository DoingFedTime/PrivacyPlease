'use strict';
// The page that checks a front end (src/js/go.js) run against a stand-in for the page and the extension API: every state in which it cannot
// do its job must still give the person a way out. The browser suites run the states a browser can reach (no address, a hostile address, a
// frame); the ones that need the background to fail are only reachable here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PP = require('../../src/js/core.js');
const PPFailover = require('../../src/js/failover.js');

const SOURCE = fs.readFileSync(process.env.GO_JS || path.join(__dirname, '..', '..', 'src', 'js', 'go.js'), 'utf8');
const IDS = ['headline', 'detail', 'bar', 'actions', 'problem', 'another', 'original', 'exits', 'exit-original', 'exit-back', 'exit-new'];
// the wait before the tab moves by itself (LEAVE_MS in go.js); no other timer of the page has this length
const LEAVE_MS = Number((/const LEAVE_MS = (\d+);/.exec(SOURCE) || [0, 3500])[1]);
const VIDEO = 'https://www.youtube.com/watch?v=abc123';

function page(search, opts = {}) {
  const els = {};
  for (const id of IDS) {
    els[id] = { textContent: '', hidden: false, href: '', dataset: {}, listeners: {}, focus() {}, addEventListener(t, fn) { this.listeners[t] = fn; } };
  }
  const timers = [];
  const calls = { replace: [], messages: [], tabs: [], back: 0 };
  const store = opts.store || {};
  const api = {
    runtime: { sendMessage: async (m) => { calls.messages.push(m.action); return opts.answer(m); } },
    tabs: { create: async (o) => { calls.tabs.push(o); } },
    permissions: { contains: async () => false }
  };
  const ctx = vm.createContext({
    browser: api, PP, PPFailover, PPProbe: { fetchPage: async () => ({ error: 'no connection' }), reach: async () => ({ error: 'no connection' }) },
    document: { getElementById: (id) => els[id], body: { dataset: {} }, title: '' },
    location: { search, hash: opts.hash || '', replace: (u) => calls.replace.push(u) },
    sessionStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    history: { length: opts.history === undefined ? 3 : opts.history, back: () => { calls.back++; } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
    AbortController, URL, Date, JSON, Promise, console, Math, Array, Object, Set, Error
  });
  ctx.window = opts.framed ? { top: {} } : ctx;
  if (!opts.framed) ctx.window.top = ctx;
  return { els, calls, timers, ctx, store };
}

async function settle(p) {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  return p;
}

async function open(search, opts) {
  const p = page(search, opts);
  vm.runInContext(SOURCE, p.ctx);
  await settle();
  return p;
}

const hop = (address) => '?o=' + address;
const planFor = (address) => ({ ok: true, result: { site: { key: 'youtube.com', label: 'YouTube', frontend: 'Invidious', custom: false }, original: address, candidates: [{ instance: 'https://inv.example', to: 'https://inv.example/watch', fresh: false, late: false }], left: [] } });

function assertWayOut(p, { original, auto }) {
  assert.equal(p.els.problem.hidden, false, 'the message is shown');
  assert.equal(p.els.exits.hidden, false, 'and so are the ways out');
  if (original) {
    assert.equal(p.els['exit-original'].hidden, false, 'the link to the original is there at once');
    assert.equal(p.els['exit-original'].href, original);
    assert.match(p.els['exit-original'].textContent, /Open the original now/);
    if (auto) {
      const moves = p.timers.filter((t) => t.ms === LEAVE_MS);
      assert.equal(moves.length, 1, 'one timer for the move');
      assert.ok(LEAVE_MS <= 5000, 'a short wait');
      moves[0].fn();
      assert.deepEqual(p.calls.replace, [original], 'the tab goes to the original by itself');
    } else {
      assert.deepEqual(p.timers.filter((t) => t.ms === LEAVE_MS), [], 'no move by itself');
      assert.equal(p.els['exit-back'].hidden, false, 'the previous page is offered instead');
    }
  } else {
    assert.equal(p.els['exit-original'].hidden, true, 'no original is offered when it is not known');
    assert.equal(p.els['exit-back'].hidden, false, 'the previous page is');
    assert.equal(p.els['exit-new'].hidden, false, 'and a new tab is');
    assert.match(p.els.problem.textContent, /does not know where this link was meant to go/, 'and the message says why');
    assert.deepEqual(p.timers.filter((t) => t.ms === LEAVE_MS), [], 'nothing moves by itself');
    assert.deepEqual(p.calls.replace, []);
  }
}

test('opened with no address: the previous page and a new tab, and the reason', async () => {
  const p = await open('', { answer: () => { throw new Error('not asked'); } });
  assertWayOut(p, { original: null });
});

test('opened with an address that is not one of a listed site (a hostile link): nothing is opened, the way out is the previous page or a new tab', async () => {
  for (const bad of ['https://example.org/', 'javascript:alert(1)', 'file:///etc/passwd', 'chrome-extension://abc/x.html', 'https://www.youtube.com.evil.example/']) {
    const p = await open(hop(bad), { answer: async () => ({ ok: true, result: null }) });
    assertWayOut(p, { original: null });
  }
});

test('framed in another page: it says so and offers a new tab, and sends nothing anywhere', async () => {
  const p = await open(hop(VIDEO), { framed: true, answer: () => { throw new Error('not asked'); } });
  assertWayOut(p, { original: null });
  assert.deepEqual(p.calls.messages, []);
});

test('the background cannot answer: the link to the original is on the screen at once and the tab goes there by itself', async () => {
  for (const answer of [async () => { throw new Error('Could not establish connection. Receiving end does not exist.'); }, async () => ({ ok: false, error: 'storage failed' }), async () => undefined]) {
    const p = await open(hop(VIDEO), { answer, hash: '#t=30' });
    assertWayOut(p, { original: VIDEO + '#t=30', auto: true });
    assert.match(p.els.problem.textContent, /could not look up/);
  }
});

test('the background cannot answer and the address is not a listed site: no original is offered', async () => {
  const p = await open(hop('https://example.org/x'), { answer: async () => ({ ok: false, error: 'storage failed' }) });
  assertWayOut(p, { original: null });
});

test('the background says it does not redirect the address (a listed one, a rule removed meanwhile): the link and the move are the same', async () => {
  const p = await open(hop(VIDEO), { answer: async () => ({ ok: true, result: null }) });
  assertWayOut(p, { original: VIDEO, auto: true });
});

test('the original cannot be marked as left alone: the page still goes there, and says why', async () => {
  const p = await open(hop(VIDEO), { answer: async (m) => (m.action === 'failoverPlan' ? planFor(VIDEO) : m.action === 'recordUse' ? { ok: true, result: { ok: true } } : { ok: false, error: 'rules could not be written' }) });
  // the front end does not answer in the stand-in, so the page ends here: wait out its pause before the move
  for (let i = 0; i < 6 && !p.els.problem.textContent; i++) { p.timers.splice(0).forEach((t) => t.fn()); await settle(); }
  assert.match(p.els.problem.textContent, /Could not open www\.youtube\.com from here/);
  assertWayOut(p, { original: VIDEO, auto: true });
});

test('a page that throws: the way out is the same', async () => {
  const p = await open(hop(VIDEO), { answer: async (m) => { if (m.action === 'failoverPlan') return { ok: true, result: { candidates: null, original: VIDEO, site: {} } }; return { ok: true, result: {} }; } });
  assert.match(p.els.problem.textContent, /Something went wrong/);
  assertWayOut(p, { original: VIDEO, auto: true });
});

test('when the browser sends the tab straight back here, it is not sent again by itself, and the previous page is offered with the link', async () => {
  const store = {};
  const first = await open(hop(VIDEO), { store, answer: async () => ({ ok: false, error: 'storage failed' }) });
  assertWayOut(first, { original: VIDEO, auto: true });
  const second = await open(hop(VIDEO), { store, answer: async () => ({ ok: false, error: 'storage failed' }) });
  assertWayOut(second, { original: VIDEO, auto: false });
  assert.match(second.els.problem.textContent, /not opened again by itself/);
});

test('the buttons: back goes back, and with no earlier page, or for a new tab, a tab is opened', async () => {
  const p = await open('', { answer: () => { throw new Error('x'); } });
  p.els['exit-back'].onclick();
  assert.equal(p.calls.back, 1);
  p.els['exit-new'].onclick();
  assert.equal(JSON.stringify(p.calls.tabs), '[{}]');
  const q = await open('', { history: 1, answer: () => { throw new Error('x'); } });
  q.els['exit-back'].onclick();
  assert.equal(q.calls.back, 0);
  assert.equal(JSON.stringify(q.calls.tabs), '[{}]', 'with nothing to go back to, a new tab opens');
});

test('an address that is too long to be a link a person opened is not passed on', async () => {
  const long = VIDEO + '&x=' + 'a'.repeat(70000);
  const p = await open(hop(long), { answer: async () => ({ ok: false, error: 'Not an address' }) });
  assertWayOut(p, { original: null });
});
