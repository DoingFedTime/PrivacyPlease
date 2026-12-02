/* Privacy Please background script. Same file for both browsers.
 *   Chrome : service worker; keeps the declarativeNetRequest dynamic rules in step with the settings.
 *   Firefox: event page; answers webRequest blocking redirects from the same settings.
 * All redirect decisions live in core.js. */
'use strict';
if (typeof importScripts === 'function' && typeof PP === 'undefined') importScripts('core.js', 'migrate.js');

const api = globalThis.browser || globalThis.chrome;
const HAS_DNR = !!(api.declarativeNetRequest && api.declarativeNetRequest.updateDynamicRules);

const KEYS = ['extensionEnabled', 'stripTracking', 'siteSettings', 'customRules'];
const NOTICE_KEY = 'updateNotice';
const HEALTH_KEY = 'instanceHealth';   // what the last checks found: instance -> { state, reason, ms, at }. Stays on this device.
const REVISION_KEY = 'frontendRevision'; // the lists of front ends these settings have been brought onto (PPMigrate.FRONTENDS_REVISION)
const PICKS_KEY = 'picks';             // the instance each Random site uses in this browser session (storage.session)
const LEGACY_KEYS = ['redirectSettings', 'extensionEnabled', 'siteSettings'];
let settings = PP.defaultSettings();
let health = {};            // see HEALTH_KEY
let picks = {};             // see PICKS_KEY
let active = settings;      // what the rules are built from: `settings`, with each Random site on the instance it drew
let notice = null;          // "what changed" note for people who updated from 1.0.x; null once dismissed
let migrated = null;        // result of the one-time migration on this start, if it ran
const PLATFORM = HAS_DNR ? 'chrome' : 'firefox';

// Not every browser has every API: Firefox for Android lacks several that the desktop has. A listener is registered only where
// its event exists, so a missing one cannot throw and stop the registrations after it (the message listener most of all), and
// storage.session, which only keeps small notes for the session, is optional too. What is missing is reported by the self-check.
const unavailable = [];
function listen(name, event, fn, ...rest) {
  if (event && typeof event.addListener === 'function') event.addListener(fn, ...rest);
  else unavailable.push(name);
}
async function sessionGet(key) {
  try { return (await api.storage.session.get(key))[key]; } catch { return undefined; }
}
async function sessionSet(key, value) {
  try { await api.storage.session.set({ [key]: value }); } catch { /* no session storage: kept in memory only */ }
}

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
  await api.storage.local.set({ extensionEnabled: next.extensionEnabled, stripTracking: next.stripTracking, siteSettings: next.siteSettings, customRules: next.customRules });
}

/** Makes the browser's redirect rules match `active`. No-op on Firefox, which asks us per request. */
async function applyRules() {
  if (!HAS_DNR) return;
  const wanted = PP.buildDnrRules(active);
  const current = await api.declarativeNetRequest.getDynamicRules();
  if (JSON.stringify(current) === JSON.stringify(wanted)) return;
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: current.map((r) => r.id), addRules: wanted });
}

/** Works out which instance every Random site uses, then brings the rules in line. Call after anything that changed the settings or the results of a check. */
async function settle() {
  picks = PP.updatePicks(settings, health, picks, Date.now());
  active = PP.withPicks(settings, picks);
  await sessionSet(PICKS_KEY, picks);
  await applyRules();
}

const ready = exclusive(async () => {
  const stored = await api.storage.local.get(KEYS.concat(NOTICE_KEY, HEALTH_KEY, REVISION_KEY));
  notice = stored[NOTICE_KEY] || null;
  health = PP.normalizeHealth(stored[HEALTH_KEY]);
  picks = (await sessionGet(PICKS_KEY)) || {};
  if (!stored.siteSettings && stored.extensionEnabled === undefined) {
    // First start of this version. Versions before 1.1 kept their settings in storage.sync (Chrome: extensionEnabled and
    // siteSettings, Firefox: redirectSettings). Take them over once; settings now stay on this device.
    let legacy = {};
    try { legacy = await api.storage.sync.get(LEGACY_KEYS); } catch { legacy = {}; }
    migrated = PPMigrate.fromLegacy(legacy, PLATFORM);
    settings = migrated.found ? migrated.settings : PP.defaultSettings();
    await persist(settings);
    await api.storage.local.set({ [REVISION_KEY]: PPMigrate.FRONTENDS_REVISION });
    if (migrated.found) await setNotice(PPMigrate.updateNotice(migrated, undefined, PLATFORM));
  } else if (!(stored[REVISION_KEY] >= PPMigrate.FRONTENDS_REVISION)) {
    // Settings of a 1.1.x build that predates the current lists of front ends: once, move the people who were on a default that
    // stopped working, replace instances that are gone and switch off the sites that have no public instance. The number kept
    // in storage makes sure this runs only once, so a switch the person turns on afterwards stays on.
    const refreshed = PPMigrate.refreshFrontends(stored, 'current');
    settings = refreshed.settings;
    await persist(settings);
    await api.storage.local.set({ [REVISION_KEY]: PPMigrate.FRONTENDS_REVISION });
    const next = PPMigrate.refreshNotice(notice, refreshed);
    if (next !== notice) await setNotice(next);
  } else {
    settings = PP.normalize(stored);
  }
  await settle();
}).catch((e) => console.error('Privacy Please: startup failed', e));

async function setNotice(next) {
  notice = next;
  if (next) await api.storage.local.set({ [NOTICE_KEY]: next });
  else await api.storage.local.remove(NOTICE_KEY);
}

// People who updated from 1.0.x without ever saving a setting have nothing to migrate; the install event still tells us.
listen('runtime.onInstalled', api.runtime.onInstalled, async (details) => {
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
    try { if (await api.permissions.contains({ origins: PP.patternsFor(site) })) out.push(site.key); } catch { /* not granted */ }
  }
  return out;
}

/** Sources of the custom redirects the browser has granted access to. */
async function grantedRules() {
  const out = [];
  for (const rule of settings.customRules) {
    try { if (await api.permissions.contains({ origins: PP.patternsOfRule(rule) })) out.push(rule.source); } catch { /* not granted */ }
  }
  return out;
}

/**
 * Gives back the access a removed rule held, unless another rule still needs the same pattern. The browser refuses to take back
 * a host the manifest requires and has nothing to take for one that was never granted; neither is a failure of the change.
 */
async function releaseAccess(before, after) {
  const kept = new Set(after.customRules.flatMap((r) => PP.patternsOfRule(r)));
  const gone = before.customRules.filter((r) => !after.customRules.some((a) => a.source === r.source)).flatMap((r) => PP.patternsOfRule(r)).filter((p) => !kept.has(p));
  if (!gone.length || !api.permissions || typeof api.permissions.remove !== 'function') return;
  try { await api.permissions.remove({ origins: Array.from(new Set(gone)) }); } catch { /* see above */ }
}

/** What the popup and options page render: the settings, which optional sites are usable, and the note if there is one. */
async function view() {
  return Object.assign(PP.describe(settings, await grantedSites(), { health, inUse: active, grantedRules: await grantedRules() }), { notice });
}

// "Open the original" for one tab. Firefox decides per request, so it keeps a list of tabs to leave alone and remembers
// the address each tab was sent from. Chrome adds a session rule for the tab (see openOriginal). Both are dropped when
// the tab closes. Kept in storage.session so an unloaded background page does not forget them.
const TAB_KEY = 'tabState';
const tabState = { skip: [], originals: {} };
const tabsLoaded = (async () => {
  const saved = await sessionGet(TAB_KEY);
  if (saved && Array.isArray(saved.skip) && saved.originals && typeof saved.originals === 'object') Object.assign(tabState, saved);
})();
const saveTabs = () => sessionSet(TAB_KEY, tabState);
const SESSION_RULE_BASE = 1000000;
const sessionRuleId = (tabId) => SESSION_RULE_BASE + tabId;

if (!HAS_DNR) {
  listen('webRequest.onBeforeRequest', api.webRequest && api.webRequest.onBeforeRequest,
    async (details) => {
      await ready;
      await tabsLoaded;
      if (tabState.skip.includes(details.tabId)) return {};
      const to = PP.computeRedirect(details.url, active);
      if (!to) return {};
      if (details.tabId >= 0) { tabState.originals[details.tabId] = details.url; saveTabs(); }
      return { redirectUrl: to };
    },
    // Every web address, because a custom redirect can be for any site the user names. The browser hands this listener only the
    // requests of hosts the extension has access to (the sites of the table that are not optional, and whatever the user granted),
    // and the handler answers only for what the settings say, so a site without access is never seen.
    { urls: ['*://*/*'], types: ['main_frame'] },
    ['blocking']
  );
}

async function releaseTab(tabId) {
  await tabsLoaded;
  tabState.skip = tabState.skip.filter((id) => id !== tabId);
  delete tabState.originals[tabId];
  saveTabs();
  if (HAS_DNR) { try { await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [sessionRuleId(tabId)] }); } catch { /* none */ } }
}
listen('tabs.onRemoved', api.tabs && api.tabs.onRemoved, (tabId) => { releaseTab(tabId); });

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

/**
 * What the self-check page shows for one address: the explanation from the settings, plus what only the browser can say here,
 * whether it gives this extension access to the site, whether it holds the rules we gave it, and what happened to this tab.
 */
async function selfCheck(tabId, url) {
  if (typeof url !== 'string' || url.length > 4096) throw new Error('Not an address');
  let origins = null;
  try {
    const host = new URL(url).hostname;
    const site = PP.siteForHost(host);
    const rule = site ? null : PP.ruleForHost(settings, host);
    origins = site ? PP.patternsFor(site) : rule ? PP.patternsOfRule(rule) : null;
  } catch { /* explain says it is not an address */ }
  let permission = null;
  if (origins) { try { permission = await api.permissions.contains({ origins }); } catch { permission = null; } }
  const report = PP.explain(url, settings, { active, permission, health, now: Date.now() });
  report.permission = permission;
  report.engine = PLATFORM;
  report.unavailable = unavailable.slice();
  report.tab = null;
  if (Number.isInteger(tabId) && tabId >= 0) {
    await tabsLoaded;
    let skipped = tabState.skip.includes(tabId);
    if (HAS_DNR) {
      try { skipped = (await api.declarativeNetRequest.getSessionRules()).some((r) => r.id === sessionRuleId(tabId)); } catch { /* keep what we know */ }
    }
    const from = await originalOf(tabId, url);
    report.tab = { skipped, cameFrom: from ? new URL(from).hostname : null };
  }
  if (HAS_DNR) {
    const held = await api.declarativeNetRequest.getDynamicRules();
    report.rules = { expected: PP.buildDnrRules(active).length, held: held.length };
  }
  return report;
}

/**
 * Stores the results of a check, [{ url, state, reason, ms }], and lets Auto sites move off an instance that does not serve
 * content. Answers with what is known now and which sites moved.
 */
async function recordHealth(results) {
  const switched = await exclusive(async () => {
    const now = Date.now();
    const merged = PP.mergeHealth(health, results, now);
    await api.storage.local.set({ [HEALTH_KEY]: merged });
    health = merged;
    const auto = PP.applyAuto(settings, health, now);
    if (auto.switched.length) { await persist(auto.settings); settings = auto.settings; }
    await settle();
    return auto.switched;
  });
  const answer = await view();
  answer.switched = switched;
  return answer;
}

listen('runtime.onMessage', api.runtime.onMessage, (message, sender, sendResponse) => {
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
    // What an import would add or change, without applying anything: the Options page shows it and asks first when it brings custom redirects.
    if (message.action === 'previewImport') return { report: PP.importSettings(settings, message.data).report };
    if (message.action === 'exportSettings') return PP.exportSettings(settings, api.runtime.getManifest().version);
    if (message.action === 'dismissNotice') { await exclusive(() => setNotice(null)); return await view(); }
    if (message.action === 'recordHealth') return await recordHealth(message.data);
    if (message.action === 'selfCheck') { const { tabId, url } = message.data || {}; return await selfCheck(tabId, url); }
    if (message.action === 'clearHealth') {
      await exclusive(async () => { await api.storage.local.remove(HEALTH_KEY); health = {}; await settle(); });
      return await view();
    }
    if (message.action !== 'saveSettings' && message.action !== 'reset' && message.action !== 'importSettings') throw new Error('Unknown action: ' + message.action);
    // Read, change, store, apply: nothing else may change the settings in between, or its change would be lost.
    const done = await exclusive(async () => {
      const before = settings;
      let next;
      let report = null;
      if (message.action === 'saveSettings') next = PP.applyChange(settings, message.data);
      else if (message.action === 'reset') next = PP.defaultSettings();
      else ({ settings: next, report } = PP.importSettings(settings, message.data));
      // A site on Auto that is on an instance the last check found wanting moves at once, not at the next check.
      const auto = PP.applyAuto(next, health, Date.now());
      // Store first: if that fails (disk full) neither the rules nor what the UI shows change.
      await persist(auto.settings);
      settings = auto.settings;
      await settle();
      await releaseAccess(before, settings);
      return { report, switched: auto.switched };
    });
    const answer = await view();
    if (done.switched.length) answer.switched = done.switched;
    return done.report ? Object.assign(answer, { report: done.report }) : answer;
  })().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) })
  );
  return true;
});
