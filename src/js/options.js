/* Options page. Edits stay in `state` until Save; Save sends everything in one validated message. */
'use strict';
const api = globalThis.browser || globalThis.chrome;

async function send(action, data) {
  const res = await api.runtime.sendMessage({ action, data });
  if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'No answer from the extension');
  return res.result;
}

const masterToggle = document.getElementById('master-toggle');
const stripToggle = document.getElementById('strip-toggle');
const checkBtn = document.getElementById('check-btn');
const fixBtn = document.getElementById('fix-btn');
const sitesContainer = document.getElementById('sites-container');
const messageBox = document.getElementById('message');
const updateNote = document.getElementById('update-note');
let state = { extensionEnabled: true, stripTracking: true, sites: {} };
const health = {}; // instance URL -> { up, ms } once checked
const CHECK_TIMEOUT_MS = 8000;
const CHECK_PARALLEL = 6;
let messageTimer = null;

function say(text, isError, sticky) {
  messageBox.textContent = text;
  messageBox.className = 'message ' + (isError ? 'error' : 'ok');
  clearTimeout(messageTimer);
  if (!isError && !sticky) messageTimer = setTimeout(() => { messageBox.textContent = ''; messageBox.className = 'message'; }, 3000);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Does the server answer at all? A no-cors fetch needs no host permission; the response is opaque, so only network errors count as down. */
async function ping(base) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), CHECK_TIMEOUT_MS);
  const started = Date.now();
  try {
    await fetch(base + '/', { mode: 'no-cors', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal });
    return { up: true, ms: Date.now() - started };
  } catch (e) {
    return { up: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Redraw, unless the user is typing a custom instance (a redraw would wipe it). */
function renderUnlessTyping() {
  if (!document.querySelector('.custom-input-container[style*="block"]')) render();
}

async function checkAll(urls) {
  const queue = Array.from(new Set(urls));
  checkBtn.disabled = true;
  const workers = Array.from({ length: CHECK_PARALLEL }, async () => {
    while (queue.length) {
      const url = queue.shift();
      health[url] = await ping(url);
      renderUnlessTyping();
    }
  });
  await Promise.all(workers);
  checkBtn.disabled = false;
  renderUnlessTyping();
}

function firstWorking(site) {
  return site.instances.concat(site.customInstances).find((u) => health[u] && health[u].up);
}

function instanceLabel(url) {
  const h = health[url];
  if (!h) return url;
  return url + (h.up ? ' (answers, ' + h.ms + ' ms)' : ' (not answering)');
}

/** "*://*.wikipedia.org/*" -> "wikipedia.org" */
function domainsOf(patterns) {
  return patterns.map((p) => p.replace('*://', '').replace('/*', '').replace(/^\*\./, '')).join(', ');
}

/** Asks the browser for access to an optional site. Runs straight from the click, as browsers require. */
async function requestAccess(site) {
  try {
    const granted = await api.permissions.request({ origins: site.permissionPatterns });
    if (!granted) return say('Access was not granted, so ' + site.label + ' links stay on ' + site.label + '.', true);
    const fresh = await send('getSettings');
    for (const [key, s] of Object.entries(state.sites)) s.needsPermission = fresh.sites[key].needsPermission; // keep unsaved edits
    render();
    say('Access to ' + domainsOf(site.permissionPatterns) + ' granted');
  } catch (err) { say('Could not ask for access: ' + err.message, true); }
}

function siteCard(key, site) {
  const card = el('div', 'site-card');
  card.dataset.site = key;

  const header = el('div', 'site-header');
  const title = el('div', 'site-title', site.label);
  title.appendChild(el('span', 'site-frontend', ' via ' + site.frontend));
  const toggle = el('div', 'toggle-container');
  const switchLabel = el('label', 'switch');
  const input = el('input', 'site-toggle');
  input.type = 'checkbox';
  input.checked = site.enabled;
  input.setAttribute('aria-label', 'Redirect ' + site.label);
  input.addEventListener('change', () => { site.enabled = input.checked; });
  switchLabel.append(input, el('span', 'slider round'));
  toggle.appendChild(switchLabel);
  header.append(title, toggle);

  const body = el('div', 'site-body');
  if (site.needsPermission) {
    const row = el('div', 'permission-row');
    row.appendChild(el('span', 'permission-text', 'Needs your permission to read ' + domainsOf(site.permissionPatterns) + ' addresses. Until you allow it, ' + site.label + ' links open normally.'));
    const allow = el('button', 'allow-btn', 'Allow access');
    allow.type = 'button';
    allow.setAttribute('aria-label', 'Allow access to ' + domainsOf(site.permissionPatterns) + ' for ' + site.label);
    allow.addEventListener('click', () => requestAccess(site));
    row.appendChild(allow);
    body.appendChild(row);
  }
  const selector = el('div', 'instance-selector');
  const label = el('label', '', 'Preferred Instance:');
  const select = el('select', 'instance-select');
  select.id = 'instance-' + key;
  label.htmlFor = select.id;
  for (const url of site.instances) select.appendChild(new Option(instanceLabel(url), url, false, url === site.preferredInstance));
  if (site.customInstances.length) {
    const group = document.createElement('optgroup');
    group.label = 'Custom';
    for (const url of site.customInstances) group.appendChild(new Option(instanceLabel(url), url, false, url === site.preferredInstance));
    select.appendChild(group);
  }
  select.value = site.preferredInstance;
  select.addEventListener('change', () => { site.preferredInstance = select.value; });
  const badge = el('span', 'health-badge');
  const mine = health[site.preferredInstance];
  if (mine) {
    badge.textContent = mine.up ? 'answers' : 'not answering';
    badge.classList.add(mine.up ? 'up' : 'down');
  }
  selector.append(label, select, badge);
  if (mine && !mine.up) {
    const better = firstWorking(site);
    if (better) {
      const use = el('button', 'use-working-btn', 'Use ' + better.replace('https://', ''));
      use.type = 'button';
      use.addEventListener('click', () => { site.preferredInstance = better; render(); say('Switched ' + site.label + ' to ' + better + '. Press Save Settings to keep it.'); });
      selector.appendChild(use);
    }
  }
  body.appendChild(selector);

  const section = el('div', 'custom-instance-section');
  const addCustom = el('button', 'add-custom-btn', '+ Add Custom Instance');
  addCustom.type = 'button';
  const row = el('div', 'custom-input-container');
  row.style.display = 'none';
  const urlInput = el('input', 'custom-instance-input');
  urlInput.type = 'url';
  urlInput.placeholder = 'https://your-instance.example';
  urlInput.setAttribute('aria-label', 'Custom instance address for ' + site.label);
  const add = el('button', 'custom-add-btn', 'Add');
  add.type = 'button';
  const cancel = el('button', 'custom-cancel-btn', 'Cancel');
  cancel.type = 'button';
  row.append(urlInput, add, cancel);
  section.append(addCustom, row);
  body.appendChild(section);

  const closeRow = () => { row.style.display = 'none'; addCustom.style.display = 'block'; urlInput.value = ''; };
  addCustom.addEventListener('click', () => { row.style.display = 'block'; addCustom.style.display = 'none'; urlInput.focus(); });
  cancel.addEventListener('click', closeRow);
  urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } });
  add.addEventListener('click', () => {
    const url = PP.normalizeInstance(urlInput.value);
    if (!url) return say('Enter a full HTTPS address, for example https://your-instance.example', true);
    const owner = PP.loopOwner(url);
    if (owner) return say(PP.loopMessage(url, owner), true);
    if (site.instances.includes(url) || site.customInstances.includes(url)) return say('That instance is already in the list', true);
    site.customInstances.push(url);
    site.preferredInstance = url;
    render();
    say('Added ' + url + '. Press Save Settings to use it.');
  });

  if (site.customInstances.length) {
    const list = el('div', 'custom-instances-list');
    list.appendChild(el('div', 'custom-instances-title', 'Custom Instances:'));
    for (const url of site.customInstances) {
      const item = el('div', 'custom-instance-item');
      item.appendChild(el('span', '', url));
      const remove = el('button', 'remove-custom-btn', '×');
      remove.type = 'button';
      remove.title = 'Remove custom instance';
      remove.setAttribute('aria-label', 'Remove ' + url);
      remove.addEventListener('click', () => {
        site.customInstances = site.customInstances.filter((u) => u !== url);
        if (site.preferredInstance === url) site.preferredInstance = site.instances[0];
        render();
      });
      item.appendChild(remove);
      list.appendChild(item);
    }
    body.appendChild(list);
  }

  card.append(header, body);
  return card;
}

/** The note about an update from 1.0.x. It only reports what changed; nothing in it is a setting. */
function showUpdateNote(notice) {
  updateNote.hidden = !notice;
  if (!notice) return;
  const lines = [];
  const removed = notice.removed || [];
  if (removed.length) {
    let text = 'No longer redirected: ' + removed.join(', ') + '. No working privacy front end could be found for ' + (removed.length === 1 ? 'it' : 'them') + ', so links to ' + (removed.length === 1 ? 'it open' : 'them open') + ' the normal site.';
    if (removed.includes('Facebook')) text += ' The old Facebook redirect only went to its mobile site, which is still Facebook.';
    lines.push(text);
  }
  const replaced = notice.replaced || [];
  if (replaced.length) {
    lines.push('Instances that are no longer offered were replaced: ' + replaced.map((r) => r.label + ': ' + r.from.replace('https://', '') + ' is now ' + r.to.replace('https://', '')).join('; ') + '.');
  }
  if (notice.tracking) lines.push('Tracking parameters (utm_*, fbclid, gclid and similar) are now removed from links that are redirected. You can switch this off under Global Settings.');
  const list = document.getElementById('update-note-list');
  list.textContent = '';
  for (const line of lines) list.appendChild(el('li', '', line));
}

function render() {
  showUpdateNote(state.notice);
  masterToggle.checked = state.extensionEnabled;
  stripToggle.checked = state.stripTracking;
  fixBtn.hidden = !Object.values(state.sites).some((s) => health[s.preferredInstance] && !health[s.preferredInstance].up && firstWorking(s));
  sitesContainer.textContent = '';
  for (const [key, site] of Object.entries(state.sites)) sitesContainer.appendChild(siteCard(key, site));
}

async function load() {
  // Opening this page contacts nobody. Instances are only asked when the user presses "Check instances".
  try { state = await send('getSettings'); render(); } catch (err) { say('Could not load settings: ' + err.message, true); }
}

async function save() {
  const sites = {};
  for (const [key, s] of Object.entries(state.sites)) {
    sites[key] = { enabled: s.enabled, preferredInstance: s.preferredInstance, customInstances: s.customInstances };
  }
  try {
    state = await send('saveSettings', { extensionEnabled: masterToggle.checked, stripTracking: stripToggle.checked, sites });
    render();
    say('Settings saved');
  } catch (err) { say('Could not save: ' + err.message, true); }
}

const MAX_IMPORT_BYTES = 1024 * 1024;

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** The settings as the background has them (not the unsaved edits on this page). */
async function exportFile() {
  try {
    const data = await send('exportSettings');
    download('privacy-please-settings.json', JSON.stringify(data, null, 2) + '\n');
    say('Settings exported');
  } catch (err) { say('Could not export: ' + err.message, true); }
}

function showImportReport(report) {
  const box = document.getElementById('import-report');
  box.textContent = '';
  box.hidden = !report || !report.skipped.length;
  if (box.hidden) return;
  box.appendChild(el('div', '', report.skipped.length + ' entr' + (report.skipped.length === 1 ? 'y was' : 'ies were') + ' skipped:'));
  const list = document.createElement('ul');
  for (const line of report.skipped) list.appendChild(el('li', '', line));
  box.appendChild(list);
}

async function importFile(file) {
  showImportReport(null);
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) return say('That file is too large to be a settings file', true);
  let data;
  try { data = JSON.parse(await file.text()); } catch (err) { return say('That file is not valid JSON', true); }
  try {
    const result = await send('importSettings', data);
    state = result;
    render();
    showImportReport(result.report);
    say('Imported ' + (result.report.applied.length ? result.report.applied.join(', ') : 'nothing') + (result.report.skipped.length ? ', ' + result.report.skipped.length + ' skipped' : ''), false, true);
  } catch (err) { say('Could not import: ' + err.message, true); }
}

async function reset() {
  if (!confirm('Reset every site and instance to the defaults?')) return;
  try { state = await send('reset'); render(); say('Defaults restored'); } catch (err) { say('Could not reset: ' + err.message, true); }
}

masterToggle.addEventListener('change', () => { state.extensionEnabled = masterToggle.checked; });
stripToggle.addEventListener('change', () => { state.stripTracking = stripToggle.checked; });
checkBtn.addEventListener('click', () => {
  say('Checking every instance...');
  checkAll(Object.values(state.sites).flatMap((s) => s.instances.concat(s.customInstances))).then(() => {
    const up = Object.keys(health).filter((u) => health[u].up).length;
    say(up + ' of ' + Object.keys(health).length + ' instances answered', false, true);
  });
});
fixBtn.addEventListener('click', () => {
  let n = 0;
  for (const s of Object.values(state.sites)) {
    const h = health[s.preferredInstance];
    const better = h && !h.up ? firstWorking(s) : null;
    if (better) { s.preferredInstance = better; n++; }
  }
  render();
  say('Switched ' + n + ' site' + (n === 1 ? '' : 's') + '. Press Save Settings to keep the change.');
});
document.getElementById('update-note-dismiss').addEventListener('click', async () => {
  try { state = await send('dismissNotice'); render(); } catch (err) { say('Could not dismiss: ' + err.message, true); }
});
document.getElementById('export-btn').addEventListener('click', exportFile);
document.getElementById('import-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; importFile(f); });
document.getElementById('save-btn').addEventListener('click', save);
document.getElementById('reset-btn').addEventListener('click', reset);
document.getElementById('version').textContent = 'v' + api.runtime.getManifest().version;
load();
