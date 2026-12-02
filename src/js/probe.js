/* Privacy Please probe: asks an instance for a page and reads what comes back. Used by the check in Options, by the daily check in the
 * background and by the page that opens a front end. Runs in an extension page or the background, where the browser lets fetch read an
 * answer only from servers the user has given the extension access to. Classic script: sets globalThis.PPProbe. */
(function (root) {
  'use strict';
  const PP = typeof module !== 'undefined' && module.exports ? require('./core.js') : root.PP;

  const CHECK_TIMEOUT_MS = 10000;
  const CHECK_MAX_BYTES = 262144;

  /** One request a second, however many checks run: the next request waits until a second has passed since the last one started. */
  let lastRequestAt = 0;
  async function pace() {
    const wait = lastRequestAt + PP.CHECK_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequestAt = Date.now();
  }

  /** Reads at most `max` bytes of an answer. */
  async function readLimited(res, max) {
    const reader = res.body ? res.body.getReader() : null;
    const chunks = [];
    let bytes = 0;
    while (reader && bytes < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      bytes += value.length;
    }
    if (reader) reader.cancel().catch(() => {});
    const all = new Uint8Array(Math.min(bytes, max));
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
   * `opts`: timeoutMs, maxBytes, paced (default true: one request a second), signal (to stop it early: the answer is { error, stopped }).
   */
  async function fetchPage(url, opts) {
    const o = opts || {};
    const timeoutMs = o.timeoutMs || CHECK_TIMEOUT_MS;
    if (o.paced !== false) await pace();
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    if (o.signal) { if (o.signal.aborted) ctl.abort(); else o.signal.addEventListener('abort', () => ctl.abort(), { once: true }); }
    const started = Date.now();
    try {
      const res = await fetch(url, { redirect: 'manual', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal, headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' } });
      if (res.type === 'opaqueredirect') return { redirect: 'answers with a redirect, which the check does not follow', ms: Date.now() - started };
      if (!res.url.startsWith('https://')) return { error: 'answered from an address that is not https', ms: Date.now() - started };
      const page = await readLimited(res, o.maxBytes || CHECK_MAX_BYTES);
      return { status: res.status, finalUrl: res.url, bytes: page.bytes, body: page.body, ms: Date.now() - started };
    } catch (e) {
      const stopped = !timedOut && !!(o.signal && o.signal.aborted);
      const error = timedOut ? 'no answer within ' + Math.round(timeoutMs / 1000) + ' seconds' : stopped ? 'stopped' : 'no readable answer (no connection or a certificate problem)';
      return { error, timedOut, stopped, ms: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * For an address the extension has no access to: does the server answer at all? The browser hands an extension page an opaque answer
   * for any status, so a page that is an error or a bot check looks like a good one; only "no answer" is told apart.
   * Resolves { opaque: true } or { error, timedOut, stopped }; never throws.
   */
  async function reach(url, opts) {
    const o = opts || {};
    const timeoutMs = o.timeoutMs || CHECK_TIMEOUT_MS;
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    if (o.signal) { if (o.signal.aborted) ctl.abort(); else o.signal.addEventListener('abort', () => ctl.abort(), { once: true }); }
    const started = Date.now();
    try {
      await fetch(url, { mode: 'no-cors', redirect: 'follow', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal });
      return { opaque: true, ms: Date.now() - started };
    } catch (e) {
      const stopped = !timedOut && !!(o.signal && o.signal.aborted);
      return { error: timedOut ? 'no answer within ' + Math.round(timeoutMs / 1000) + ' seconds' : stopped ? 'stopped' : 'no connection', timedOut, stopped, ms: Date.now() - started };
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
    const out = { url: base, state: verdict.state, reason: verdict.reason, ms: rootRes.ms };
    if (verdict.auto) out.auto = true;
    return out;
  }

  const api = { CHECK_TIMEOUT_MS, CHECK_MAX_BYTES, pace, fetchPage, reach, probeInstance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PPProbe = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
