/* Options page. Edits stay in `state` until Save; Save sends what was changed, in one validated message. */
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
const stopBtn = document.getElementById('check-stop');
const forgetBtn = document.getElementById('forget-btn');
const fixBtn = document.getElementById('fix-btn');
const sitesContainer = document.getElementById('sites-container');
const rulesList = document.getElementById('rules-list');
const rulesEmpty = document.getElementById('rules-empty');
const ruleSource = document.getElementById('rule-source');
const ruleTarget = document.getElementById('rule-target');
const messageBox = document.getElementById('message');
const updateNote = document.getElementById('update-note');
let state = { extensionEnabled: true, stripTracking: true, sites: {}, rules: [], health: {} };
// What the background held when this page last heard from it. Save sends the difference between `state` and this and nothing
// else, so a switch someone else changed since (the popup, another Options tab) is not put back to what this page showed.
let saved = snapshot(state);
const CHECK_TIMEOUT_MS = 10000;
const CHECK_MAX_BYTES = 262144;
const MODE_TEXT = { fixed: 'Fixed', auto: 'Auto', random: 'Random' };
const STATE_TEXT = { content: 'serves content', challenge: 'needs a browser check', redirects: 'answers with a redirect', down: 'down' };
let messageTimer = null;
let running = null; // { stop } while a check is under way
const deadOpen = new Set(); // sites whose list of dead instances is open

const SITE_VALUES = ['enabled', 'mode', 'preferredInstance'];
const SITE_LISTS = ['customInstances', 'deadInstances'];

/** The part of a view of the settings that Save can change, copied. */
function snapshot(view) {
  const sites = {};
  for (const [key, s] of Object.entries(view.sites)) {
    sites[key] = { enabled: s.enabled, mode: s.mode, preferredInstance: s.preferredInstance, customInstances: s.customInstances.slice(), deadInstances: s.deadInstances.slice() };
  }
  return { extensionEnabled: view.extensionEnabled, stripTracking: view.stripTracking, sites, rules: ruleSwitches(view.rules) };
}

/** { source: on or off } for a list of custom redirects. */
function ruleSwitches(rules) {
  const out = {};
  for (const r of rules || []) out[r.source] = r.enabled;
  return out;
}

/** Takes what the background says as both what this page shows and what it last knew. */
function adopt(view) {
  state = view;
  if (!state.rules) state.rules = [];
  saved = snapshot(view);
}

/** What this page changed since it last heard from the background, in the shape `saveSettings` takes. */
function pendingChange() {
  const change = { sites: {} };
  if (state.extensionEnabled !== saved.extensionEnabled) change.extensionEnabled = state.extensionEnabled;
  if (state.stripTracking !== saved.stripTracking) change.stripTracking = state.stripTracking;
  for (const [key, site] of Object.entries(state.sites)) {
    const was = saved.sites[key] || {};
    const part = {};
    for (const field of SITE_VALUES) if (site[field] !== was[field]) part[field] = site[field];
    for (const field of SITE_LISTS) if (JSON.stringify(site[field]) !== JSON.stringify(was[field])) part[field] = site[field];
    if (Object.keys(part).length) change.sites[key] = part;
  }
  // The switch of a custom redirect is saved like the switch of a site. Adding and removing a redirect do not wait for Save.
  const flipped = {};
  for (const r of state.rules) if (saved.rules[r.source] !== undefined && saved.rules[r.source] !== r.enabled) flipped[r.source] = r.enabled;
  if (Object.keys(flipped).length) change.rules = { enabled: flipped };
  return change;
}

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

/** Redraw, unless the user is typing a custom instance (a redraw would wipe it). */
function renderUnlessTyping() {
  if (!document.querySelector('.custom-input-container[style*="block"]')) render();
}

/**
 * Asks the browser for access to some hosts. Only ever called from a click: the browser requires that, and a request that
 * nobody clicked for would be a request the user could not explain. Where the page can tell it was not started by the user it
 * refuses without asking.
 */
async function askPermission(origins) {
  if (!navigator.userActivation || !navigator.userActivation.isActive) throw new Error('Access can only be requested from a click');
  if (!api.permissions || typeof api.permissions.request !== 'function') throw new Error('This browser has no way to ask for access');
  return api.permissions.request({ origins });
}

const healthOf = (url) => state.health[url] || null;
const isUp = (url) => PP.rankOf(healthOf(url), Date.now()) === 0;

function ago(at) {
  const days = Math.floor((Date.now() - at) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago';
}

function stateText(url) {
  const h = healthOf(url);
  if (!h) return '';
  if (PP.rankOf(h, Date.now()) === null) return 'last checked ' + ago(h.at) + ', too old to rely on';
  return STATE_TEXT[h.state] + ', checked ' + ago(h.at);
}

function firstWorking(site) {
  return site.instances.concat(site.customInstances).find((u) => isUp(u) && !site.deadInstances.includes(u));
}

function instanceLabel(url) {
  const text = stateText(url);
  return text ? url + ' (' + text + ')' : url;
}

/** One request a second, however many checks run: the next request waits until a second has passed since the last one started. */
let lastRequestAt = 0;
async function pace() {
  const wait = lastRequestAt + PP.CHECK_GAP_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAt = Date.now();
}

/** Reads at most CHECK_MAX_BYTES of an answer. */
async function readLimited(res) {
  const reader = res.body ? res.body.getReader() : null;
  const chunks = [];
  let bytes = 0;
  while (reader && bytes < CHECK_MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.length;
  }
  if (reader) reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(bytes, CHECK_MAX_BYTES));
  let at = 0;
  for (const c of chunks) { const part = c.subarray(0, all.length - at); all.set(part, at); at += part.length; if (at >= all.length) break; }
  return { bytes: all.length, body: new TextDecoder('utf-8').decode(all) };
}

/**
 * One plain GET with no cookies and no referrer. Resolves with what came back, or { error }; never throws.
 * A redirect is not followed: the browser would send the request to whatever server the instance names, which is not a
 * server the user chose to check and may not be one this page has access to. The browser does not say where a redirect
 * goes (the answer is "opaque"), so an instance that answers with one is reported as such, whichever server it names. That is its own
 * result (`redirect`, class "redirects"): the instance may be fine, so it is not called down.
 */
async function fetchPage(url) {
  await pace();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), CHECK_TIMEOUT_MS);
  const started = Date.now();
  try {
    const res = await fetch(url, { redirect: 'manual', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal, headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' } });
    if (res.type === 'opaqueredirect') return { redirect: 'answers with a redirect, which the check does not follow', ms: Date.now() - started };
    if (!res.url.startsWith('https://')) return { error: 'answered from an address that is not https', ms: Date.now() - started };
    const page = await readLimited(res);
    return { status: res.status, finalUrl: res.url, bytes: page.bytes, body: page.body, ms: Date.now() - started };
  } catch (e) {
    return { error: e && e.name === 'AbortError' ? 'no answer within ' + CHECK_TIMEOUT_MS / 1000 + ' seconds' : 'no readable answer (no connection or a certificate problem)', ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/** The home page, then (when that serves content) one page of the kind the site sends people to. At most two requests. */
async function probeInstance(site, base) {
  const host = new URL(base).hostname;
  const rootRes = await fetchPage(base + '/');
  const root = PP.classifyProbe(rootRes, host);
  const sample = site.sample && root.class === 'content' ? PP.classifyProbe(await fetchPage(base + site.sample), host) : null;
  const verdict = PP.healthOf(root, sample);
  return { url: base, state: verdict.state, reason: verdict.reason, ms: rootRes.ms };
}

function setChecking(on) {
  for (const b of document.querySelectorAll('#check-btn, .check-site-btn')) b.disabled = on;
  stopBtn.hidden = !on;
}

/**
 * Checks the built-in instances of the given sites. Runs from a click: the browser is asked for access to just those servers
 * first (a refusal ends it, nothing is contacted), then every instance is asked for its home page and one sample page, a second
 * apart. The results go to the background, which keeps them on this device and lets Auto sites move.
 */
async function runCheck(keys) {
  if (running) return;
  const origins = Array.from(new Set(keys.flatMap((k) => state.sites[k].checkPatterns)));
  let granted;
  try { granted = await askPermission(origins); } catch (err) { return say('Could not ask for access: ' + err.message, true); }
  if (!granted) return say('Access was not granted, so nothing was checked and no server was contacted.', true);
  running = { stop: false };
  setChecking(true);
  const asked = (key) => state.sites[key].instances.filter((u) => !state.sites[key].deadInstances.includes(u));
  const total = new Set(keys.flatMap(asked)).size;
  const done = new Set();
  const found = { content: 0, challenge: 0, redirects: 0, down: 0 };
  const moves = [];
  let summary = '';
  let failed = false;
  try {
    for (const key of keys) {
      const site = PP.SITES.find((s) => s.key === key);
      const batch = [];
      for (const url of asked(key)) {
        if (running.stop || done.has(url)) continue;
        say('Checking ' + site.label + ': ' + url.replace('https://', '') + ' (' + (done.size + 1) + ' of ' + total + ')...', false, true);
        const result = await probeInstance(site, url);
        done.add(url);
        found[result.state]++;
        batch.push(result);
      }
      if (!batch.length) continue;
      const answer = await send('recordHealth', batch);
      state.health = answer.health;
      for (const m of answer.switched || []) {
        moves.push(m.label + ' moved from ' + m.from.replace('https://', '') + ' to ' + m.to.replace('https://', ''));
        // The background moved the stored choice, so the baseline moves with it; the page follows unless the user chose another meanwhile.
        if (saved.sites[m.key] && saved.sites[m.key].preferredInstance === m.from) saved.sites[m.key].preferredInstance = m.to;
        if (state.sites[m.key] && state.sites[m.key].preferredInstance === m.from) state.sites[m.key].preferredInstance = m.to;
      }
      renderUnlessTyping();
    }
    summary = (running.stop ? 'Stopped. ' : '') + 'Checked ' + done.size + ' instances: ' + found.content + ' serve content, ' + found.challenge + ' need a browser check, ' +
      (found.redirects ? found.redirects + ' answer with a redirect, ' : '') + found.down + ' down.' +
      (moves.length ? ' Auto: ' + moves.join('; ') + '.' : '');
  } catch (err) {
    summary = 'The check stopped: ' + err.message;
    failed = true;
  } finally {
    running = null;
    setChecking(false);
    renderUnlessTyping();
  }
  // Said last: once the result is on the page the buttons are back and the page will not be redrawn again.
  say(summary, failed, true);
}

/** "*://*.wikipedia.org/*" -> "wikipedia.org" */
function domainsOf(patterns) {
  return patterns.map((p) => p.replace('*://', '').replace('/*', '').replace(/^\*\./, '')).join(', ');
}

/** Asks the browser for access to an optional site. Runs straight from the click, as browsers require. */
async function requestAccess(site) {
  try {
    const granted = await askPermission(site.permissionPatterns);
    if (!granted) return say('Access was not granted, so ' + site.label + ' links stay on ' + site.label + '.', true);
    const fresh = await send('getSettings');
    for (const [key, s] of Object.entries(state.sites)) s.needsPermission = fresh.sites[key].needsPermission; // keep unsaved edits
    render();
    say('Access to ' + domainsOf(site.permissionPatterns) + ' granted');
  } catch (err) { say('Could not ask for access: ' + err.message, true); }
}

// ---- custom redirects ----

/** Takes the redirects the background reports, and keeps a switch this page changed and has not saved. */
function takeRules(view) {
  const staged = new Map(state.rules.filter((r) => saved.rules[r.source] !== undefined && saved.rules[r.source] !== r.enabled).map((r) => [r.source, r.enabled]));
  state.rules = view.rules.map((r) => (staged.has(r.source) ? Object.assign({}, r, { enabled: staged.get(r.source) }) : r));
  saved.rules = ruleSwitches(view.rules);
}

/** The part of a redirect's address the person typed, for the text on a card: "*://*.fandom.com/*" -> "fandom.com". */
const sourceName = (rule) => domainsOf(rule.permissionPatterns);

/**
 * Adds a redirect. Everything is checked here first, so the browser is never asked about a redirect that will be refused. The browser is then
 * asked for access to exactly that site, straight from the click as browsers require, and the redirect is saved whatever the answer:
 * without access it waits, marked as needing permission, with a button to ask again.
 */
async function addRule() {
  const parsed = PP.parseSource(ruleSource.value);
  if (parsed.error) return say(parsed.error, true);
  const target = PP.normalizeInstance(ruleTarget.value);
  if (!target) return say('Enter a full HTTPS address for the target, for example https://your-front-end.example', true);
  if (state.rules.length >= PP.MAX_RULES) return say('At most ' + PP.MAX_RULES + ' custom redirects', true);
  const rule = { source: parsed.source, target, enabled: true };
  const why = PP.ruleProblem(rule, state.rules, PP.instanceHostsOf({ siteSettings: state.sites }));
  if (why) return say(why, true);
  const origins = PP.patternsOfRule(rule);
  let granted = false;
  let reason = '';
  try { granted = await askPermission(origins); } catch (err) { reason = ' (' + err.message + ')'; }
  try {
    takeRules(await send('saveSettings', { rules: { add: [{ source: rule.source, target: rule.target }] } }));
    ruleSource.value = '';
    ruleTarget.value = '';
    renderRules();
    say(granted
      ? 'Added ' + rule.source + '. Its links now go to ' + rule.target + '.'
      : 'Added ' + rule.source + ', but access was not granted' + reason + ', so its links open normally until you press Allow access.', !granted && !!reason);
  } catch (err) {
    if (granted) { try { await api.permissions.remove({ origins }); } catch { /* nothing to give back */ } }
    say('Could not add: ' + err.message, true);
  }
}

async function removeRule(rule) {
  try {
    takeRules(await send('saveSettings', { rules: { remove: [rule.source] } }));
    renderRules();
    say('Removed the redirect for ' + rule.source + ' and gave back its access');
  } catch (err) { say('Could not remove: ' + err.message, true); }
}

/** Asks again for the access of a redirect that does not have it. */
async function allowRule(rule) {
  try {
    const granted = await askPermission(rule.permissionPatterns);
    if (!granted) return say('Access was not granted, so links to ' + rule.source + ' open normally.', true);
    const fresh = await send('getSettings');
    for (const r of state.rules) { const f = fresh.rules.find((x) => x.source === r.source); if (f) r.needsPermission = f.needsPermission; }
    renderRules();
    say('Access to ' + sourceName(rule) + ' granted');
  } catch (err) { say('Could not ask for access: ' + err.message, true); }
}

function ruleRow(rule) {
  const item = el('li', 'rule-row');
  item.dataset.rule = rule.source;
  const main = el('div', 'rule-main');
  const toggle = el('label', 'switch');
  const input = el('input', 'rule-toggle');
  input.type = 'checkbox';
  input.checked = rule.enabled;
  input.setAttribute('aria-label', 'Redirect ' + rule.source);
  input.addEventListener('change', () => { rule.enabled = input.checked; });
  toggle.append(input, el('span', 'slider round'));
  const text = el('div', 'rule-text');
  text.append(el('span', 'rule-source', rule.source), el('span', 'rule-arrow', ' goes to '), el('span', 'rule-target', rule.target));
  const remove = el('button', 'remove-rule-btn', '×');
  remove.type = 'button';
  remove.title = 'Remove this redirect';
  remove.setAttribute('aria-label', 'Remove the redirect for ' + rule.source);
  remove.addEventListener('click', () => removeRule(rule));
  main.append(toggle, text, remove);
  item.appendChild(main);
  if (rule.needsPermission) {
    const row = el('div', 'permission-row');
    row.appendChild(el('span', 'permission-text', 'Needs your permission to read ' + sourceName(rule) + ' addresses. Until you allow it, links to ' + rule.source + ' open normally.'));
    const allow = el('button', 'allow-btn', 'Allow access');
    allow.type = 'button';
    allow.setAttribute('aria-label', 'Allow access to ' + sourceName(rule) + ' for the redirect of ' + rule.source);
    allow.addEventListener('click', () => allowRule(rule));
    row.appendChild(allow);
    item.appendChild(row);
  }
  return item;
}

function renderRules() {
  rulesList.textContent = '';
  for (const rule of state.rules) rulesList.appendChild(ruleRow(rule));
  rulesList.hidden = !state.rules.length;
  rulesEmpty.hidden = !!state.rules.length;
  document.getElementById('rule-add').disabled = state.rules.length >= PP.MAX_RULES;
}

/** The instances of a site that the user can mark dead. A dead instance is never used or chosen, and not asked in a check, until the mark is cleared. */
function deadBox(key, site) {
  const box = document.createElement('details');
  box.className = 'dead-box';
  box.open = deadOpen.has(key);
  box.addEventListener('toggle', () => { if (box.open) deadOpen.add(key); else deadOpen.delete(key); });
  box.appendChild(el('summary', '', 'Mark instances as dead (' + site.deadInstances.length + ' marked)'));
  box.appendChild(el('p', 'dead-hint', 'An instance you mark dead is never used, never picked by Auto or Random and not asked in a check, until you clear the mark here. Press Save Settings to keep the change.'));
  const list = document.createElement('ul');
  list.className = 'dead-list';
  const all = site.instances.concat(site.customInstances);
  const live = all.filter((u) => !site.deadInstances.includes(u));
  for (const url of all) {
    const dead = site.deadInstances.includes(url);
    const item = document.createElement('li');
    item.appendChild(el('span', 'dead-url', url + (dead ? ' (marked dead)' : '')));
    const toggle = el('button', 'dead-toggle', dead ? 'Clear mark' : 'Mark dead');
    toggle.type = 'button';
    toggle.setAttribute('aria-label', (dead ? 'Clear the dead mark of ' : 'Mark as dead: ') + url);
    toggle.disabled = !dead && live.length < 2;
    if (toggle.disabled) toggle.title = 'One instance has to stay in use';
    toggle.addEventListener('click', () => {
      if (dead) site.deadInstances = site.deadInstances.filter((u) => u !== url);
      else {
        site.deadInstances = site.deadInstances.concat(url);
        if (site.preferredInstance === url) site.preferredInstance = all.find((u) => !site.deadInstances.includes(u));
      }
      render();
    });
    item.appendChild(toggle);
    list.appendChild(item);
  }
  box.appendChild(list);
  return box;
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
  if (site.note) body.appendChild(el('p', 'site-note', site.note));
  const modeRow = el('div', 'mode-row');
  const modeLabel = el('label', '', 'Instance choice:');
  const modeSelect = el('select', 'mode-select');
  modeSelect.id = 'mode-' + key;
  modeLabel.htmlFor = modeSelect.id;
  for (const mode of PP.MODES) modeSelect.appendChild(new Option(MODE_TEXT[mode], mode, false, mode === site.mode));
  modeSelect.value = site.mode;
  modeSelect.addEventListener('change', () => { site.mode = modeSelect.value; renderUnlessTyping(); });
  modeRow.append(modeLabel, modeSelect);
  body.appendChild(modeRow);
  const modeHint = el('p', 'mode-hint');
  if (site.mode === 'auto') modeHint.textContent = 'Stays on the instance below. When a check finds that it does not serve content and another one does, it moves to that one and stays there.';
  else if (site.mode === 'random') {
    modeHint.textContent = 'Uses one of the instances that served content in your last check, drawn once per browser session. The instance below is used until an instance has been checked.' +
      (site.inUse !== site.preferredInstance ? ' In use now: ' + site.inUse + '.' : '');
  } else modeHint.textContent = 'Always uses the instance below.';
  body.appendChild(modeHint);

  const selector = el('div', 'instance-selector');
  const label = el('label', '', site.mode === 'random' ? 'Instance until one has been checked:' : 'Preferred Instance:');
  const select = el('select', 'instance-select');
  select.id = 'instance-' + key;
  label.htmlFor = select.id;
  const optionFor = (url) => {
    const dead = site.deadInstances.includes(url);
    const option = new Option(dead ? url + ' (marked dead)' : instanceLabel(url), url, false, url === site.preferredInstance);
    option.disabled = dead;
    return option;
  };
  for (const url of site.instances) select.appendChild(optionFor(url));
  if (site.customInstances.length) {
    const group = document.createElement('optgroup');
    group.label = 'Custom (these cannot be checked)';
    for (const url of site.customInstances) group.appendChild(optionFor(url));
    select.appendChild(group);
  }
  select.value = site.preferredInstance;
  select.addEventListener('change', () => { site.preferredInstance = select.value; renderUnlessTyping(); });
  const badge = el('span', 'health-badge');
  const mine = healthOf(site.preferredInstance);
  if (mine && PP.rankOf(mine, Date.now()) !== null) {
    badge.textContent = STATE_TEXT[mine.state];
    badge.classList.add(mine.state === 'content' ? 'up' : mine.state === 'down' ? 'down' : 'warn');
  }
  selector.append(label, select, badge);
  const worse = mine && PP.rankOf(mine, Date.now()) > 0;
  if (worse) {
    const better = firstWorking(site);
    if (better) {
      const use = el('button', 'use-working-btn', 'Use ' + better.replace('https://', ''));
      use.type = 'button';
      use.addEventListener('click', () => { site.preferredInstance = better; render(); say('Switched ' + site.label + ' to ' + better + '. Press Save Settings to keep it.'); });
      selector.appendChild(use);
    }
  }
  body.appendChild(selector);
  if (mine && PP.rankOf(mine, Date.now()) !== null) body.appendChild(el('p', 'health-detail', 'Last check of this instance: ' + mine.reason));

  const check = el('button', 'check-site-btn', 'Check ' + site.label + ' instances');
  check.type = 'button';
  check.disabled = !!running;
  check.addEventListener('click', () => runCheck([key]));
  body.appendChild(check);
  body.appendChild(deadBox(key, site));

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
        site.deadInstances = site.deadInstances.filter((u) => u !== url);
        if (site.preferredInstance === url) site.preferredInstance = site.instances.find((u) => !site.deadInstances.includes(u));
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
    lines.push('Instances that stopped working were replaced: ' + replaced.map((r) => r.label + ': ' + r.from.replace('https://', '') + ' is now ' + r.to.replace('https://', '')).join('; ') + '.');
  }
  const off = notice.switchedOff || [];
  if (off.length) lines.push('Switched off: ' + off.join(', ') + '. No public instance worked when this version was released. Add your own instance on the site\'s card and switch it on to use it.');
  if (notice.tracking) lines.push('Tracking parameters (utm_*, fbclid, gclid and similar) are now removed from links that are redirected. You can switch this off under Global Settings.');
  const list = document.getElementById('update-note-list');
  list.textContent = '';
  for (const line of lines) list.appendChild(el('li', '', line));
}

function render() {
  showUpdateNote(state.notice);
  masterToggle.checked = state.extensionEnabled;
  stripToggle.checked = state.stripTracking;
  fixBtn.hidden = !Object.values(state.sites).some((s) => PP.rankOf(healthOf(s.preferredInstance), Date.now()) > 0 && firstWorking(s));
  sitesContainer.textContent = '';
  for (const [key, site] of Object.entries(state.sites)) sitesContainer.appendChild(siteCard(key, site));
  renderRules();
}

async function load() {
  // Opening this page contacts nobody. Instances are only asked when the user presses one of the check buttons.
  try { adopt(await send('getSettings')); render(); } catch (err) { say('Could not load settings: ' + err.message, true); }
}

async function save() {
  try {
    adopt(await send('saveSettings', pendingChange()));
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

/** One heading and a list under it, in the import report. */
function reportList(box, className, title, lines) {
  if (!lines || !lines.length) return;
  box.appendChild(el('div', 'import-title', title));
  const list = document.createElement('ul');
  list.className = className;
  for (const line of lines) list.appendChild(el('li', '', line));
  box.appendChild(list);
}

/** The import report. `pending` is a file that waits for the person to apply it: the box then says nothing was applied yet and offers the choice. */
function showImportReport(report, pending) {
  const box = document.getElementById('import-report');
  box.textContent = '';
  const added = report ? report.added : [];
  const selected = report ? report.selected : [];
  const skipped = report ? report.skipped : [];
  const rulesAdded = report ? report.rulesAdded || [] : [];
  const rulesChanged = report ? report.rulesChanged || [] : [];
  box.hidden = !added.length && !selected.length && !skipped.length && !rulesAdded.length && !rulesChanged.length;
  if (box.hidden) return;
  if (pending) box.appendChild(el('div', 'import-title', 'Nothing has been applied yet. This file would change where links go:'));
  reportList(box, 'import-rules-added', pending
    ? 'Custom redirects this file adds. Links to these sites would go to the address shown, so keep only the ones you know:'
    : 'Custom redirects added. Links to these sites go to the address shown, so keep only the ones you know:', rulesAdded);
  reportList(box, 'import-rules-changed', pending ? 'Custom redirects this file changes:' : 'Custom redirects changed:', rulesChanged);
  reportList(box, 'import-added', (added.length === 1 ? '1 address was' : added.length + ' addresses were') + ' added. Links of that site can now go there, so keep only the ones you know:', added);
  reportList(box, 'import-selected', 'The instance in use changed for:', selected);
  reportList(box, 'import-skipped', skipped.length + ' entr' + (skipped.length === 1 ? 'y was' : 'ies were') + ' skipped:', skipped);
  if (pending) {
    const actions = el('div', 'import-actions');
    const apply = el('button', 'import-apply', 'Apply this import');
    apply.type = 'button';
    apply.addEventListener('click', () => applyImport(pending));
    const cancel = el('button', 'import-cancel', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => { showImportReport(null); say('Import cancelled. Nothing was changed.'); });
    actions.append(apply, cancel);
    box.appendChild(actions);
  }
}

async function applyImport(data) {
  try {
    const result = await send('importSettings', data);
    adopt(result);
    render();
    showImportReport(result.report);
    say('Imported ' + (result.report.applied.length ? result.report.applied.join(', ') : 'nothing') + (result.report.skipped.length ? ', ' + result.report.skipped.length + ' skipped' : '') +
      (result.rules.some((r) => r.needsPermission) ? '. Redirects that need permission wait for Allow access.' : ''), false, true);
  } catch (err) { say('Could not import: ' + err.message, true); }
}

async function importFile(file) {
  showImportReport(null);
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) return say('That file is too large to be a settings file', true);
  let data;
  try { data = JSON.parse(await file.text()); } catch { return say('That file is not valid JSON', true); }
  let preview;
  try { preview = (await send('previewImport', data)).report; } catch (err) { return say('Could not import: ' + err.message, true); }
  // A file that adds or changes a custom redirect can send every link of a site anywhere, so it is listed and waits for a yes.
  if (preview.rulesAdded.length || preview.rulesChanged.length) {
    showImportReport(preview, data);
    return say('Nothing is imported yet. Read the list below, then press Apply or Cancel.', false, true);
  }
  await applyImport(data);
}

async function reset() {
  if (!confirm('Reset every site, instance and custom redirect to the defaults?')) return;
  try { adopt(await send('reset')); render(); say('Defaults restored'); } catch (err) { say('Could not reset: ' + err.message, true); }
}

masterToggle.addEventListener('change', () => { state.extensionEnabled = masterToggle.checked; });
stripToggle.addEventListener('change', () => { state.stripTracking = stripToggle.checked; });
checkBtn.addEventListener('click', () => runCheck(Object.keys(state.sites)));
stopBtn.addEventListener('click', () => { if (running) running.stop = true; });
forgetBtn.addEventListener('click', async () => {
  try { state.health = (await send('clearHealth')).health; render(); say('Check results forgotten'); } catch (err) { say('Could not forget: ' + err.message, true); }
});
fixBtn.addEventListener('click', () => {
  let n = 0;
  for (const s of Object.values(state.sites)) {
    const better = PP.rankOf(healthOf(s.preferredInstance), Date.now()) > 0 ? firstWorking(s) : null;
    if (better) { s.preferredInstance = better; n++; }
  }
  render();
  say('Switched ' + n + ' site' + (n === 1 ? '' : 's') + '. Press Save Settings to keep the change.');
});
document.getElementById('update-note-dismiss').addEventListener('click', async () => {
  try { adopt(await send('dismissNotice')); render(); } catch (err) { say('Could not dismiss: ' + err.message, true); }
});
document.getElementById('export-btn').addEventListener('click', exportFile);
document.getElementById('import-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; importFile(f); });
document.getElementById('save-btn').addEventListener('click', save);
document.getElementById('rule-add').addEventListener('click', addRule);
for (const field of [ruleSource, ruleTarget]) field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addRule(); } });
document.getElementById('reset-btn').addEventListener('click', reset);
document.getElementById('version').textContent = 'v' + api.runtime.getManifest().version;
load();
