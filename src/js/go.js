/* The page a redirect goes to first. It asks the front end for the page, and only when the front end answers does the tab move on to it.
 * When the front end does not answer, or answers with an error or a bot check, it tries the next one, and when none works it opens the
 * original address. What it tried is kept as the health memory (see failover.js). It stays on screen only while there is something to say. */
'use strict';
const api = globalThis.browser || globalThis.chrome;
const L = PPFailover.LIMITS;
const $ = (id) => document.getElementById(id);

async function send(action, data) {
  const res = await api.runtime.sendMessage({ action, data });
  if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'No answer from the extension');
  return res.result;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'the front end'; } };

const parsed = PPFailover.parseHop(location.search);
const fragment = location.hash;
let current = null;   // the instance being asked: { controller, slowTimer, choice }

function show(state, headline, detail) {
  document.body.dataset.state = state;
  $('headline').textContent = headline;
  $('detail').textContent = detail || '';
  document.title = headline;
  $('bar').hidden = !(state === 'probing' || state === 'slow' || state === 'failover');
  $('actions').hidden = state !== 'slow';
}

function problem(text) {
  document.body.dataset.state = 'problem';
  $('problem').textContent = text;
  $('problem').hidden = false;
  $('bar').hidden = true;
  $('actions').hidden = true;
}

/**
 * Hand-offs of this tab for this same address within the last seconds. An instance that sends the tab straight back to the original makes
 * them pile up; three different links followed in one tab do not.
 */
function recordHop(original) {
  let seen = [];
  try { seen = JSON.parse(sessionStorage.getItem('ppHops') || '[]'); } catch { seen = []; }
  const now = Date.now();
  seen = seen.filter((h) => h && typeof h.t === 'number' && now - h.t < L.loopMs).concat([{ t: now, o: original }]).slice(-10);
  try { sessionStorage.setItem('ppHops', JSON.stringify(seen)); } catch { /* no storage: the check below does not run */ }
  return PPFailover.looping(seen.filter((h) => h.o === original).map((h) => h.t), now);
}

/** Tells the background what happened, without letting a slow answer hold the tab back for more than a second. */
function report(data) {
  return Promise.race([send('recordUse', data).catch(() => {}), sleep(1000)]);
}

/** Can the extension read what this server answers? Without that it can only tell whether the server answers at all. */
async function canRead(instance) {
  try { return await api.permissions.contains({ origins: [instance + '/*'] }); } catch { return false; }
}

/** Asks one instance for the page. Resolves { verdict } or { skipped: true } when the person pressed a button. */
async function attempt(candidate, pending) {
  const controller = new AbortController();
  current = { controller, choice: null };
  const slowTimer = setTimeout(() => {
    if (!current || current.controller !== controller) return;
    show('slow', pending.headline, hostOf(candidate.instance) + ' is slow to answer. You can wait, try another front end or open ' + pending.original + '.');
    $('another').focus();
  }, L.slowMs);
  try {
    const readable = await canRead(candidate.instance);
    const opts = { timeoutMs: L.probeMs, maxBytes: 65536, paced: false, signal: controller.signal };
    const res = readable ? await PPProbe.fetchPage(candidate.to, opts) : await PPProbe.reach(candidate.to, opts);
    if (res.stopped) return { skipped: true, choice: current.choice };
    return { verdict: PPFailover.judge(res, new URL(candidate.instance).hostname) };
  } finally {
    clearTimeout(slowTimer);
    current = null;
  }
}

async function main() {
  // A page of another site can frame this one. Nothing here is meant to run in a frame, and the background refuses a frame's messages anyway.
  if (window !== window.top) return problem('This page opens a front end for Privacy Please and does not run inside another page.');
  if (!parsed) return problem('This page opens a front end for Privacy Please. It was opened without an address to go to.');
  let plan;
  try { plan = await send('failoverPlan', { url: parsed.original, skip: parsed.skip }); } catch (err) { return problem('Privacy Please could not look up where this address goes: ' + err.message); }
  if (!plan) return problem('Privacy Please does not redirect this address, so it is not opened from here.');
  if (plan.passthrough) { location.replace(plan.original + fragment); return undefined; }
  const originalLabel = hostOf(plan.original);
  const tried = [];
  const notes = [];
  let leaving = false;

  /** Opens the address the person started from. `why` is what happened, or null when the person asked for it. */
  const openOriginal = async (why) => {
    if (leaving) return undefined;
    leaving = true;
    const text = why ? 'No private front end worked: ' + why + '. Opened ' + originalLabel + '.' : 'You chose to open ' + originalLabel + '.';
    show('original', why ? 'No private front end worked' : 'Opening ' + originalLabel, why ? 'Opening ' + originalLabel + '.' : '');
    await report({ results: PPFailover.tally(tried, false) });
    try {
      await send('openOriginalAfterFailure', { url: plan.original, note: text });
    } catch (err) { return problem('Could not open ' + originalLabel + ' from here: ' + err.message); }
    if (why) await sleep(L.noteMs);
    location.replace(plan.original + fragment);
    return undefined;
  };

  $('original').addEventListener('click', () => { if (current) { current.choice = 'original'; current.controller.abort(); } else openOriginal(null); });
  $('another').addEventListener('click', () => { if (current) { current.choice = 'another'; current.controller.abort(); } });

  // "Try another" comes back here on purpose, as often as the person presses it; only a tab that comes back by itself is a loop.
  if (!parsed.skip.length && recordHop(plan.original)) return openOriginal('the front end sends this tab back to ' + originalLabel);
  if (!plan.candidates.length) {
    const skippedHosts = plan.left.map((l) => hostOf(l.instance));
    return openOriginal(skippedHosts.length ? skippedHosts.slice(0, 3).join(', ') + ' did not work recently' : 'there is none to try');
  }
  if (plan.left.length) notes.push(plan.left.slice(0, 2).map((l) => hostOf(l.instance) + ' was not answering ' + (l.ago <= 0 ? 'a moment' : l.ago + ' minutes') + ' ago').join(' and ') + ', so ' + (plan.left.length > 2 ? 'they are' : plan.left.length > 1 ? 'they are' : 'it is') + ' skipped.');

  const started = Date.now();
  for (let i = 0; i < plan.candidates.length; i++) {
    if (i > 0 && Date.now() - started > L.budgetMs) break;   // enough waiting: the original opens
    const c = plan.candidates[i];
    const host = hostOf(c.instance);
    const headline = 'Opening ' + plan.site.label + ' on ' + host;
    const before = tried.length ? hostOf(tried[tried.length - 1].instance) + ' ' + tried[tried.length - 1].verdict.text + '. Trying ' + host + '.' : notes.join(' ');
    show(tried.length ? 'failover' : 'probing', headline, before || 'Checking that it answers.');
    if (c.fresh && !tried.length) {
      document.body.dataset.state = 'done';
      await Promise.race([send('recordUse', { on: c.instance }).catch(() => {}), sleep(150)]);   // so that "Try another" knows where this tab is
      location.replace(c.to + fragment);
      return undefined;
    }
    const out = await attempt(c, { headline, original: originalLabel });
    if (out.skipped) {
      if (out.choice === 'original') return openOriginal(null);
      tried.push({ instance: c.instance, verdict: { deliver: false, kind: 'skipped', text: 'was skipped', record: null } });
      continue;
    }
    tried.push({ instance: c.instance, verdict: out.verdict });
    if (out.verdict.deliver) {
      const earlier = tried.slice(0, -1).filter((t) => t.verdict.kind !== 'skipped');
      const note = earlier.length ? hostOf(earlier[0].instance) + ' ' + earlier[0].verdict.text + ', so this tab went to ' + host + '.' : '';
      document.body.dataset.state = 'done';
      await report({ results: PPFailover.tally(tried, true), ok: [c.instance], on: c.instance, note });
      location.replace(c.to + fragment);
      return undefined;
    }
  }
  const last = tried[tried.length - 1];
  return openOriginal(last && last.verdict.kind !== 'skipped' ? hostOf(last.instance) + ' ' + last.verdict.text : 'you skipped them');
}

main().catch((err) => problem('Something went wrong: ' + err.message));
