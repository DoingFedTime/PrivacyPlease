'use strict';
// Runs src/js/background.js against a small stand-in for the browser's extension API, so that what the background does
// with messages, storage and rules can be tested without a browser. `PP_SRC` points at another copy of the sources
// (a folder with core.js, migrate.js and background.js) to run the same test against older code.
//
// The stand-in keeps every storage write and every rule change in order and can delay them, which is how a race between two
// messages is made to happen on purpose.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = process.env.PP_SRC || path.join(__dirname, '..', '..', '..', 'src', 'js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/**
 * options:
 *   platform  'chrome' (declarativeNetRequest) or 'firefox' (webRequest)
 *   local, sync, session  what the storage areas hold when the background starts
 *   storageDelay  milliseconds every storage call takes
 *   ruleDelay     milliseconds every rule change takes
 *   missing   dotted names of API members to leave out, for example 'storage.session' or 'tabs.onRemoved'
 *   granted   host patterns the browser reports as granted
 */
function makeApi(options = {}) {
  const platform = options.platform || 'chrome';
  const storageDelay = options.storageDelay === undefined ? 2 : options.storageDelay;
  const ruleDelay = options.ruleDelay === undefined ? 2 : options.ruleDelay;
  const data = { local: clone(options.local) || {}, sync: clone(options.sync) || {}, session: clone(options.session) || {} };
  const calls = { storageSets: [], ruleChanges: [], listeners: {}, tabUpdates: [], tabCreates: [], permissionRemoves: [], alarmCreates: [] };
  const alarms = {};
  const granted = (options.granted || []).slice();
  const area = (name) => ({
    async get(keys) {
      await wait(storageDelay);
      const list = keys == null ? Object.keys(data[name]) : [].concat(keys);
      const out = {};
      for (const k of list) if (k in data[name]) out[k] = clone(data[name][k]);
      return out;
    },
    async set(obj) {
      await wait(storageDelay);
      calls.storageSets.push({ area: name, keys: Object.keys(obj) });
      Object.assign(data[name], clone(obj));
    },
    async remove(keys) {
      await wait(storageDelay);
      for (const k of [].concat(keys)) delete data[name][k];
    }
  });
  const event = (name) => ({ addListener(fn, ...rest) { (calls.listeners[name] = calls.listeners[name] || []).push({ fn, rest }); } });
  let rules = [];
  let session = [];
  const api = {
    runtime: { id: 'test-id', onInstalled: event('runtime.onInstalled'), onMessage: event('runtime.onMessage'), getManifest: () => ({ version: '1.1.0' }), getURL: (p) => 'chrome-extension://test-id/' + p },
    alarms: {
      onAlarm: event('alarms.onAlarm'),
      async create(name, info) { alarms[name] = info; calls.alarmCreates.push({ name, info }); },
      async get(name) { return alarms[name] || null; },
      async clear(name) { const had = name in alarms; delete alarms[name]; return had; }
    },
    storage: { local: area('local'), sync: area('sync'), session: area('session') },
    permissions: {
      contains: async ({ origins }) => origins.every((o) => granted.includes(o)),
      // what the browser does when asked to take access back: `removeFails` stands for a host the manifest requires
      remove: async ({ origins }) => {
        calls.permissionRemoves.push(origins.slice());
        if (options.removeFails) throw new Error('You cannot remove required permissions.');
        for (const o of origins) { const i = granted.indexOf(o); if (i >= 0) granted.splice(i, 1); }
        return true;
      }
    },
    tabs: { onRemoved: event('tabs.onRemoved'), update: async (id, props) => { calls.tabUpdates.push({ id, props }); }, create: async (props) => { calls.tabCreates.push(props); return { id: 99 }; } }
  };
  if (platform === 'chrome') {
    api.declarativeNetRequest = {
      async getDynamicRules() { return clone(rules); },
      async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
        await wait(ruleDelay);
        const next = rules.filter((r) => !removeRuleIds.includes(r.id));
        for (const r of addRules) {
          if (next.some((x) => x.id === r.id)) throw new Error('Rule with id ' + r.id + ' does not have a unique ID');
          next.push(clone(r));
        }
        rules = next;
        calls.ruleChanges.push(rules.length);
      },
      async updateSessionRules({ removeRuleIds = [], addRules = [] }) {
        session = session.filter((r) => !removeRuleIds.includes(r.id)).concat(clone(addRules));
      },
      async getSessionRules() { return clone(session); }
    };
  } else {
    api.webRequest = { onBeforeRequest: event('webRequest.onBeforeRequest') };
  }
  for (const name of options.missing || []) {
    const parts = name.split('.');
    let node = api;
    for (const p of parts.slice(0, -1)) node = node && node[p];
    if (node) delete node[parts[parts.length - 1]];
  }
  return { api, data, calls, granted, rules: () => clone(rules) };
}

/** Loads core.js, migrate.js and background.js into one context the way the browser does. Returns what the tests need. */
async function load(options = {}) {
  const fake = makeApi(options);
  const errors = [];
  const sandbox = {
    console: { log() {}, warn() {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    setTimeout, clearTimeout, URL, AbortController, TextDecoder, fetch: options.fetch
  };
  sandbox[options.platform === 'firefox' ? 'browser' : 'chrome'] = fake.api;
  vm.createContext(sandbox);
  let thrown = null;
  for (const file of ['core.js', 'migrate.js', 'failover.js', 'probe.js', 'background.js']) {
    try { vm.runInContext(fs.readFileSync(path.join(SRC, file), 'utf8'), sandbox, { filename: file }); } catch (e) { thrown = e; break; }
  }
  const listener = (name) => (fake.calls.listeners[name] || [])[0];
  /** Sends a message the way the popup and the options page do, and resolves with the background's answer. */
  const send = (message, sender) => new Promise((resolve, reject) => {
    const entry = listener('runtime.onMessage');
    if (!entry) return reject(new Error('the background registered no message listener'));
    const keep = entry.fn(message, Object.assign({ id: 'test-id' }, sender), resolve);
    if (keep !== true) reject(new Error('the message listener did not keep the channel open'));
  });
  const bg = Object.assign(fake, { sandbox, errors, thrown, send, listener, PP: sandbox.PP, PPFailover: sandbox.PPFailover });
  // Most tests look at where a redirect goes, so they run with "check before opening" off: a redirect then goes straight to the front end,
  // as it did before that page existed. `hop: true` leaves it on, which is what a new install gets. The switch itself is not counted as a change.
  if (!thrown) {
    const first = await send({ action: 'getSettings' });  // answered once the first start is done
    if (!options.hop && first.ok && first.result.checkFirst) {
      await send({ action: 'saveSettings', data: { checkFirst: false } });
      fake.calls.storageSets.length = 0;
      fake.calls.ruleChanges.length = 0;
      errors.length = 0;
    }
  }
  return bg;
}

/** What the background hands back lives in another realm; this makes it comparable with deepEqual. */
const plain = (v) => clone(v);

module.exports = { load, makeApi, wait, plain };
