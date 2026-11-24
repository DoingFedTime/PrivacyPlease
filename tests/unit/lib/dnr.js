'use strict';
// A small model of how Chrome applies dynamic declarativeNetRequest rules to a main-frame navigation, enough to compare the
// rules built for Chrome with what the Firefox handler does. The browser suite checks the real thing.

function removeParams(url, names) {
  const hash = url.indexOf('#');
  const base = hash < 0 ? url : url.slice(0, hash);
  const frag = hash < 0 ? '' : url.slice(hash);
  const q = base.indexOf('?');
  if (q < 0) return url;
  const kept = base.slice(q + 1).split('&').filter((pair) => !names.includes(pair.split('=')[0]));
  return base.slice(0, q) + (kept.length ? '?' + kept.join('&') : '') + frag;
}

function simulate(rules, url, maxHops = 16) {
  const ordered = rules.slice().sort((a, b) => b.priority - a.priority);
  let cur = url;
  for (let hop = 0; hop < maxHops; hop++) {
    let matched = null;
    for (const r of ordered) {
      if (!r.condition.resourceTypes.includes('main_frame')) continue;
      const re = new RegExp(r.condition.regexFilter, r.condition.isUrlFilterCaseSensitive === true ? '' : 'i');
      const m = re.exec(cur);
      if (m) { matched = { r, m }; break; }
    }
    if (!matched || matched.r.action.type === 'allow') break;
    const { r, m } = matched;
    const redirect = r.action.redirect;
    if (redirect.transform) {
      const next = removeParams(cur, redirect.transform.queryTransform.removeParams);
      if (next === cur) break;
      cur = next;
    } else {
      const target = redirect.regexSubstitution.replace(/\\(\d)/g, (_, n) => (m[n] === undefined ? '' : m[n]));
      cur = cur.slice(0, m.index) + target + cur.slice(m.index + m[0].length);
      break; // a regexSubstitution target is an instance address; nothing of ours matches it
    }
  }
  return cur === url ? null : cur;
}

module.exports = { simulate, removeParams };
