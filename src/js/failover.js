/* Privacy Please failover: which instance of a site is tried first and which next, how one probe of an instance is judged, and the address
 * of the page that does the trying. Pure functions on top of core.js; nothing here calls a browser API.
 * Classic script: sets globalThis.PPFailover in the browser, module.exports under Node. */
(function (root) {
  'use strict';
  const PP = typeof module !== 'undefined' && module.exports ? require('./core.js') : root.PP;

  const LIMITS = {
    slowMs: 3000,              // a front end that has not answered by now gets "Try another" and "Open the original"
    probeMs: 5000,             // no answer by now: the instance counts as not answering and the next one is tried
    maxTries: 5,               // instances tried for one page ...
    budgetMs: 12000,           // ... but no new one is started once this long has gone by, so the wait before the original opens is bounded
    freshOkMs: 5 * 60 * 1000,  // an instance that answered this recently is opened at once, without asking again
    maxProbedLink: 8192,       // a link longer than this is sent to the front end without asking it first: it is not what a person opened, and a front end answers it with an error that says nothing about itself
    noteMs: 1800,              // how long the page stays on the screen to say what happened before it opens the original
    loopHops: 3,               // this many hand-offs of one tab within loopMs mean the instance sends the tab back to the original
    loopMs: 10000
  };

  // Failures that say something about the instance and not about the one page that was asked for: the page not being there (404, 410)
  // or this one page failing on the server (500), or one request being turned away for now (429), is not held against it.
  const instanceLevel = (status) => status === 403 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530);

  /**
   * How an instance stands, from what is known about it: 0 served content, 0.5 a bot check that a browser passes by itself, 1 unknown (or
   * an answer with a redirect), 2 failed earlier and its back-off is over, Infinity failed so recently that it is in back-off (see
   * PP.backoffMs): it is still tried, but only after every instance that is not.
   */
  function standing(h, now) {
    if (!h) return 1;
    const age = now - h.at;
    if (h.state === 'content') return age <= PP.HEALTH_MAX_AGE_MS ? 0 : 1;
    if (h.state === 'challenge' && h.auto) return age <= PP.HEALTH_MAX_AGE_MS ? 0.5 : 1;
    if (h.state === 'redirects') return 1;
    if (age < 0) return 1;   // the clock was set back: what was seen then says nothing about now
    if (age < PP.backoffMs(h.fails)) return Infinity;
    return age <= PP.HEALTH_MAX_AGE_MS ? 2 : 1;
  }

  /**
   * The instances of a site in the order they are tried. The one the settings use comes first (Fixed: the pick; Auto and Random: the
   * one they settled on), unless it is in back-off. The others follow, those that served content first, then those not known, then those
   * that failed before but are out of back-off, then the ones that need a browser check. An instance marked dead is never in the list.
   * `skip` leaves addresses out (the page that was just given up on). Returns { order, left }: `order` is every instance in that order, and
   * `left` the ones in back-off, which are at the end of it, the one whose back-off ends soonest first.
   */
  function order(site, cfg, health, now, skip) {
    const out = new Set(skip || []);
    const scored = PP.choices(site, cfg).filter((u) => !out.has(u)).map((url, i) => ({ url, i, s: standing(health[url], now) }));
    const usable = scored.filter((x) => x.s !== Infinity);
    const first = usable.find((x) => x.url === cfg.preferredInstance);
    const rest = usable.filter((x) => x !== first).sort((a, b) => a.s - b.s || a.i - b.i);
    const waiting = scored.filter((x) => x.s === Infinity).sort((a, b) => (health[a.url].at + PP.backoffMs(health[a.url].fails)) - (health[b.url].at + PP.backoffMs(health[b.url].fails)) || a.i - b.i);
    return { order: (first ? [first] : []).concat(rest, waiting).map((x) => x.url), left: waiting.map((x) => x.url) };
  }

  const withInstance = (settings, key, instance) => {
    const copy = JSON.parse(JSON.stringify(settings));
    copy.siteSettings[key].preferredInstance = instance;
    return copy;
  };

  const secondsAgo = (at, now) => Math.max(0, Math.round((now - at) / 1000));

  /**
   * What the page that opens a front end needs to know about `url`, an address of a site this extension acts on:
   *   null          not an address of a listed site or custom redirect
   *   { passthrough } a switch is off, so the address is simply opened
   *   { site, original, candidates, left }
   *     original    the address after the tracking cleanup: where "Open the original" goes
   *     candidates  [{ instance, to, fresh, late }] in the order to try them, at most LIMITS.maxTries; `to` is the page on that instance;
   *                 `late` marks an instance that failed a moment ago and is only tried because the others did not work
   *     left        [{ instance, state, reason, ago }] (`ago` in seconds) instances that failed a moment ago (they come last among the candidates)
   * `active` is the settings the rules are built from (a Random site on the instance it drew); `opts.fresh` is { instance: time it last
   * answered } and `opts.skip` instances to leave out.
   */
  function plan(url, settings, active, health, now, opts) {
    const o = opts || {};
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const builtin = PP.siteForHost(u.hostname);
    const custom = builtin ? null : PP.ruleForHost(settings, u.hostname);
    if (!builtin && !custom) return null;
    const r = PP.resolve(url, active);
    if (!r.to) return { passthrough: true, original: r.cleaned };
    const fresh = (instance) => typeof (o.fresh || {})[instance] === 'number' && now - o.fresh[instance] < LIMITS.freshOkMs;
    if (custom) {
      return { site: { key: 'custom:' + custom.source, label: custom.source, frontend: new URL(custom.target).hostname, custom: true }, original: r.cleaned,
        candidates: [{ instance: custom.target, to: r.to, fresh: fresh(custom.target), late: false }], left: [] };
    }
    const site = builtin;
    const cfg = active.siteSettings[site.key];
    const picked = order(site, cfg, health, now, o.skip);
    const candidates = picked.order.slice(0, LIMITS.maxTries).map((instance) => {
      const late = picked.left.includes(instance);
      return { instance, to: PP.resolve(r.cleaned, withInstance(active, site.key, instance)).to, fresh: fresh(instance) && !late, late };
    }).filter((c) => c.to);
    // An address this long is passed on without a probe and without anything being remembered about the instance.
    if (url.length > LIMITS.maxProbedLink && candidates.length) candidates.splice(0, candidates.length, Object.assign({}, candidates[0], { fresh: true, late: false }));
    const left = picked.left.map((instance) => ({ instance, state: health[instance].state, reason: health[instance].reason, ago: secondsAgo(health[instance].at, now) }));
    return { site: { key: site.key, label: site.label, frontend: site.frontend, custom: false }, original: r.cleaned, candidates, left };
  }

  /**
   * Reads one probe of an instance. `res` is what PPProbe gives back: { opaque: true } (the server answered, the page could not be read),
   * { status, finalUrl, bytes, body }, { redirect } or { error, timedOut }; `host` the host that was asked. Returns
   *   deliver  true when the tab should be sent there
   *   kind     'reached' | 'content' | 'redirect' | 'check' (a bot check that a browser passes) | 'unreachable' | 'bot check' | 'error'
   *   text     what to tell the person when it is not delivered, "did not answer", "answered with an error (HTTP 502)", "showed a bot check"
   *   record   { state, reason, ms, auto } to keep in the health memory, or null when the answer says nothing about the instance itself
   */
  function judge(res, host) {
    if (res && res.opaque) return { deliver: true, kind: 'reached', text: '', record: null };
    const c = PP.classifyProbe(res, host);
    const ms = res && typeof res.ms === 'number' ? res.ms : null;
    const rec = (state, extra) => Object.assign({ state, reason: c.reason, ms }, extra || {});
    if (c.class === 'content') return { deliver: true, kind: 'content', text: '', record: rec('content') };
    if (c.class === 'redirects' || c.class === 'moved') return { deliver: true, kind: 'redirect', text: '', record: rec('redirects') };
    if (c.class === 'challenge') {
      if (c.auto) return { deliver: true, kind: 'check', text: '', record: rec('challenge', { auto: true }) };
      return { deliver: false, kind: 'bot check', text: 'showed a bot check', record: rec('challenge') };
    }
    if (res && res.error) {
      const secs = Math.round(LIMITS.probeMs / 1000);
      return { deliver: false, kind: 'unreachable', text: res.timedOut ? 'did not answer within ' + secs + ' seconds' : 'did not answer', record: rec('down') };
    }
    const status = res && res.status;
    const text = status >= 400 ? 'answered with an error (HTTP ' + status + ')' : 'sent an empty page';
    return { deliver: false, kind: 'error', text, record: instanceLevel(status) || (status >= 200 && status < 300) ? rec('down') : null };
  }

  /**
   * The results of one visit to the page, [{ url, record }] for the instances that were asked and said something about themselves, as the
   * health memory should hold them. Each is its own instance's result: one instance failing says nothing about another.
   */
  function tally(tried) {
    return tried.filter((t) => t.verdict.record).map((t) => Object.assign({ url: t.instance }, t.verdict.record));
  }

  /** The domains (with their subdomains) of the site that `url` belongs to, built in or a custom redirect, or [] when it is neither. */
  function exemptDomains(url, settings) {
    let host;
    try { host = new URL(url).hostname; } catch { return []; }
    const site = PP.siteForHost(host);
    if (site) return site.hosts.map((h) => (h.startsWith('*.') ? h.slice(2) : h));
    const rule = PP.ruleForHost(settings, host);
    return rule ? [rule.source.startsWith('*.') ? rule.source.slice(2) : rule.source] : [];
  }

  // ---- the address of the page that opens a front end ----

  /** hop?o=<address>, optionally hop?skip=<instance,instance>&o=<address>. The address is last and is not encoded: the redirect rules put it there as it is. */
  function hopUrl(hop, original, skip) {
    return hop + '?' + (skip && skip.length ? 'skip=' + encodeURIComponent(skip.join(',')) + '&' : '') + 'o=' + original;
  }

  /** { original, skip } from the query of the page's address, or null. */
  function parseHop(search) {
    const m = /^\?(?:skip=([^&]*)&)?o=(.+)$/.exec(String(search));
    if (!m) return null;
    let skip = [];
    try { skip = m[1] ? decodeURIComponent(m[1]).split(',').filter(Boolean).slice(0, 12) : []; } catch { return null; }
    return { original: m[2], skip };
  }

  /** True when this tab was handed from the page to an instance and back, LIMITS.loopHops times within LIMITS.loopMs. `times` are the hand-off times. */
  function looping(times, now) {
    return times.filter((t) => now - t < LIMITS.loopMs).length >= LIMITS.loopHops;
  }

  const api = { LIMITS, standing, order, plan, judge, tally, exemptDomains, hopUrl, parseHop, looping };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PPFailover = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
