/* The setup page after a new install: asks, from a click, for the two optional permissions that make Privacy Please work better,
 * and says what each one is for. Nothing here changes a setting and nothing contacts a server. */
'use strict';
const api = globalThis.browser || globalThis.chrome;
const $ = (id) => document.getElementById(id);

const say = (text, isError) => {
  $('message').textContent = text;
  $('message').className = 'message ' + (isError ? 'error' : 'ok');
};

/** Asks the browser for access. Only from a click, as browsers require. */
async function ask(origins) {
  if (!navigator.userActivation || !navigator.userActivation.isActive) throw new Error('Access can only be requested from a click');
  if (!api.permissions || typeof api.permissions.request !== 'function') throw new Error('This browser has no way to ask for access');
  return api.permissions.request({ origins });
}

/** How many of these patterns the browser has granted. */
async function granted(patterns) {
  let n = 0;
  for (const p of patterns) { try { if (await api.permissions.contains({ origins: [p] })) n++; } catch { /* not granted */ } }
  return n;
}

async function show() {
  const read = PP.instancePatterns();
  const sites = PP.optionalPatterns();
  const [r, s] = [await granted(read), await granted(sites)];
  $('read-btn').hidden = r === read.length;
  $('read-state').textContent = r === read.length ? 'Allowed. A front end that shows an error, a bot check or a parking page is skipped.'
    : r ? 'Allowed for ' + r + ' of ' + read.length + ' front end servers.' : 'Not allowed yet.';
  $('sites-btn').hidden = s === sites.length;
  $('sites-state').textContent = s === sites.length ? 'Allowed. Links to these sites can now be redirected.' : s ? 'Allowed for some of the extra sites.' : 'Not allowed yet: those sites open normally.';
}

$('read-btn').addEventListener('click', async () => {
  try { say((await ask(PP.instancePatterns())) ? 'Done. Privacy Please can now tell a working front end from a dead one.' : 'Not allowed. Privacy Please can still tell whether a server answers. You can allow this later in Options.', false); } catch (err) { say('Could not ask: ' + err.message, true); }
  show();
});
$('sites-btn').addEventListener('click', async () => {
  try { say((await ask(PP.optionalPatterns())) ? 'Done. Links to the extra sites can now be redirected (a site that ships switched off, like Stack Overflow, still needs its own switch).' : 'Not allowed. Links to those sites open normally. You can allow each site later in Options.', false); } catch (err) { say('Could not ask: ' + err.message, true); }
  show();
});
$('options-btn').addEventListener('click', async () => {
  try { await api.runtime.openOptionsPage(); } catch { try { await api.tabs.create({ url: api.runtime.getURL('html/options.html') }); } catch (err) { say('Could not open Options: ' + err.message, true); } }
});
$('version').textContent = 'v' + api.runtime.getManifest().version;
show();
