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
const errorBox = document.getElementById('error');
const noticeBox = document.getElementById('notice');

function showStatus(enabled) {
  statusIndicator.classList.toggle('disabled', !enabled);
  statusText.textContent = enabled ? 'Enabled' : 'Disabled';
  sitesList.classList.toggle('off', !enabled);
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

function render(state) {
  showNotice(state.notice);
  masterToggle.checked = state.extensionEnabled;
  stripToggle.checked = state.stripTracking;
  showStatus(state.extensionEnabled);
  sitesList.textContent = '';
  for (const [key, site] of Object.entries(state.sites)) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = site.enabled;
    input.dataset.site = key;
    input.setAttribute('aria-label', site.label + ' to ' + site.frontend);
    const slider = document.createElement('span');
    slider.className = 'slider round';
    label.append(input, slider);
    const name = document.createElement('span');
    name.className = 'site-name';
    name.textContent = site.label;
    const via = document.createElement('span');
    via.className = 'site-via';
    via.textContent = site.needsPermission ? site.frontend + ' (needs permission, see Options)' : site.frontend;
    li.append(label, name, via);
    sitesList.appendChild(li);
  }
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
document.getElementById('notice-dismiss').addEventListener('click', async () => {
  try { render(await send('dismissNotice')); } catch (err) { showError(err); }
});
load();
