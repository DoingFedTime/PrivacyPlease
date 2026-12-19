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

/** The way out when this page cannot do its job: no longer than this, and the link to the original is there from the first moment. */
const LEAVE_MS = 3500;
const MAX_FALLBACK_LINK = 65536;
const FALLBACK_LOOP_MS = 15000;

/**
 * An address this page may send the tab to without asking the background: an ordinary web address of a site in the table, and not a long
 * one. The page can be opened from any web page with any address, so nothing else is passed on, unless the background itself gave the address
 * (`trusted`: it is the original of a plan, which can be a custom redirect's site). Returns the address, or null.
 */
function knownOriginal(address, trusted) {
  if (typeof address !== 'string' || address.length > MAX_FALLBACK_LINK) return null;
  let u;
  try { u = new URL(address); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return trusted || PP.siteForHost(u.hostname) ? address : null;
}

/** True when this tab has been sent from here to the original twice within a few seconds: the browser's rules send it straight back. */
function fallbackLoops() {
  let seen = [];
  try { seen = JSON.parse(sessionStorage.getItem('ppFallback') || '[]'); } catch { seen = []; }
  const now = Date.now();
  seen = seen.filter((t) => typeof t === 'number' && now - t < FALLBACK_LOOP_MS).concat([now]).slice(-5);
  try { sessionStorage.setItem('ppFallback', JSON.stringify(seen)); } catch { /* no storage: the tab is sent on once per visit */ }
  return seen.length >= 2;
}

/**
 * Says what went wrong, and never leaves it at that: with an original address that this page knows is one of a listed site, the link to it is
 * on the screen at once and the tab goes there by itself after a few seconds (unless the browser keeps sending it back); without one, the
 * page says so and offers the previous page and a new tab.
 */
function problem(text, address, trusted) {
  document.body.dataset.state = 'problem';
  $('problem').textContent = text;
  $('problem').hidden = false;
  $('bar').hidden = true;
  $('actions').hidden = true;
  const original = knownOriginal(address, trusted);
  const looping = original ? fallbackLoops() : false;
  const exit = $('exit-original');
  exit.hidden = !original;
  if (original) {
    const target = original + fragment;
    exit.href = target;
    exit.textContent = 'Open the original now';
    if (!looping) {
      $('problem').textContent = text + ' Opening ' + hostOf(original) + ' in a few seconds.';
      setTimeout(() => location.replace(target), LEAVE_MS);
    } else {
      $('problem').textContent = text + ' Opening ' + hostOf(original) + ' sent this tab back here, so it is not opened again by itself.';
    }
  } else {
    $('problem').textContent = text + ' Privacy Please does not know where this link was meant to go, so use the previous page or a new tab.';
  }
  $('exit-back').hidden = !!original && !looping;
  $('exit-new').hidden = !!original && !looping;
  $('exit-back').onclick = () => { if (history.length > 1) history.back(); else openNewTab(); };
  $('exit-new').onclick = () => openNewTab();
  $('exits').hidden = false;
}

function openNewTab() {
  try { Promise.resolve(api.tabs.create({})).catch(() => {}); } catch { /* the browser's own new tab button is still there */ }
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
  if (window !== window.top) return problem('This page opens a front end for Privacy Please and does not run inside another page.', null);
  if (!parsed) return problem('This page opens a front end for Privacy Please. It was opened without an address to go to.', null);
  let plan;
  try { plan = await send('failoverPlan', { url: parsed.original, skip: parsed.skip }); } catch (err) { return problem('Privacy Please could not look up where this address goes: ' + err.message + '.', parsed.original); }
  if (!plan) return problem('Privacy Please does not redirect this address, so it is not opened from here.', parsed.original);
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
    await report({ results: PPFailover.tally(tried) });
    try {
      await send('openOriginalAfterFailure', { url: plan.original, note: text });
    } catch (err) { return problem('Could not open ' + originalLabel + ' from here: ' + err.message + '.', plan.original, true); }
    if (why) await sleep(L.noteMs);
    location.replace(plan.original + fragment);
    return undefined;
  };

  $('original').addEventListener('click', () => { if (current) { current.choice = 'original'; current.controller.abort(); } else openOriginal(null); });
  $('another').addEventListener('click', () => { if (current) { current.choice = 'another'; current.controller.abort(); } });

  // "Try another" comes back here on purpose, as often as the person presses it; only a tab that comes back by itself is a loop.
  if (!parsed.skip.length && recordHop(plan.original)) return openOriginal('the front end sends this tab back to ' + originalLabel);
  if (!plan.candidates.length) return openOriginal('there is none to try');
  const late = plan.candidates.filter((c) => c.late).map((c) => hostOf(c.instance));
  if (late.length && late.length < plan.candidates.length) notes.push(late.slice(0, 2).join(' and ') + (late.length > 2 ? ' and more' : '') + ' did not work a moment ago, so ' + (late.length === 1 ? 'it is' : 'they are') + ' tried last.');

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
      await report({ results: PPFailover.tally(tried), ok: [c.instance], on: c.instance, note });
      location.replace(c.to + fragment);
      return undefined;
    }
  }
  const last = tried[tried.length - 1];
  return openOriginal(last && last.verdict.kind !== 'skipped' ? hostOf(last.instance) + ' ' + last.verdict.text : 'you skipped them');
}

main().catch((err) => problem('Something went wrong: ' + err.message + '.', parsed && parsed.original));
