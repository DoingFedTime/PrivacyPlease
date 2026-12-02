/* Popup: master switch plus one switch per supported site. Every change is saved at once. */
'use strict';
const api = globalThis.browser || globalThis.chrome;

async function send(action, data) {
  const res = await api.runtime.sendMessage({ action, data });
  if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'No answer from the extension');
  return res.result;
}

const masterToggle = document.getElementById('master-toggle');
const statusIndicator = document.querySelector('.status-indicator');
const statusText = document.getElementById('status-text');
const stripToggle = document.getElementById('strip-toggle');
const sitesList = document.getElementById('sites-list');
const rulesList = document.getElementById('rules-list');
const rulesBox = document.getElementById('rules-box');
const errorBox = document.getElementById('error');
const noticeBox = document.getElementById('notice');
const accessBox = document.getElementById('access-note');
const accessResult = document.getElementById('access-result');

function showStatus(enabled) {
  statusIndicator.classList.toggle('disabled', !enabled);
  statusText.textContent = enabled ? 'Enabled' : 'Disabled';
  sitesList.classList.toggle('off', !enabled);
  rulesList.classList.toggle('off', !enabled);
}

function showError(err, prefix) {
  errorBox.textContent = err ? (prefix || 'Could not save: ') + err.message : '';
  errorBox.hidden = !err;
}

/** The note about an update from 1.0.x: short here, the full text is in Options. */
function showNotice(notice) {
  noticeBox.hidden = !notice;
  if (!notice) return;
  const parts = ['Privacy Please was updated.'];
  const removed = notice.removed || [];
  if (removed.length) parts.push(removed.length + (removed.length === 1 ? ' service is' : ' services are') + ' no longer redirected: ' + removed.join(', ') + '.');
  if ((notice.replaced || []).length) parts.push(notice.replaced.length + (notice.replaced.length === 1 ? ' instance was' : ' instances were') + ' replaced.');
  if ((notice.switchedOff || []).length) parts.push(notice.switchedOff.join(', ') + (notice.switchedOff.length === 1 ? ' is' : ' are') + ' switched off.');
  if (notice.tracking) parts.push('Tracking cleanup is on.');
  document.getElementById('notice-text').textContent = parts.join(' ');
}

/** One row of a list: a switch, a name and where it goes. `data` is the attribute that says which switch it is. */
function row(data, value, label, ariaLabel, enabled, via) {
  const li = document.createElement('li');
  const switchLabel = document.createElement('label');
  switchLabel.className = 'switch';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = enabled;
  input.dataset[data] = value;
  input.setAttribute('aria-label', ariaLabel);
  const slider = document.createElement('span');
  slider.className = 'slider round';
  switchLabel.append(input, slider);
  const name = document.createElement('span');
  name.className = 'site-name';
  name.textContent = label;
  const where = document.createElement('span');
  where.className = 'site-via';
  where.textContent = via;
  li.append(switchLabel, name, where);
  return li;
}

/** True when the browser has granted access to every one of these match patterns. */
async function allGranted(patterns) {
  try { return await api.permissions.contains({ origins: patterns }); } catch { return false; }
}

/**
 * The one note for people who updated from before 1.2, with the button: reading the answers of the front ends is what lets Privacy Please tell a
 * dead front end from a working one. It is shown until the person answers it or the access is there, and it is gone for good after that.
 */
async function showAccessNote(state) {
  accessResult.hidden = true;
  if (!state.accessNote) { accessBox.hidden = true; return; }
  if (await allGranted(state.readPatterns || [])) {
    accessBox.hidden = true;
    send('dismissAccessNote').catch(() => {});
    return;
  }
  accessBox.hidden = false;
}

function render(state) {
  readPatterns = state.readPatterns || [];
  showNotice(state.notice);
  showAccessNote(state);
  masterToggle.checked = state.extensionEnabled;
  stripToggle.checked = state.stripTracking;
  showStatus(state.extensionEnabled);
  sitesList.textContent = '';
  for (const [key, site] of Object.entries(state.sites)) {
    sitesList.appendChild(row('site', key, site.label, site.label + ' to ' + site.frontend, site.enabled,
      site.needsPermission ? site.frontend + ' (needs permission, see Options)' : site.frontend));
  }
  rulesList.textContent = '';
  for (const rule of state.rules || []) {
    const host = new URL(rule.target).hostname;
    rulesList.appendChild(row('rule', rule.source, rule.source, rule.source + ' to ' + host, rule.enabled, rule.needsPermission ? host + ' (needs permission, see Options)' : host));
  }
  rulesBox.hidden = !(state.rules || []).length;
}

async function change(data) {
  try { render(await send('saveSettings', data)); showError(null); } catch (err) { showError(err); load(); }
}

/**
 * The tab this popup is about: the active tab of the window. The address `?tab=<id>&url=<address>` points the popup at
 * another tab, which is how it is driven from outside a toolbar click.
 */
async function targetTab() {
  const q = new URLSearchParams(location.search);
  if (q.has('tab')) return { id: Number(q.get('tab')), url: q.get('url') || undefined };
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    return tab ? { id: tab.id, url: tab.url } : null;
  } catch { return null; }
}

let openTab = null;
let readPatterns = [];

/** Shows "Open the original" when the tab is on a front end this extension sent it to. */
async function showTab() {
  const box = document.getElementById('tab-box');
  openTab = await targetTab();
  box.hidden = true;
  if (!openTab || !Number.isInteger(openTab.id) || openTab.id < 0) return;
  try {
    const found = await send('originalFor', { tabId: openTab.id, url: openTab.url });
    if (!found.url) return;
    document.getElementById('tab-text').textContent = 'This tab was sent here from ' + new URL(found.url).hostname + '.';
    const note = document.getElementById('tab-note');
    note.textContent = found.note || '';
    note.hidden = !found.note;
    box.hidden = false;
  } catch { /* nothing to offer */ }
}

async function load() {
  try { render(await send('getSettings')); } catch (err) { showError(err); }
  showTab();
}

masterToggle.addEventListener('change', () => change({ extensionEnabled: masterToggle.checked }));
stripToggle.addEventListener('change', () => change({ stripTracking: stripToggle.checked }));
sitesList.addEventListener('change', (e) => {
  if (e.target.matches('input[type="checkbox"]')) change({ sites: { [e.target.dataset.site]: { enabled: e.target.checked } } });
});
rulesList.addEventListener('change', (e) => {
  if (e.target.matches('input[type="checkbox"]')) change({ rules: { enabled: { [e.target.dataset.rule]: e.target.checked } } });
});
/** Opens Options; a browser without runtime.openOptionsPage gets the page in a tab instead. */
async function openOptions() {
  try { await api.runtime.openOptionsPage(); } catch {
    try { await api.tabs.create({ url: api.runtime.getURL('html/options.html') }); } catch (err) { showError(err, 'Could not open Options: '); }
  }
}
document.getElementById('options-btn').addEventListener('click', openOptions);
document.getElementById('open-original').addEventListener('click', async () => {
  try { await send('openOriginal', { tabId: openTab.id, url: openTab.url }); window.close(); } catch (err) { showError(err, 'Could not open the original: '); }
});
document.getElementById('try-another').addEventListener('click', async () => {
  try { await send('tryAnother', { tabId: openTab.id, url: openTab.url }); window.close(); } catch (err) { showError(err, 'Could not try another front end: '); }
});
document.getElementById('selfcheck-btn').addEventListener('click', async () => {
  const q = new URLSearchParams();
  if (openTab && Number.isInteger(openTab.id) && openTab.id >= 0) {
    q.set('tab', String(openTab.id));
    if (openTab.url) q.set('url', openTab.url);
  }
  try {
    await api.tabs.create({ url: api.runtime.getURL('html/selfcheck.html') + (q.toString() ? '?' + q : '') });
    window.close();
  } catch (err) { showError(err, 'Could not open the check: '); }
});
document.getElementById('notice-details').addEventListener('click', openOptions);
// The note is spent when the button is pressed, whatever the browser's answer: a Chrome popup closes while the prompt is up, so the note
// cannot wait for it. Declining leaves everything working as before, and Options has the same button. The request is made in the same turn as the
// click, with nothing awaited before it, because Firefox refuses a request that does not come straight from the click.
document.getElementById('access-allow').addEventListener('click', async () => {
  try {
    if (!navigator.userActivation || !navigator.userActivation.isActive) throw new Error('Access can only be requested from a click');
    const spent = send('dismissAccessNote').catch(() => {});
    const asking = api.permissions.request({ origins: readPatterns });
    await spent;
    const granted = await asking;
    accessResult.textContent = granted ? 'Done. A front end that is down is skipped.' : 'Not allowed. Privacy Please keeps working as before; you can allow this in Options.';
    accessResult.hidden = false;
    document.querySelector('#access-note .notice-actions').hidden = true;
  } catch (err) { showError(err, 'Could not ask: '); }
});
document.getElementById('access-dismiss').addEventListener('click', async () => {
  try { render(await send('dismissAccessNote')); } catch (err) { showError(err); }
});
document.getElementById('notice-dismiss').addEventListener('click', async () => {
  try { render(await send('dismissNotice')); } catch (err) { showError(err); }
});
load();
