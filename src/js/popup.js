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

function showError(err) {
  errorBox.textContent = err ? 'Could not save: ' + err.message : '';
  errorBox.hidden = !err;
}

/** The note about an update from 1.0.x: short here, the full text is in Options. */
function showNotice(notice) {
  noticeBox.hidden = !notice;
  if (!notice) return;
  const n = notice.removed.length;
  document.getElementById('notice-text').textContent = n + (n === 1 ? ' service is' : ' services are') + ' no longer redirected: ' + notice.removed.join(', ') + '.';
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

async function load() {
  try { render(await send('getSettings')); } catch (err) { showError(err); }
}

masterToggle.addEventListener('change', () => change({ extensionEnabled: masterToggle.checked }));
stripToggle.addEventListener('change', () => change({ stripTracking: stripToggle.checked }));
sitesList.addEventListener('change', (e) => {
  if (e.target.matches('input[type="checkbox"]')) change({ sites: { [e.target.dataset.site]: { enabled: e.target.checked } } });
});
document.getElementById('options-btn').addEventListener('click', () => api.runtime.openOptionsPage());
document.getElementById('notice-details').addEventListener('click', () => api.runtime.openOptionsPage());
document.getElementById('notice-dismiss').addEventListener('click', async () => {
  try { render(await send('dismissNotice')); } catch (err) { showError(err); }
});
load();
