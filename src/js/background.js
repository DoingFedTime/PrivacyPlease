/* Privacy Please background script. Same file for both browsers.
 *   Chrome : service worker; keeps the declarativeNetRequest dynamic rules in step with the settings.
 *   Firefox: event page; answers webRequest blocking redirects from the same settings.
 * All redirect decisions live in core.js. */
'use strict';
if (typeof importScripts === 'function' && typeof PP === 'undefined') importScripts('core.js', 'migrate.js', 'failover.js', 'probe.js');

const api = globalThis.browser || globalThis.chrome;
const HAS_DNR = !!(api.declarativeNetRequest && api.declarativeNetRequest.updateDynamicRules);

const KEYS = ['extensionEnabled', 'stripTracking', 'checkFirst', 'dailyCheck', 'siteSettings', 'customRules'];
const NOTICE_KEY = 'updateNotice';
const ACCESS_NOTE_KEY = 'accessNote';  // true after an update from before 1.2: the popup asks once for access to read the front ends' answers
const SEEN_KEY = 'seenVersion';       // the version that last started on this profile; builds before 1.2 do not write it, so its absence next to saved settings means an update
const HEALTH_KEY = 'instanceHealth';   // what the last checks found: instance -> { state, reason, ms, at }. Stays on this device.
const REVISION_KEY = 'frontendRevision'; // the lists of front ends these settings have been brought onto (PPMigrate.FRONTENDS_REVISION)
const PICKS_KEY = 'picks';             // the instance each Random site uses in this browser session (storage.session)
const FRESH_KEY = 'freshOk';           // instance -> time a page opened through it last answered, so that it is not asked again at once (storage.session)
const LAST_DAILY_KEY = 'lastDailyCheck';
const MAX_LINK_LEN = 1048576;         // the longest address the page that opens a front end is given
const DAILY_ALARM = 'ppDailyCheck';
const LEGACY_KEYS = ['redirectSettings', 'extensionEnabled', 'siteSettings'];
let settings = PP.defaultSettings();
let health = {};            // see HEALTH_KEY
let picks = {};             // see PICKS_KEY
let freshOk = {};           // see FRESH_KEY
let active = settings;      // what the rules are built from: `settings`, with each Random site on the instance it drew
let notice = null;          // "what changed" note for people who updated from 1.0.x; null once dismissed
let accessNote = false;     // see ACCESS_NOTE_KEY
let firstRun = false;       // this start is the first one on a profile that has nothing saved: a new install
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
  await api.storage.local.set({ extensionEnabled: next.extensionEnabled, stripTracking: next.stripTracking, checkFirst: next.checkFirst, dailyCheck: next.dailyCheck, siteSettings: next.siteSettings, customRules: next.customRules });
}

/** The page that checks a front end before a tab is sent there, or null when that is switched off. */
function hopPage() {
  return settings.checkFirst ? api.runtime.getURL('html/go.html') : null;
}

/** Makes the browser's redirect rules match `active`. No-op on Firefox, which asks us per request. */
async function applyRules() {
  if (!HAS_DNR) return;
  const wanted = PP.buildDnrRules(active, hopPage());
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
  const stored = await api.storage.local.get(KEYS.concat(NOTICE_KEY, HEALTH_KEY, REVISION_KEY, ACCESS_NOTE_KEY, SEEN_KEY));
  notice = stored[NOTICE_KEY] || null;
  accessNote = stored[ACCESS_NOTE_KEY] === true;
  health = PP.normalizeHealth(stored[HEALTH_KEY]);   // narrowed to the addresses the settings use once they are read, below
  picks = (await sessionGet(PICKS_KEY)) || {};
  freshOk = (await sessionGet(FRESH_KEY)) || {};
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
  // A profile that has settings saved by a build before 1.2 is an update, whatever the browser's install event says (it says "install" for an add-on
  // loaded by hand); one with nothing saved is a new install.
  const hadSettings = !!(stored.siteSettings || stored.extensionEnabled !== undefined || (migrated && migrated.found));
  if (stored[SEEN_KEY] === undefined) {
    if (hadSettings && !accessNote) { accessNote = true; await api.storage.local.set({ [ACCESS_NOTE_KEY]: true }); } else if (!hadSettings) firstRun = true;
  }
  const version = api.runtime.getManifest().version;
  if (stored[SEEN_KEY] !== version) await api.storage.local.set({ [SEEN_KEY]: version });
  health = PP.normalizeHealth(health, Date.now(), PP.knownInstances(settings));
  await settle();
  await syncAlarm();
}).catch((e) => console.error('Privacy Please: startup failed', e));

async function setNotice(next) {
  notice = next;
  if (next) await api.storage.local.set({ [NOTICE_KEY]: next });
  else await api.storage.local.remove(NOTICE_KEY);
}

/** True when `previous` (the version an update came from) is older than 1.2, or cannot be read: those people have never been asked for access to read the front ends' answers. */
function olderThan12(previous) {
  const m = /^(\d+)\.(\d+)/.exec(String(previous || ''));
  return !m || Number(m[1]) < 1 || (Number(m[1]) === 1 && Number(m[2]) < 2);
}

/** Opens the setup page once after a new install. A browser or a window that cannot open it loses nothing: Options has the same buttons. */
async function openSetup() {
  try { await api.tabs.create({ url: api.runtime.getURL('html/welcome.html') }); } catch { /* no tab: the setup is in Options too */ }
}

// People who updated from 1.0.x without ever saving a setting have nothing to migrate; the install event still tells us.
listen('runtime.onInstalled', api.runtime.onInstalled, async (details) => {
  if (details.reason === 'install') {
    await ready;
    if (firstRun) await openSetup();
    return;
  }
  if (details.reason !== 'update') return;
  await ready;
  await exclusive(async () => {
    if (!(migrated && migrated.found)) {
      const next = PPMigrate.updateNotice(null, details.previousVersion, PLATFORM);
      if (next && !notice) await setNotice(next);
    }
    // One note in the popup, with the button, for everybody who updates from before 1.2: the front ends can be told from dead ones only with it.
    if (olderThan12(details.previousVersion) && !accessNote) {
      accessNote = true;
      await api.storage.local.set({ [ACCESS_NOTE_KEY]: true });
    }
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
  return Object.assign(PP.describe(settings, await grantedSites(), { health, inUse: active, grantedRules: await grantedRules() }), { notice, accessNote, readPatterns: PP.instancePatterns() });
}

// "Open the original" for one tab. Firefox decides per request, so it keeps a list of tabs to leave alone and remembers
// the address each tab was sent from. Chrome adds a session rule for the tab (see openOriginal). Both are dropped when
// the tab closes. Kept in storage.session so an unloaded background page does not forget them.
// `skipSites` is the same for the tabs that were sent to the original because no front end worked: only that site is left alone in
// the tab (the others are still redirected), `notes` what the page told the person about such a tab, `on` the instance a tab was
// handed to and `tried` the instances "Try another" has already given up on for it.
const TAB_KEY = 'tabState';
const tabState = { skip: [], originals: {}, skipSites: {}, notes: {}, on: {}, tried: {} };
const tabsLoaded = (async () => {
  const saved = await sessionGet(TAB_KEY);
  if (saved && Array.isArray(saved.skip) && saved.originals && typeof saved.originals === 'object') Object.assign(tabState, saved);
  for (const k of ['skipSites', 'notes', 'on', 'tried']) if (!tabState[k] || typeof tabState[k] !== 'object') tabState[k] = {};
})();
const saveTabs = () => sessionSet(TAB_KEY, tabState);
const SESSION_RULE_BASE = 1000000;
const sessionRuleId = (tabId) => SESSION_RULE_BASE + tabId;
const SITE_RULE_BASE = 3000000;
const siteRuleId = (tabId) => SITE_RULE_BASE + tabId;
const underAny = (host, domains) => domains.some((d) => host === d || host.endsWith('.' + d));

if (!HAS_DNR) {
  listen('webRequest.onBeforeRequest', api.webRequest && api.webRequest.onBeforeRequest,
    async (details) => {
      await ready;
      await tabsLoaded;
      if (tabState.skip.includes(details.tabId)) return {};
      const r = PP.resolve(details.url, active);
      const direct = r.to || (r.cleaned !== details.url ? r.cleaned : null);
      if (!direct) return {};
      const sites = tabState.skipSites[details.tabId];
      if (sites && underAny(new URL(details.url).hostname, sites)) return {};
      if (details.tabId >= 0) { tabState.originals[details.tabId] = details.url; saveTabs(); }
      const hop = r.to ? hopPage() : null;
      return { redirectUrl: hop ? PPFailover.hopUrl(hop, r.cleaned) : direct };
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
  for (const k of ['originals', 'skipSites', 'notes', 'on', 'tried']) delete tabState[k][tabId];
  await saveTabs();
  if (HAS_DNR) { try { await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [sessionRuleId(tabId), siteRuleId(tabId)] }); } catch { /* none */ } }
}
listen('tabs.onRemoved', api.tabs && api.tabs.onRemoved, (tabId) => { releaseTab(tabId); });

/** Where `tabId` came from: what Firefox saw when it redirected the tab, or (Chrome) rebuilt from the tab's address. */
async function originalOf(tabId, url) {
  await ready;
  await tabsLoaded;
  if (!HAS_DNR && tabState.originals[tabId]) return tabState.originals[tabId];
  return typeof url === 'string' ? PP.originalFor(url, settings) : null;
}

/** Leaves the tab alone from now on, until it is closed. */
async function exemptTab(tabId) {
  if (HAS_DNR) {
    await api.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [sessionRuleId(tabId)],
      addRules: [{ id: sessionRuleId(tabId), priority: 1000000, action: { type: 'allow' }, condition: { tabIds: [tabId], resourceTypes: ['main_frame'] } }]
    });
  } else if (!tabState.skip.includes(tabId)) {
    tabState.skip.push(tabId);
    await saveTabs();
  }
}

/** Sends the tab to its original address and leaves that tab alone from now on, until it is closed. */
async function openOriginal(tabId, url) {
  const original = await originalOf(tabId, url);
  if (!original) throw new Error('This tab was not sent here by Privacy Please');
  await exemptTab(tabId);
  await api.tabs.update(tabId, { url: original });
  return original;
}

/**
 * Called by the page that checks a front end when no front end worked: the tab then opens the original. The tab is left alone for
 * the original's own site only, until it closes, so that the address does not go straight back into a redirect; a link to any other
 * listed site in that tab is still redirected. Returns the address to open.
 */
async function openOriginalAfterFailure(tabId, url, note) {
  await tabsLoaded;
  const domains = PPFailover.exemptDomains(url, settings);
  if (!domains.length) throw new Error('Not an address of a site this extension redirects');
  if (HAS_DNR) {
    await api.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [siteRuleId(tabId)],
      addRules: [{ id: siteRuleId(tabId), priority: 1000000, action: { type: 'allow' }, condition: { tabIds: [tabId], requestDomains: domains, resourceTypes: ['main_frame'] } }]
    });
  } else {
    tabState.skipSites[tabId] = domains;
  }
  tabState.notes[tabId] = note;
  delete tabState.on[tabId];
  await saveTabs();
  return url;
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
    report.rules = { expected: PP.buildDnrRules(active, hopPage()).length, held: held.length };
  }
  return report;
}

/**
 * Keeps results, [{ url, state, reason, ms }], in the health memory (`src` says whether a check or a page opened through the instance
 * found them) and lets Auto sites move off an instance that does not serve content. Returns the sites that moved.
 */
async function mergeResults(results, src) {
  return exclusive(async () => {
    const now = Date.now();
    const merged = PP.mergeHealth(health, results, now, src, PP.knownInstances(settings));
    await api.storage.local.set({ [HEALTH_KEY]: merged });
    health = merged;
    const auto = PP.applyAuto(settings, health, now);
    if (auto.switched.length) { await persist(auto.settings); settings = auto.settings; }
    await settle();
    return auto.switched;
  });
}

/** What a check in Options found. Answers with what is known now and which sites moved. */
async function recordHealth(results) {
  const switched = await mergeResults(results, 'check');
  const answer = await view();
  answer.switched = switched;
  return answer;
}

/**
 * An instance that answered just now has not failed any more, even where the browser did not let the extension read what it answered (then
 * there is no result to replace the failure with): its failure is forgotten, so that a back-off does not outlast the outage.
 */
async function forgetFailures(urls) {
  await exclusive(async () => {
    const gone = urls.filter((u) => PP.isFailure(health[u]));
    if (!gone.length) return;
    const next = Object.assign({}, health);
    for (const u of gone) delete next[u];
    await api.storage.local.set({ [HEALTH_KEY]: next });
    health = next;
    await settle();
  });
}

/** Remembers that a page opened through `instance` answered just now, so that it is opened at once for the next few minutes. */
async function markFresh(instances) {
  const now = Date.now();
  for (const url of instances) if (PP.isInstanceAddress(url)) freshOk[url] = now;
  for (const url of Object.keys(freshOk)) if (now - freshOk[url] > PPFailover.LIMITS.freshOkMs) delete freshOk[url];
  await sessionSet(FRESH_KEY, freshOk);
}

/**
 * What the page that opens a front end reports when it is done: the instances it asked, what each answered, and where the tab went.
 * Nothing of it is kept for a private window.
 *   data { results: [{ url, state, reason, ms, auto }], ok: [instance], on: instance, note }
 */
async function recordUse(tab, data) {
  const incognito = !!(tab && tab.incognito);
  const results = Array.isArray(data.results) ? data.results.slice(0, PPFailover.LIMITS.maxTries) : [];
  if (!incognito) {
    if (results.length) await mergeResults(results, 'use');
    // An instance that just failed is not opened at once on the strength of an earlier answer.
    for (const r of results) if (r && PP.isFailure(r)) delete freshOk[r.url];
    const ok = Array.isArray(data.ok) ? data.ok.slice(0, PPFailover.LIMITS.maxTries).filter((u) => PP.isInstanceAddress(u)) : [];
    await forgetFailures(ok.filter((u) => !results.some((r) => r && r.url === u)));
    await markFresh(ok);
  }
  if (tab && Number.isInteger(tab.id) && tab.id >= 0) {
    await tabsLoaded;
    if (typeof data.on === 'string' && PP.isInstanceAddress(data.on)) tabState.on[tab.id] = data.on;
    if (typeof data.note === 'string' && data.note) tabState.notes[tab.id] = PP.cleanText(data.note, 200);
    await saveTabs();
  }
  return { ok: true };
}

/** "Try another" for a tab that is already on a front end: back to the page that checks, which leaves out the instances already given up on. */
async function tryAnother(tabId, url) {
  const original = await originalOf(tabId, url);
  if (!original) throw new Error('This tab was not sent here by Privacy Please');
  await tabsLoaded;
  let here = null;
  try { here = new URL(url).origin; } catch { /* the address is not known: Firefox keeps only where it came from */ }
  const tried = (tabState.tried[tabId] || []).concat([tabState.on[tabId], here].filter((x) => typeof x === 'string' && PP.isInstanceAddress(x)));
  tabState.tried[tabId] = Array.from(new Set(tried)).slice(-12);
  await saveTabs();
  for (const u of tabState.tried[tabId]) delete freshOk[u];   // an instance the person turned down is asked again before it is opened at once
  await sessionSet(FRESH_KEY, freshOk);
  await api.tabs.update(tabId, { url: PPFailover.hopUrl(api.runtime.getURL('html/go.html'), original, tabState.tried[tabId]) });
  return original;
}

// ---- the daily check: opt in, off by default ----

async function syncAlarm() {
  if (!api.alarms || typeof api.alarms.create !== 'function') return;
  try {
    if (settings.dailyCheck && settings.extensionEnabled) {
      // A random first start, so that every copy of the extension does not ask a server at the same minute of the day. A browser may drop
      // alarms when it restarts, so this runs at every start and the first run comes within a couple of hours.
      if (!(await api.alarms.get(DAILY_ALARM))) api.alarms.create(DAILY_ALARM, { delayInMinutes: 10 + Math.floor(Math.random() * 110), periodInMinutes: 24 * 60 });
    } else {
      await api.alarms.clear(DAILY_ALARM);
    }
  } catch { /* no alarms here: the daily check does not run */ }
}

/**
 * At most once a day, and only when the person switched it on: asks each instance of every site that is switched on, among those the
 * browser lets this extension read, for its home page and one sample page, one request a second, with no cookies and nothing about
 * what the person browses. Results are kept as soon as a site is done, so a check that is cut short still leaves what it found.
 */
async function dailyCheck() {
  await ready;
  if (!settings.dailyCheck || !settings.extensionEnabled) return;
  const last = (await api.storage.local.get(LAST_DAILY_KEY))[LAST_DAILY_KEY];
  if (typeof last === 'number' && Date.now() - last < 23 * 3600 * 1000) return;
  await api.storage.local.set({ [LAST_DAILY_KEY]: Date.now() });
  const granted = await grantedSites();
  // Start at a different site each day: a run that the browser cuts short does not always lose the same sites.
  const first = Math.floor(Date.now() / 86400000) % PP.SITES.length;
  for (const site of PP.SITES.slice(first).concat(PP.SITES.slice(0, first))) {
    const cfg = settings.siteSettings[site.key];
    if (!cfg.enabled || (site.optional && !granted.includes(site.key)) || !settings.dailyCheck) continue;
    const results = [];
    for (const url of site.instances.filter((u) => !cfg.deadInstances.includes(u))) {
      let allowed = false;
      try { allowed = await api.permissions.contains({ origins: [url + '/*'] }); } catch { allowed = false; }
      if (allowed) results.push(await PPProbe.probeInstance(site, url));
    }
    // Nothing of a site answering looks like this computer being offline as much as like the instances being gone: it is not written down.
    // Real use records a dead instance the first time a link needs it.
    if (results.length && results.some((r) => r.state !== 'down')) await mergeResults(results, 'check');
  }
}
listen('alarms.onAlarm', api.alarms && api.alarms.onAlarm, (alarm) => { if (alarm.name === DAILY_ALARM) dailyCheck().catch((e) => console.error('Privacy Please: daily check failed', e)); });

listen('runtime.onMessage', api.runtime.onMessage, (message, sender, sendResponse) => {
  if (sender.id !== api.runtime.id || !message) return false;
  (async () => {
    await ready;
    if (message.action === 'getSettings') return await view();
    if (message.action === 'originalFor' || message.action === 'openOriginal' || message.action === 'tryAnother') {
      const { tabId, url } = message.data || {};
      if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Not a tab');
      const address = typeof url === 'string' ? url : undefined;
      if (message.action === 'tryAnother') return { url: await tryAnother(tabId, address) };
      if (message.action === 'openOriginal') return { url: await openOriginal(tabId, address) };
      await tabsLoaded;
      return { url: await originalOf(tabId, address), note: tabState.notes[tabId] || null };
    }
    // The page that checks a front end before a tab is sent there (html/go.html): what to try, what it found, and the way out.
    if (['failoverPlan', 'recordUse', 'openOriginalAfterFailure'].includes(message.action) && sender.frameId > 0) throw new Error('Not from a frame');
    if (message.action === 'failoverPlan') {
      const { url, skip } = message.data || {};
      if (typeof url !== 'string' || url.length > MAX_LINK_LEN) throw new Error('Not an address');
      await tabsLoaded;
      if (sender.tab && Number.isInteger(sender.tab.id) && !(Array.isArray(skip) && skip.length)) { delete tabState.tried[sender.tab.id]; delete tabState.notes[sender.tab.id]; }
      return PPFailover.plan(url, settings, active, health, Date.now(), { fresh: freshOk, skip: Array.isArray(skip) ? skip.filter((x) => typeof x === 'string') : [] });
    }
    if (message.action === 'recordUse') return await recordUse(sender.tab, message.data || {});
    if (message.action === 'openOriginalAfterFailure') {
      if (!sender.tab || !Number.isInteger(sender.tab.id) || sender.tab.id < 0) throw new Error('Not a tab');
      const { url, note } = message.data || {};
      return { url: await openOriginalAfterFailure(sender.tab.id, typeof url === 'string' ? url : '', typeof note === 'string' ? PP.cleanText(note, 200) : '') };
    }
    // What an import would add or change, without applying anything: the Options page shows it and asks first when it brings custom redirects.
    if (message.action === 'previewImport') return { report: PP.importSettings(settings, message.data).report };
    if (message.action === 'exportSettings') return PP.exportSettings(settings, api.runtime.getManifest().version);
    if (message.action === 'dismissNotice') { await exclusive(() => setNotice(null)); return await view(); }
    if (message.action === 'dismissAccessNote') {
      await exclusive(async () => { accessNote = false; await api.storage.local.remove(ACCESS_NOTE_KEY); });
      return await view();
    }
    if (message.action === 'recordHealth') return await recordHealth(message.data);
    if (message.action === 'selfCheck') { const { tabId, url } = message.data || {}; return await selfCheck(tabId, url); }
    if (message.action === 'clearHealth') {
      await exclusive(async () => {
        await api.storage.local.remove(HEALTH_KEY);
        health = {};
        freshOk = {};
        await sessionSet(FRESH_KEY, freshOk);
        await settle();
      });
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
      await syncAlarm();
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
