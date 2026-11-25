/* Privacy Please background script. Same file for both browsers.
 *   Chrome : service worker; keeps the declarativeNetRequest dynamic rules in step with the settings.
 *   Firefox: event page; answers webRequest blocking redirects from the same settings.
 * All redirect decisions live in core.js. */
'use strict';
if (typeof importScripts === 'function' && typeof PP === 'undefined') importScripts('core.js', 'migrate.js');

const api = globalThis.browser || globalThis.chrome;
const HAS_DNR = !!(api.declarativeNetRequest && api.declarativeNetRequest.updateDynamicRules);

const KEYS = ['extensionEnabled', 'stripTracking', 'siteSettings'];
const NOTICE_KEY = 'updateNotice';
const LEGACY_KEYS = ['redirectSettings', 'extensionEnabled', 'siteSettings'];
let settings = PP.defaultSettings();
let notice = null;          // "what changed" note for people who updated from 1.0.x; null once dismissed
let migrated = null;        // result of the one-time migration on this start, if it ran
const PLATFORM = HAS_DNR ? 'chrome' : 'firefox';

/**
 * Every change to the settings (and to the note about an update) runs through this queue, one after the other, in the order
 * the requests arrived. The popup and the Options page never write storage themselves, they send a message, so this one
 * queue is the lock all three share. It is a plain promise chain, so it does not depend on navigator.locks. A task that
 * fails passes its error to the caller and the queue moves on.
 */
let queue = Promise.resolve();
function exclusive(task) {
  const run = queue.then(task);
  queue = run.then(() => {}, () => {});
  return run;
}

async function persist(next) {
  await api.storage.local.set({ extensionEnabled: next.extensionEnabled, stripTracking: next.stripTracking, siteSettings: next.siteSettings });
}

/** Makes the browser's redirect rules match `settings`. No-op on Firefox, which asks us per request. */
async function applyRules() {
  if (!HAS_DNR) return;
  const wanted = PP.buildDnrRules(settings);
  const current = await api.declarativeNetRequest.getDynamicRules();
  if (JSON.stringify(current) === JSON.stringify(wanted)) return;
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: current.map((r) => r.id), addRules: wanted });
}

const ready = exclusive(async () => {
  const stored = await api.storage.local.get(KEYS.concat(NOTICE_KEY));
  notice = stored[NOTICE_KEY] || null;
  if (!stored.siteSettings && stored.extensionEnabled === undefined) {
    // First start of this version. Versions before 1.1 kept their settings in storage.sync (Chrome: extensionEnabled and
    // siteSettings, Firefox: redirectSettings). Take them over once; settings now stay on this device.
    let legacy = {};
    try { legacy = await api.storage.sync.get(LEGACY_KEYS); } catch (e) { legacy = {}; }
    migrated = PPMigrate.fromLegacy(legacy, PLATFORM);
    settings = migrated.found ? migrated.settings : PP.defaultSettings();
    await persist(settings);
    if (migrated.found) await setNotice(PPMigrate.updateNotice(migrated, undefined, PLATFORM));
  } else {
    settings = PP.normalize(stored);
  }
  await applyRules();
}).catch((e) => console.error('Privacy Please: startup failed', e));

async function setNotice(next) {
  notice = next;
  if (next) await api.storage.local.set({ [NOTICE_KEY]: next });
  else await api.storage.local.remove(NOTICE_KEY);
}

// People who updated from 1.0.x without ever saving a setting have nothing to migrate; the install event still tells us.
api.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'update') return;
  await ready;
  await exclusive(async () => {
    if (migrated && migrated.found) return;
    const next = PPMigrate.updateNotice(null, details.previousVersion, PLATFORM);
    if (next && !notice) await setNotice(next);
  });
});

/** Keys of the optional sites the user has granted the browser permission for. */
async function grantedSites() {
  const out = [];
  for (const site of PP.SITES.filter((s) => s.optional)) {
    try { if (await api.permissions.contains({ origins: PP.patternsFor(site) })) out.push(site.key); } catch (e) { /* not granted */ }
  }
  return out;
}

/** What the popup and options page render: the settings, which optional sites are usable, and the note if there is one. */
async function view() {
  return Object.assign(PP.describe(settings, await grantedSites()), { notice });
}

// "Open the original" for one tab. Firefox decides per request, so it keeps a list of tabs to leave alone and remembers
// the address each tab was sent from. Chrome adds a session rule for the tab (see openOriginal). Both are dropped when
// the tab closes. Kept in storage.session so an unloaded background page does not forget them.
const TAB_KEY = 'tabState';
const tabState = { skip: [], originals: {} };
const tabsLoaded = (async () => {
  try {
    const saved = (await api.storage.session.get(TAB_KEY))[TAB_KEY];
    if (saved && Array.isArray(saved.skip) && saved.originals && typeof saved.originals === 'object') Object.assign(tabState, saved);
  } catch (e) { /* no session storage: memory only */ }
})();
const saveTabs = () => api.storage.session.set({ [TAB_KEY]: tabState }).catch(() => {});
const SESSION_RULE_BASE = 1000000;
const sessionRuleId = (tabId) => SESSION_RULE_BASE + tabId;

if (!HAS_DNR) {
  api.webRequest.onBeforeRequest.addListener(
    async (details) => {
      await ready;
      await tabsLoaded;
      if (tabState.skip.includes(details.tabId)) return {};
      const to = PP.computeRedirect(details.url, settings);
      if (!to) return {};
      if (details.tabId >= 0) { tabState.originals[details.tabId] = details.url; saveTabs(); }
      return { redirectUrl: to };
    },
    { urls: PP.matchPatterns(), types: ['main_frame'] },
    ['blocking']
  );
}

async function releaseTab(tabId) {
  await tabsLoaded;
  tabState.skip = tabState.skip.filter((id) => id !== tabId);
  delete tabState.originals[tabId];
  saveTabs();
  if (HAS_DNR) { try { await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [sessionRuleId(tabId)] }); } catch (e) { /* none */ } }
}
api.tabs.onRemoved.addListener((tabId) => { releaseTab(tabId); });

/** Where `tabId` came from: what Firefox saw when it redirected the tab, or (Chrome) rebuilt from the tab's address. */
async function originalOf(tabId, url) {
  await ready;
  await tabsLoaded;
  if (!HAS_DNR && tabState.originals[tabId]) return tabState.originals[tabId];
  return typeof url === 'string' ? PP.originalFor(url, settings) : null;
}

/** Sends the tab to its original address and leaves that tab alone from now on, until it is closed. */
async function openOriginal(tabId, url) {
  const original = await originalOf(tabId, url);
  if (!original) throw new Error('This tab was not sent here by Privacy Please');
  if (HAS_DNR) {
    await api.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [sessionRuleId(tabId)],
      addRules: [{ id: sessionRuleId(tabId), priority: 1000000, action: { type: 'allow' }, condition: { tabIds: [tabId], resourceTypes: ['main_frame'] } }]
    });
  } else if (!tabState.skip.includes(tabId)) {
    tabState.skip.push(tabId);
    saveTabs();
  }
  await api.tabs.update(tabId, { url: original });
  return original;
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== api.runtime.id || !message) return false;
  (async () => {
    await ready;
    if (message.action === 'getSettings') return await view();
    if (message.action === 'originalFor' || message.action === 'openOriginal') {
      const { tabId, url } = message.data || {};
      if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Not a tab');
      const address = typeof url === 'string' ? url : undefined;
      return { url: message.action === 'originalFor' ? await originalOf(tabId, address) : await openOriginal(tabId, address) };
    }
    if (message.action === 'exportSettings') return PP.exportSettings(settings, api.runtime.getManifest().version);
    if (message.action === 'dismissNotice') { await exclusive(() => setNotice(null)); return await view(); }
    if (message.action !== 'saveSettings' && message.action !== 'reset' && message.action !== 'importSettings') throw new Error('Unknown action: ' + message.action);
    // Read, change, store, apply: nothing else may change the settings in between, or its change would be lost.
    const report = await exclusive(async () => {
      let next;
      let found = null;
      if (message.action === 'saveSettings') next = PP.applyChange(settings, message.data);
      else if (message.action === 'reset') next = PP.defaultSettings();
      else ({ settings: next, report: found } = PP.importSettings(settings, message.data));
      // Store first: if that fails (disk full) neither the rules nor what the UI shows change.
      await persist(next);
      settings = next;
      await applyRules();
      return found;
    });
    return report ? Object.assign(await view(), { report }) : await view();
  })().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) })
  );
  return true;
});
