/* Self-check page: asks the background what happens to one address and why, and shows the answer as plain text.
 * It contacts no server. The address comes from the popup (the tab it was opened from) or from the box. */
'use strict';
const api = globalThis.browser || globalThis.chrome;

async function send(action, data) {
  const res = await api.runtime.sendMessage({ action, data });
  if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'No answer from the extension');
  return res.result;
}

const form = document.getElementById('form');
const input = document.getElementById('address');
const errorBox = document.getElementById('error');
const resultBox = document.getElementById('result');
const rows = document.getElementById('rows');
const verdictBox = document.getElementById('verdict');
const actions = document.getElementById('actions');

const query = new URLSearchParams(location.search);
const openedFrom = { tab: query.has('tab') && Number.isInteger(Number(query.get('tab'))) ? Number(query.get('tab')) : null, url: query.get('url') || '' };

const STATE_TEXT = { content: 'serves content', challenge: 'needs a browser check', redirects: 'answers with a redirect', down: 'down' };
const BLOCKER_TEXT = {
  'master off': 'the master switch is off',
  'site off': 'the switch for this site is off',
  'no access': 'the browser does not give this extension access to this site'
};

function row(name, ...parts) {
  const dt = document.createElement('dt');
  dt.textContent = name;
  const dd = document.createElement('dd');
  for (const part of parts) dd.append(part);
  rows.append(dt, dd);
}

function code(text) {
  const node = document.createElement('code');
  node.textContent = text;
  return node;
}

function ago(at) {
  const days = Math.floor((Date.now() - at) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago';
}

function describeInstance(r) {
  const i = r.instance;
  if (i.custom) return i.url + '. It is the address you gave this redirect, so it cannot be checked. The path and query of the address are kept after it.';
  const how = { fixed: 'Fixed', auto: 'Auto', random: 'Random' }[i.mode];
  const dead = i.dead ? ' ' + i.dead + (i.dead === 1 ? ' instance of this site is' : ' instances of this site are') + ' marked dead and never used.' : '';
  if (!i.builtin) return i.url + ' (' + how + '). It is an address you added, so it cannot be checked.' + dead;
  if (!i.health) return i.url + ' (' + how + '). It has not been checked yet; press a check button in Options to find out.' + dead;
  const when = i.health.fresh ? 'checked ' + ago(i.health.at) : 'last checked ' + ago(i.health.at) + ', too old to rely on';
  return i.url + ' (' + how + '). ' + STATE_TEXT[i.health.state] + ', ' + when + ': ' + i.health.reason + '.' + dead;
}

function show(r) {
  rows.textContent = '';
  actions.hidden = true;
  resultBox.hidden = false;
  row('Address', r.address ? r.address.host + r.address.path : 'This is not a web address');
  if (!r.site) {
    verdictBox.textContent = r.cameFrom ? 'This page is a front end that Privacy Please sent you to.' : 'Not redirected: Privacy Please acts only on the sites in its list.';
    if (r.cameFrom) row('Sent from', r.cameFrom);
    if (r.tab && r.tab.cameFrom) row('This tab', 'It was sent here from ' + r.tab.cameFrom + '. "Open the original" in the popup goes back.');
    return;
  }
  row('Site', r.site.label + ', sent to ' + r.site.frontend);
  if (r.rule) row('Rule that matches', r.rule.kind === 'redirect' ? 'A redirect rule: ' : 'A rule that leaves this kind of page alone: ', code(r.rule.pattern));
  else if (r.site.custom) row('Rule that matches', 'None. A custom redirect matches the site name and a path; an address with a port number or a user name in it is not matched.');
  else row('Rule that matches', 'None. Only some pages of ' + r.site.label + ' are redirected (for example Google Maps stay on Google).');

  if (r.verdict === 'redirected') verdictBox.textContent = 'This address is redirected to ' + r.target;
  else if (r.verdict === 'blocked') verdictBox.textContent = 'A rule matches, but nothing is redirected because ' + r.blockers.map((b) => BLOCKER_TEXT[b]).join(' and ') + '.';
  else verdictBox.textContent = r.rule && r.rule.kind === 'leave alone' ? 'Left alone on purpose.' : 'Left alone: no rule applies to this page.';

  if (r.removed.length) row('Tracking parameters', 'Removed from the address: ' + r.removed.join(', '));
  if (r.permission === true) row('Access', 'The browser gives this extension access to this site.');
  else if (r.permission === false) {
    row('Access', 'The browser does not give this extension access to this site, so it never sees these addresses. ' + (r.site.custom
      ? 'Press Allow access on this redirect in Options.' : r.site.optional
      ? 'Allow it from the button on the site\'s card in Options.'
      : 'In Chrome this is "Site access" in the extension menu; in Firefox it is the extension\'s permissions on about:addons.'));
    actions.hidden = false;
  } else row('Access', 'The browser did not say.');
  row(r.site.custom ? 'Goes to' : 'Instance in use', describeInstance(r));
  if (r.unavailable && r.unavailable.length) row('Missing in this browser', 'This browser does not offer ' + r.unavailable.join(', ') + '. The extension works without ' + (r.unavailable.length === 1 ? 'it' : 'them') + ', but ' + (r.unavailable.some((n) => n.startsWith('webRequest')) ? 'it cannot redirect anything.' : 'some features may be missing.'));
  if (r.rules) row('Browser rules', r.rules.held === r.rules.expected ? 'The browser holds all ' + r.rules.expected + ' rules this extension gave it.' : 'The browser holds ' + r.rules.held + ' of the ' + r.rules.expected + ' rules this extension gave it. Switching a setting in Options or reloading the extension rebuilds them.');
  else row('Browser rules', 'Firefox asks this extension about every request to these sites, so there are no stored rules.');

  if (r.tab) {
    if (r.tab.skipped) row('This tab', 'You used "Open the original" on this tab, so it is left alone until you close it.');
    else if (r.tab.cameFrom) row('This tab', 'It was sent here from ' + r.tab.cameFrom + '.');
    else if (r.verdict === 'redirected') {
      row('This tab', 'It is on the original address although a rule matches. A page that changes address without loading (YouTube and Twitter do this when you click inside them) is not redirected, and neither is a tab that was open before the extension was installed or switched on. Another extension acting on the same page may also have got there first; this page cannot tell.');
    }
  }
}

async function run(url, tab) {
  errorBox.hidden = true;
  try { show(await send('selfCheck', { tabId: tab, url })); } catch (err) { resultBox.hidden = true; errorBox.textContent = 'Could not check: ' + err.message; errorBox.hidden = false; }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  run(text, text === openedFrom.url ? openedFrom.tab : null);
});
document.getElementById('open-options').addEventListener('click', async () => {
  try { await api.runtime.openOptionsPage(); } catch { await api.tabs.create({ url: api.runtime.getURL('html/options.html') }).catch(() => {}); }
});

input.value = openedFrom.url;
if (openedFrom.url) run(openedFrom.url, openedFrom.tab);
