/* Privacy Please migration: reads the settings that versions 1.0.x kept in storage.sync and turns them into current settings.
 * Firefox 1.0.0 to 1.0.4 stored { redirectSettings: { site: { enabled, preferredInstance } } }.
 * Chrome 1.0.x stored { extensionEnabled, siteSettings: { site: { enabled, preferredInstance, customInstances, instances } } }.
 * Needs core.js (PP) first. Classic script: sets globalThis.PPMigrate in the browser, module.exports under Node. */
(function (root) {
  'use strict';
  const PP = typeof module !== 'undefined' && module.exports ? require('./core.js') : root.PP;

  // Every instance address that 1.0.x offered in its own lists. A saved choice that is on this list was picked from a
  // menu; one that is not on it was typed in by the user (1.0.4 on Firefox saved such a choice without its list entry).
  const LEGACY_INSTANCES = new Set([
    'https://beatbump.io', 'https://beatbump.ml', 'https://code.whatever.social', 'https://cringe.whatever.social',
    'https://d.opnxng.com', 'https://eu.safereddit.com', 'https://id.420129.xyz', 'https://imdb.nerdvpn.de',
    'https://imginn.com', 'https://imgur.artemislena.eu', 'https://inv.nadeko.net', 'https://inv.riverside.rocks',
    'https://invidio.us', 'https://invidious.kavin.rocks', 'https://invidious.nerdvpn.de',
    'https://invidious.snopyta.org', 'https://l.opnxng.com', 'https://libredd.it', 'https://libreddit.kavin.rocks',
    'https://libreddit.privacydev.net', 'https://libreddit.spike.codes', 'https://libremdb.canine.tools',
    'https://libremdb.catsarch.com', 'https://libremdb.iket.me', 'https://librey.sny.sh', 'https://lightbrd.com',
    'https://lingva.garudalinux.org', 'https://lingva.lunar.icu', 'https://lingva.ml',
    'https://lingva.pussthecat.org', 'https://lmdb.bloat.cat', 'https://lr.ptr.moe', 'https://m.facebook.com',
    'https://m.opnxng.com', 'https://music.invidious.io', 'https://music.yewtu.be', 'https://music.youtube.com',
    'https://nitter.1d4.us', 'https://nitter.42l.fr', 'https://nitter.fdn.fr', 'https://nitter.net',
    'https://nitter.poast.org', 'https://nitter.privacyredirect.com', 'https://nitter.pussthecat.org',
    'https://nitter.space', 'https://nitter.tiekoetter.com', 'https://pb.bloat.cat', 'https://pb.cleberg.net',
    'https://priv.au', 'https://priviblur.canine.tools', 'https://priviblur.pussthecat.org',
    'https://priviblur.thebunny.zone', 'https://proxigram.herokuapp.com', 'https://proxigram.lunar.icu',
    'https://proxitok.belloworld.it', 'https://proxitok.herokuapp.com', 'https://proxitok.lunar.icu',
    'https://proxitok.privacydev.net', 'https://proxitok.pussthecat.org', 'https://q.opnxng.com',
    'https://qt.bloat.cat', 'https://quetre.blackdrgn.nl', 'https://quetre.canine.tools', 'https://quetre.iket.me',
    'https://quetre.pussthecat.org', 'https://r.opnxng.com', 'https://reddit.adminforge.de',
    'https://reddit.idevicehacked.com', 'https://reddit.lol', 'https://reddit.nerdvpn.de',
    'https://reddit.rtrace.io', 'https://redlib.4o1x5.dev', 'https://redlib.catsarch.com',
    'https://redlib.freedit.eu', 'https://redlib.minihoot.site', 'https://redlib.orangenet.cc',
    'https://redlib.perennialte.ch', 'https://redlib.privacyredirect.com', 'https://redlib.privadency.com',
    'https://redlib.tux.pizza', 'https://rimgo.bloat.cat', 'https://rimgo.bus-hit.me',
    'https://rimgo.pussthecat.org', 'https://rimgo.totaldarkness.net', 'https://rl.blitzw.in',
    'https://rl.bloat.cat', 'https://safereddit.com', 'https://safetwitch.drgns.space',
    'https://scribe.nixnet.services', 'https://scribe.privacyredirect.com', 'https://scribe.rawbit.ninja',
    'https://scribe.rip', 'https://search.disroot.org', 'https://search.funami.tech', 'https://search.liv.town',
    'https://search.privacytools.io', 'https://search.rhscz.eu', 'https://searx.be', 'https://searx.space',
    'https://searx.tuxcloud.net', 'https://simplytranslate.aketawi.space', 'https://simplytranslate.ducks.party',
    'https://simplytranslate.org', 'https://st.adast.dk', 'https://tb.opnxng.com', 'https://teddit.ggc-project.de',
    'https://teddit.net', 'https://tok.adminforge.de', 'https://tok.artemislena.eu',
    'https://translate.plausibility.cloud', 'https://translate.projectsegfau.lt', 'https://tumblr.nerdvpn.de',
    'https://xcancel.com', 'https://yewtu.be'
  ]);

  // Services that 1.0.x redirected and that have no working privacy front end now. Chrome 1.0.x never offered Facebook.
  const REMOVED = [
    { key: 'instagram.com', label: 'Instagram', chrome: true },
    { key: 'tiktok.com', label: 'TikTok', chrome: true },
    { key: 'facebook.com', label: 'Facebook', chrome: false },
    { key: 'imdb.com', label: 'IMDb', chrome: true },
    { key: 'quora.com', label: 'Quora', chrome: true }
  ];

  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  /**
   * `sync` is what storage.sync held (keys redirectSettings, extensionEnabled, siteSettings); `platform` is 'chrome' or 'firefox'.
   * Returns { found: false } when there is nothing from an older version, otherwise
   *   { found: true, settings, removed: [label], replaced: [{ label, from, to }] }
   * where `removed` lists the dropped services the user had switched on and `replaced` the chosen instances that are no longer offered.
   */
  function fromLegacy(sync, platform) {
    const src = isObject(sync) ? sync : {};
    const firefoxShape = isObject(src.redirectSettings) ? src.redirectSettings : null;
    const chromeShape = isObject(src.siteSettings) ? src.siteSettings : null;
    if (!firefoxShape && !chromeShape && typeof src.extensionEnabled !== 'boolean') return { found: false };
    const saved = firefoxShape || chromeShape || {};
    const hasSavedSites = !!(firefoxShape || chromeShape);

    const stored = { siteSettings: {} };
    if (typeof src.extensionEnabled === 'boolean') stored.extensionEnabled = src.extensionEnabled;
    const wanted = {};
    for (const site of PP.SITES) {
      const prev = saved[site.key];
      if (!isObject(prev)) continue;
      const entry = { enabled: prev.enabled, customInstances: Array.isArray(prev.customInstances) ? prev.customInstances.slice() : [] };
      const chosen = PP.normalizeInstance(prev.preferredInstance);
      if (chosen) {
        wanted[site.key] = chosen;
        // Typed in by the user and not saved with a list entry: keep it as a custom instance.
        if (!site.instances.includes(chosen) && !entry.customInstances.includes(chosen) && !LEGACY_INSTANCES.has(chosen)) entry.customInstances.push(chosen);
        entry.preferredInstance = chosen;
      }
      stored.siteSettings[site.key] = entry;
    }
    const settings = PP.normalize(stored);

    const replaced = [];
    for (const site of PP.SITES) {
      const chosen = wanted[site.key];
      if (chosen && settings.siteSettings[site.key].preferredInstance !== chosen) {
        replaced.push({ label: site.label, from: chosen, to: settings.siteSettings[site.key].preferredInstance });
      }
    }

    const removed = [];
    if (settings.extensionEnabled) {
      for (const r of REMOVED) {
        if (platform === 'chrome' && !r.chrome) continue;
        const prev = saved[r.key];
        // Saved settings list every service the version offered, so a missing entry means it was not offered.
        if (hasSavedSites ? isObject(prev) && prev.enabled !== false : true) removed.push(r.label);
      }
    }
    return { found: true, settings, removed, replaced };
  }

  /** The services an untouched 1.0.x install was redirecting that are gone now. */
  function defaultRemoved(platform) {
    return REMOVED.filter((r) => platform !== 'chrome' || r.chrome).map((r) => r.label);
  }

  /**
   * The note to show after an update from 1.0.x, or null: the services that are gone, the chosen instances that were replaced,
   * and that tracking cleanup is now on (it did not exist before). `migration` is the result of fromLegacy (or null);
   * `previousVersion` comes from the install event and covers people who never saved a setting, so nothing was migrated.
   */
  function updateNotice(migration, previousVersion, platform) {
    const migrated = !!(migration && migration.found);
    if (!migrated && !String(previousVersion || '').startsWith('1.0.')) return null;
    return {
      removed: migrated ? migration.removed.slice() : defaultRemoved(platform),
      replaced: migrated ? migration.replaced.map((r) => ({ label: r.label, from: r.from, to: r.to })) : [],
      tracking: true
    };
  }

  const PPMigrate = { LEGACY_INSTANCES, REMOVED, fromLegacy, defaultRemoved, updateNotice };
  if (typeof module !== 'undefined' && module.exports) module.exports = PPMigrate;
  else root.PPMigrate = PPMigrate;
})(typeof globalThis !== 'undefined' ? globalThis : this);
