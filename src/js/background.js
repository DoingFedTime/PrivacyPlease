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

const ready = (async () => {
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
})().catch((e) => console.error('Privacy Please: startup failed', e));

async function setNotice(next) {
  notice = next;
  if (next) await api.storage.local.set({ [NOTICE_KEY]: next });
  else await api.storage.local.remove(NOTICE_KEY);
}

// People who updated from 1.0.x without ever saving a setting have nothing to migrate; the install event still tells us.
api.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'update') return;
  await ready;
  if (migrated && migrated.found) return;
  const next = PPMigrate.updateNotice(null, details.previousVersion, PLATFORM);
  if (next && !notice) await setNotice(next);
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

if (!HAS_DNR) {
  api.webRequest.onBeforeRequest.addListener(
    async (details) => {
      await ready;
      const to = PP.computeRedirect(details.url, settings);
      return to ? { redirectUrl: to } : {};
    },
    { urls: PP.matchPatterns(), types: ['main_frame'] },
    ['blocking']
  );
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== api.runtime.id || !message) return false;
  (async () => {
    await ready;
    if (message.action === 'getSettings') return await view();
    if (message.action === 'exportSettings') return PP.exportSettings(settings, api.runtime.getManifest().version);
    if (message.action === 'dismissNotice') { await setNotice(null); return await view(); }
    let next;
    let report = null;
    if (message.action === 'saveSettings') next = PP.applyChange(settings, message.data);
    else if (message.action === 'reset') next = PP.defaultSettings();
    else if (message.action === 'importSettings') ({ settings: next, report } = PP.importSettings(settings, message.data));
    else throw new Error('Unknown action: ' + message.action);
    // Store first: if that fails (disk full) neither the rules nor what the UI shows change.
    await persist(next);
    settings = next;
    await applyRules();
    return report ? Object.assign(await view(), { report }) : await view();
  })().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) })
  );
  return true;
});
