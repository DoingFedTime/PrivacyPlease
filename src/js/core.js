/* Privacy Please core: the site table and every pure function that decides where a URL goes.
 * One source of truth for both browsers:
 *   Chrome  : buildDnrRules(settings) -> declarativeNetRequest dynamic rules (regexFilter + regexSubstitution, RE2 syntax)
 *   Firefox : computeRedirect(url, settings) -> webRequest blocking handler
 * tests/unit checks that the two agree for every rule.
 * Classic script: sets globalThis.PP in the browser, module.exports under Node. */
(function (root) {
  'use strict';

  const MAX_CUSTOM = 10;       // custom instances per site
  const MAX_RULES = 50;        // custom redirects (a source site and the address it goes to)
  const MAX_IMPORT_ENTRIES = 100; // addresses read per site from an imported file
  const MAX_INSTANCE_LEN = 200;
  // How a site picks its instance. fixed: the one chosen in Options. auto: the chosen one, until a check shows it does not serve
  // content and another instance does, then that one (and it stays until the same happens to it). random: one of the instances
  // that served content in the last check, drawn once per browser session.
  const MODES = ['fixed', 'auto', 'random'];
  // What a check can say about an instance, best first (rankOf is the position). Results older than HEALTH_MAX_AGE_MS count as unknown.
  // `redirects` is an instance that answered with a redirect, which the check does not follow: it may be fine (a move from / to /home,
  // from http to https) or may send people to another server, and the check cannot tell which, so it is not called down.
  const HEALTH_STATES = ['content', 'challenge', 'redirects', 'down'];
  const HEALTH_MAX_AGE_MS = 14 * 24 * 3600 * 1000;
  const CHECK_GAP_MS = 1000;   // at most one request a second while checking
  // What real use found (a page opened through an instance, see failover.js) counts for less than a check, because one failure may be a
  // blip. Each instance has its own back-off: after a failure it is left for BACKOFF_BASE_MS, after the next one for four times as long,
  // and so on up to BACKOFF_MAX_MS. An instance in back-off is only tried after the others, never left out, so a short outage of every
  // instance costs a moment and not the site. A failure that comes more than FAIL_FORGET_MS after the last one starts the count again.
  const BACKOFF_BASE_MS = 30 * 1000;
  const BACKOFF_MAX_MS = 30 * 60 * 1000;
  const FAIL_FORGET_MS = 6 * 3600 * 1000;
  const MAX_FAILS = 10;
  const NOTE_MS = 30 * 60 * 1000; // how long Auto believes a page opened through an instance that only redirected or showed a bot check that solves itself
  const MAX_HEALTH = 300;      // instances kept in the health memory, oldest dropped first
  const MAX_REASON_LEN = 90;
  // Query parameters that only exist to follow you around. Removed on redirect when "remove tracking" is on.
  // Values that matter to the page (YouTube v= and t=, search q=) are never in this list.
  const TRACKING_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name', 'utm_brand',
    'utm_social', 'fbclid', 'gclid', 'gclsrc', 'dclid', 'msclkid', 'yclid', 'igshid', 'igsh', 'mc_cid', 'mc_eid', '_ga', '_gl',
    'ref_src', 'ref_url', 'wt_mc', 'ocid'];

  /** Google Translate: sl, tl and text in any order, any may be missing (sl defaults to auto, tl to en). One rule per order. */
  function translateRules() {
    const rules = [];
    const keys = ['sl', 'tl', 'text'];
    const perms = (arr) => (arr.length <= 1 ? [arr] : arr.flatMap((k, i) => perms(arr.filter((_, j) => j !== i)).map((r) => [k].concat(r))));
    const subsets = [keys, ['sl', 'tl'], ['sl', 'text'], ['tl', 'text'], ['text']];
    for (const subset of subsets) {
      for (const order of perms(subset)) {
        let regex = '^https?://translate\\.google\\.com/?\\?';
        order.forEach((k, i) => { regex += (i === 0 ? '(?:[^#]*&)?' : '(?:&[^#]*)?&') + k + '=([^&#]*)'; });
        regex += '[^#]*';
        const g = (k) => '\\' + (order.indexOf(k) + 1);
        const to = '{I}/' + (order.includes('sl') ? g('sl') : 'auto') + '/' + (order.includes('tl') ? g('tl') : 'en') + (order.includes('text') ? '/' + g('text') : '');
        // `once`: the pattern tries every way to pick sl, tl and text out of the query, which takes cubic time in a JavaScript regex
        // when a key is repeated many times in a long address. Firefox therefore skips these rules for an address that repeats one.
        rules.push({ regex, to, once: keys });
      }
    }
    rules.push({ regex: '^https?://translate\\.google\\.com(?:[/?#].*)?$', to: '{I}/' });
    return rules;
  }

  // SoundCloud pages that need an account or that no front end has. Chrome compiles a pattern with RE2 and refuses one that comes to more than
  // 2KB, which a single list of all these names does, so the names are cut into rules of five (checked with declarativeNetRequest.isRegexSupported).
  const SOUNDCLOUD_OWN = ['you', 'stream', 'feed', 'discover', 'upload', 'settings', 'notifications', 'messages', 'pages', 'charts', 'logout', 'signin',
    'jobs', 'terms-of-use', 'imprint', 'popular', 'mobile', 'download', 'people', 'creators', 'company', 'go', 'pro', 'connect', 'legal', 'apps', 'help'];
  function soundcloudAllows() {
    const rules = [];
    for (let i = 0; i < SOUNDCLOUD_OWN.length; i += 5) {
      rules.push({ allow: true, regex: '^https?://(?:www\\.|m\\.)?soundcloud\\.com/(?:' + SOUNDCLOUD_OWN.slice(i, i + 5).join('|') + ')(?:[/?#].*)?$' });
    }
    rules.push({ allow: true, regex: '^https?://(?:www\\.|m\\.)?soundcloud\\.com/search/.*$' });
    return rules;
  }

  const NITTER = ['https://nitter.tiekoetter.is', 'https://nitter.space', 'https://lightbrd.com'];

  // Shown on the card of a site that has `noPublicInstance`: it ships switched off, because no public instance of its front end
  // served the sample page when the list was last checked. The user turns it on, with an instance of their own.
  const NO_INSTANCE_NOTE = 'No public instance worked when this version was released; add your own to use it.';

  // Order matters: earlier rules win (the DNR priority is derived from the position).
  // A rule is { allow: true, regex } (leave the URL alone) or { regex, to } where {I} is the chosen
  // instance and \1 \2 are capture groups. Regexes must stay inside the RE2 subset (no lookahead).
  // declarativeNetRequest only replaces the part of the URL the regex matched and keeps the rest, so every
  // redirect regex must consume the whole URL (up to a #fragment); tests/unit enforces it.
  // `sample` is one page of the kind the front end serves, which a check asks for after the home page (null: the home page only).
  const SITES = [
    {
      key: 'youtube.com', label: 'YouTube', frontend: 'Invidious',
      sample: '/watch?v=dQw4w9WgXcQ',
      hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com'],
      track: '^https?://(?:www\\.|m\\.)?youtube\\.com/',
      trackParams: ['si', 'feature', 'pp'],
      instances: ['https://invidious.tiekoetter.com', 'https://inv.nadeko.net', 'https://yewtu.be', 'https://yt.chocolatemoo53.com', 'https://invidious.nerdvpn.de'],
      rules: [
        // YouTube's own "you are leaving YouTube" link wrapper has no Invidious equivalent.
        { allow: true, regex: '^https?://(?:www\\.|m\\.)?youtube\\.com/redirect(?:[/?#].*)?$' },
        { regex: '^https?://(?:www\\.|m\\.)?youtube\\.com(/.*)$', to: '{I}\\1' }
      ]
    },
    {
      key: 'music.youtube.com', label: 'YouTube Music', frontend: 'Beatbump',
      sample: '/explore',
      hosts: ['music.youtube.com'],
      track: '^https?://music\\.youtube\\.com/',
      trackParams: ['si', 'feature', 'pp'],
      instances: ['https://beatbump.io'],
      noPublicInstance: true,
      rules: [{ regex: '^https?://music\\.youtube\\.com(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'twitter.com', label: 'Twitter', frontend: 'Nitter',
      sample: '/jack',
      hosts: ['twitter.com', 'www.twitter.com', 'mobile.twitter.com'],
      track: '^https?://(?:www\\.|mobile\\.)?twitter\\.com/',
      trackParams: ['s', 't'],
      instances: NITTER,
      rules: [{ regex: '^https?://(?:www\\.|mobile\\.)?twitter\\.com(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'x.com', label: 'X', frontend: 'Nitter',
      sample: '/jack',
      hosts: ['x.com', 'www.x.com'],
      track: '^https?://(?:www\\.)?x\\.com/',
      trackParams: ['s', 't'],
      instances: NITTER,
      rules: [{ regex: '^https?://(?:www\\.)?x\\.com(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'reddit.com', label: 'Reddit', frontend: 'Redlib',
      sample: '/r/privacy',
      hosts: ['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com', 'np.reddit.com'],
      track: '^https?://(?:www\\.|old\\.|new\\.|np\\.)?reddit\\.com/',
      trackParams: ['share_id', 'ref', 'ref_source', 'rdt', 'correlation_id'],
      instances: ['https://redlib.zanity.net', 'https://redlib.reallyaweso.me', 'https://redlib.hbubli.cc', 'https://redlib.utilibre.org',
        'https://safereddit.com', 'https://red.artemislena.eu', 'https://redlib.catsarch.com', 'https://redlib.privadency.com',
        'https://redlib.thepixora.com'],
      rules: [{ regex: '^https?://(?:www\\.|old\\.|new\\.|np\\.)?reddit\\.com(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'translate.google.com', label: 'Google Translate', frontend: 'Lingva',
      sample: '/en/de/hello',
      hosts: ['translate.google.com'],
      instances: ['https://lingva.ml', 'https://lingva.garudalinux.org'],
      noPublicInstance: true,
      track: '^https?://translate\\.google\\.com/',
      trackParams: [],
      rules: translateRules()
    },
    {
      key: 'google.com', label: 'Google Search', frontend: 'SearXNG',
      sample: '/search?q=privacy',
      hosts: ['google.com', 'www.google.com'],
      track: '^https?://(?:www\\.)?google\\.com/search',
      trackTail: '\\?',
      trackParams: [],
      instances: ['https://paulgo.io', 'https://sear.lurx.net', 'https://search.unredacted.org', 'https://search.inetol.net',
        'https://searx.tsmdt.de', 'https://search.einfachzocken.eu', 'https://search.rhscz.eu', 'https://search.disroot.org', 'https://searx.be'],
      // Searches only. Maps, Drive, Mail, the home page and everything else stay on Google.
      rules: [{ regex: '^https?://(?:www\\.)?google\\.com/search\\?(?:[^#]*&)?q=([^&#]*)[^#]*', to: '{I}/search?q=\\1' }]
    },
    {
      key: 'medium.com', label: 'Medium', frontend: 'Scribe',
      sample: null,
      hosts: ['medium.com', 'www.medium.com'],
      track: '^https?://(?:www\\.)?medium\\.com/',
      trackParams: ['source', 'sk'],
      instances: ['https://scribe.rawbit.ninja'],
      rules: [{ regex: '^https?://(?:www\\.)?medium\\.com(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'imgur.com', label: 'Imgur', frontend: 'rimgo',
      sample: '/user/imgur',
      hosts: ['imgur.com', 'www.imgur.com'],
      track: '^https?://(?:www\\.)?imgur\\.com/',
      trackParams: [],
      instances: ['https://rimgo.reallyaweso.me', 'https://rimgo.catsarch.com', 'https://rimgo.canine.tools', 'https://r.opnxng.com', 'https://imgur.artemislena.eu'],
      rules: [{ regex: '^https?://(?:www\\.)?imgur\\.com(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'stackoverflow.com', label: 'Stack Overflow', frontend: 'AnonymousOverflow',
      sample: '/questions/11227809/why-is-processing-a-sorted-array-faster-than-processing-an-unsorted-array',
      hosts: ['stackoverflow.com', 'www.stackoverflow.com'],
      // Added after 1.0.x, like Wikipedia: a required host would make Firefox ask for it again on update and Chrome switch the
      // extension off until the user agrees, so the permission is asked for from a button in Options.
      optional: true,
      track: '^https?://(?:www\\.)?stackoverflow\\.com/questions/[0-9]',
      trackParams: [],
      instances: ['https://overflow.hostux.net'],
      noPublicInstance: true,
      // AnonymousOverflow only serves question pages.
      rules: [{ regex: '^https?://(?:www\\.)?stackoverflow\\.com(/questions/[0-9].*)$', to: '{I}\\1' }]
    },
    {
      key: 'wikipedia.org', label: 'Wikipedia', frontend: 'Wikiless',
      sample: '/wiki/Privacy?lang=en',
      hosts: ['*.wikipedia.org'],
      // Added after 1.0.x: asking for it at update time would make Chrome switch the extension off until the user agrees,
      // so the browser permission is requested from a button in Options instead.
      optional: true,
      track: '^https?://[a-z-]+\\.wikipedia\\.org/wiki/',
      trackParams: [],
      instances: ['https://wikiless.tiekoetter.com', 'https://wikiless.rawbit.ninja'],
      // en.wikipedia.org/wiki/Foo -> instance/wiki/Foo?lang=en. Only article pages: Wikiless has no search or editor.
      rules: [
        { regex: '^https?://([a-z-]+)(?:\\.m)?\\.wikipedia\\.org(/wiki/[^?#]*)\\?([^#]*)', to: '{I}\\2?lang=\\1&\\3' },
        { regex: '^https?://([a-z-]+)(?:\\.m)?\\.wikipedia\\.org(/wiki/[^?#]*)$', to: '{I}\\2?lang=\\1' }
      ]
    },
    {
      key: 'tumblr.com', label: 'Tumblr', frontend: 'Priviblur',
      sample: '/staff',
      hosts: ['tumblr.com', '*.tumblr.com'],
      optional: true, // added after 1.0.x: see Stack Overflow
      track: '^https?://(?:(?:www\\.)?tumblr\\.com|[a-z0-9-]+\\.tumblr\\.com)/',
      trackParams: [],
      instances: ['https://priviblur.canine.tools', 'https://tumblr.nerdvpn.de', 'https://priviblur.privadency.com'],
      rules: [
        { regex: '^https?://(?:www\\.)?tumblr\\.com(/.*)$', to: '{I}\\1' },
        // blog.tumblr.com/post/1 -> instance/blog/post/1
        { regex: '^https?://([a-z0-9-]+)\\.tumblr\\.com(/.*)$', to: '{I}/\\1\\2' }
      ]
    },
    {
      key: 'twitch.tv', label: 'Twitch', frontend: 'SafeTwitch',
      sample: '/twitch',
      hosts: ['twitch.tv', 'www.twitch.tv'],
      optional: true, // added after 1.0.x: see Stack Overflow
      track: '^https?://(?:www\\.)?twitch\\.tv/',
      trackParams: [],
      instances: ['https://safetwitch.darkness.services', 'https://safetwitch.ducks.party'],
      rules: [{ regex: '^https?://(?:www\\.)?twitch\\.tv(/.*)$', to: '{I}\\1' }]
    },
    {
      key: 'genius.com', label: 'Genius', frontend: 'Intellectual and Dumb',
      sample: '/Naughty-boy-la-la-la-lyrics',
      hosts: ['genius.com', 'www.genius.com'],
      optional: true, // added in 1.2: see Stack Overflow
      track: '^https?://(?:www\\.)?genius\\.com/',
      trackParams: [],
      instances: ['https://intellectual.insprill.net', 'https://dumb.bloat.cat', 'https://dumb.artemislena.eu', 'https://intellectual.catsarch.com'],
      // Song pages and album pages only: the artist pages, search and articles are not served the same way by both front ends.
      rules: [
        { regex: '^https?://(?:www\\.)?genius\\.com(/[^/?#]+-lyrics)([?#].*)?$', to: '{I}\\1\\2' },
        { regex: '^https?://(?:www\\.)?genius\\.com(/albums/[^/?#]+/[^/?#]+)([?#].*)?$', to: '{I}\\1\\2' }
      ]
    },
    {
      key: 'goodreads.com', label: 'Goodreads', frontend: 'BiblioReads',
      sample: '/book/show/4671.The_Great_Gatsby',
      hosts: ['goodreads.com', 'www.goodreads.com'],
      optional: true,
      track: '^https?://(?:www\\.)?goodreads\\.com/',
      trackParams: [],
      instances: ['https://br.bloat.cat', 'https://biblioreads.ducks.party', 'https://biblioreads.utilibre.org', 'https://biblioreads.canine.tools'],
      rules: [
        { regex: '^https?://(?:www\\.)?goodreads\\.com(/(?:book/show|author/show|author/list|series|quotes|list/show)(?:[/?#].*)?)$', to: '{I}\\1' },
        { regex: '^https?://(?:www\\.)?goodreads\\.com(/work/(?:editions|quotes|questions)(?:[/?#].*)?)$', to: '{I}\\1' },
        { regex: '^https?://(?:www\\.)?goodreads\\.com/search\\?(?:[^#]*&)?q=([^&#]*)[^#]*', to: '{I}/search/\\1' }
      ]
    },
    {
      key: 'ultimate-guitar.com', label: 'Ultimate Guitar', frontend: 'Freetar',
      sample: '/tab/oasis/wonderwall-chords-27596',
      hosts: ['ultimate-guitar.com', 'www.ultimate-guitar.com', 'tabs.ultimate-guitar.com'],
      optional: true,
      track: '^https?://(?:www\\.|tabs\\.)?ultimate-guitar\\.com/',
      trackParams: [],
      instances: ['https://tabs.adast.dk', 'https://freetar.habedieeh.re', 'https://tabs.utilibre.org', 'https://freetar.de'],
      // Chords, tabs, bass, drums and ukulele pages; Pro, Power and Official tabs, videos and the rest stay on Ultimate Guitar.
      rules: [
        { regex: '^https?://(?:www\\.|tabs\\.)?ultimate-guitar\\.com(/tab/[^/?#]+/[^/?#]+-(?:chords|tabs|bass|drums|ukulele)-[0-9]+)/?(?:[?#].*)?$', to: '{I}\\1' },
        { regex: '^https?://(?:www\\.)?ultimate-guitar\\.com/search\\.php\\?(?:[^#]*&)?value=([^&#]*)[^#]*', to: '{I}/search?search_term=\\1' }
      ]
    },
    {
      key: 'soundcloud.com', label: 'SoundCloud', frontend: 'soundcloak',
      sample: '/soundcloud',
      hosts: ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'],
      optional: true,
      track: '^https?://(?:www\\.|m\\.)?soundcloud\\.com/',
      trackParams: ['si'],
      instances: ['https://soundcloak.nadeko.net', 'https://sc2.maid.zone'],
      // Pages that need an account (your stream, uploads, settings) and the typed searches stay on SoundCloud.
      rules: soundcloudAllows().concat([
        { regex: '^https?://(?:www\\.|m\\.)?soundcloud\\.com/search\\?(?:[^#]*&)?q=([^&#]*)[^#]*', to: '{I}/search?q=\\1' },
        { regex: '^https?://on\\.soundcloud\\.com/([A-Za-z0-9]+)/?(?:[?#].*)?$', to: '{I}/on/\\1' },
        { regex: '^https?://(?:www\\.|m\\.)?soundcloud\\.com(/[^/?#]+(?:/[^?#]*)?)([?#].*)?$', to: '{I}\\1\\2' }
      ])
    },
    {
      key: 'pixiv.net', label: 'Pixiv', frontend: 'Vixipy',
      sample: '/users/11',
      hosts: ['pixiv.net', 'www.pixiv.net'],
      optional: true,
      track: '^https?://(?:www\\.)?pixiv\\.net/',
      trackParams: [],
      instances: ['https://vx.maid.zone', 'https://vixipy.kogasa.tatar', 'https://vx2.maid.zone'],
      // Artworks, users (with their illustrations and manga) and tags; a language folder such as /en/ is dropped.
      rules: [
        { regex: '^https?://(?:www\\.)?pixiv\\.net/(?:[a-z]{2}(?:_[a-z]{2})?/)?(artworks/[0-9]+)/?([?#].*)?$', to: '{I}/\\1\\2' },
        { regex: '^https?://(?:www\\.)?pixiv\\.net/(?:[a-z]{2}(?:_[a-z]{2})?/)?(users/[0-9]+(?:/(?:illustrations|manga))?)/?([?#].*)?$', to: '{I}/\\1\\2' },
        { regex: '^https?://(?:www\\.)?pixiv\\.net/(?:[a-z]{2}(?:_[a-z]{2})?/)?(tags/[^/?#]+(?:/(?:artworks|illustrations|manga|novels))?)/?([?#].*)?$', to: '{I}/\\1\\2' }
      ]
    },
    {
      key: 'tenor.com', label: 'Tenor', frontend: 'Mezzo',
      sample: '/view/hmm-suspect-gif-22611582',
      hosts: ['tenor.com', 'www.tenor.com'],
      optional: true,
      track: '^https?://(?:www\\.)?tenor\\.com/',
      trackParams: [],
      instances: ['https://tenor.nadeko.net', 'https://tenor.fsky.io'],
      rules: [{ regex: '^https?://(?:www\\.)?tenor\\.com(/view/[^/?#]+)([?#].*)?$', to: '{I}\\1\\2' }]
    }
  ];

  const SITE_BY_KEY = Object.fromEntries(SITES.map((s) => [s.key, s]));

  const patternsOf = (sites) => sites.flatMap((s) => s.hosts.map((h) => '*://' + h + '/*'));

  /** Every host match pattern the extension can act on (the Firefox request filter). */
  function matchPatterns() {
    return patternsOf(SITES);
  }

  /** The patterns every install gets: manifest host_permissions. */
  function requiredPatterns() {
    return patternsOf(SITES.filter((s) => !s.optional));
  }

  /** The patterns the user grants from a button: manifest optional_host_permissions. */
  function optionalPatterns() {
    return patternsOf(SITES.filter((s) => s.optional));
  }

  /** Accepts an https URL and returns "https://host[:port][/path]" without trailing slash; null if unusable. */
  function normalizeInstance(input) {
    if (typeof input !== 'string') return null;
    let u;
    try { u = new URL(input.trim()); } catch { return null; }
    if (u.href.length > MAX_INSTANCE_LEN) return null;
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password || u.search || u.hash) return null;
    if (u.hostname.indexOf('.') < 0) return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  }

  /** True when none of `keys` (any case) appears twice in the query of `url`. Linear in the length of the address. */
  function paramsOnce(url, keys) {
    const q = url.indexOf('?');
    if (q < 0) return true;
    const h = url.indexOf('#');
    if (h >= 0 && h < q) return true;
    const seen = new Set();
    for (const pair of url.slice(q + 1, h < 0 ? url.length : h).split('&')) {
      const k = pair.split('=')[0].toLowerCase();
      if (keys.indexOf(k) < 0) continue;
      if (seen.has(k)) return false;
      seen.add(k);
    }
    return true;
  }

  function matchRule(rule, url) {
    if (rule.once && !paramsOnce(url, rule.once)) return null;
    // Tracking rules are case sensitive on purpose: removeParams only removes the exact key.
    return new RegExp(rule.regex, rule.track ? '' : 'i').exec(url);
  }

  /** Replaces the matched part of `url` with the template, like declarativeNetRequest regexSubstitution does. */
  function expand(template, instance, m, url) {
    const target = template.replace(/\{I\}/g, instance).replace(/\\(\d)/g, (_, n) => (m[n] === undefined ? '' : m[n]));
    return url.slice(0, m.index) + target + url.slice(m.index + m[0].length);
  }

  /** Removes the named query parameters (exact, case-sensitive keys) and keeps everything else byte for byte. */
  function stripParams(url, names) {
    const hash = url.indexOf('#');
    const base = hash < 0 ? url : url.slice(0, hash);
    const frag = hash < 0 ? '' : url.slice(hash);
    const q = base.indexOf('?');
    if (q < 0) return url;
    const kept = base.slice(q + 1).split('&').filter((pair) => !names.includes(pair.split('=')[0]));
    return base.slice(0, q) + (kept.length ? '?' + kept.join('&') : '') + frag;
  }

  // Chrome refuses a regexFilter that compiles to more than 2KB, which about 8 alternatives of this shape already do
  // (checked with declarativeNetRequest.isRegexSupported). So the trigger is split into several rules, each of which removes the full list.
  const TRACK_CHUNK = 5;

  /** The tracking rules for a site: match only a URL of the kind the site redirects that really carries one of the parameters. */
  function trackingRules(site) {
    const names = TRACKING_PARAMS.concat(site.trackParams || []);
    const tail = site.trackTail || '[^#?]*\\?';
    const rules = [];
    for (let i = 0; i < names.length; i += TRACK_CHUNK) {
      rules.push({ track: true, params: names, regex: site.track + tail + '(?:[^#]*&)?(?:' + names.slice(i, i + TRACK_CHUNK).join('|') + ')=' });
    }
    return rules;
  }

  /**
   * Every active rule in priority order (first wins): per site allow rules, then the tracking rule, then the redirects, then the
   * same for each custom redirect. `instance` is the address the rule sends to (the chosen instance, or the custom target).
   */
  function activeRules(settings) {
    if (!settings.extensionEnabled) return [];
    const out = [];
    for (const site of SITES) {
      const cfg = settings.siteSettings[site.key];
      if (!cfg || !cfg.enabled) continue;
      const allows = site.rules.filter((r) => r.allow);
      const redirects = site.rules.filter((r) => !r.allow);
      for (const r of allows) out.push({ site, rule: r, instance: cfg.preferredInstance });
      if (settings.stripTracking) for (const r of trackingRules(site)) out.push({ site, rule: r, instance: cfg.preferredInstance });
      for (const r of redirects) out.push({ site, rule: r, instance: cfg.preferredInstance });
    }
    for (const custom of usableRules(settings)) {
      const site = customSite(custom);
      if (settings.stripTracking) for (const r of trackingRules(site)) out.push({ site, rule: r, instance: custom.target });
      for (const r of site.rules) out.push({ site, rule: r, instance: custom.target });
    }
    return out;
  }

  /** What the site's own redirect rules do with `url` (ignoring settings and tracking): the target for `instance`, or null. */
  function redirectForSite(site, url, instance) {
    for (const rule of site.rules) {
      const m = matchRule(rule, url);
      if (!m) continue;
      return rule.allow ? null : expand(rule.to, instance, m, url);
    }
    return null;
  }

  /**
   * The site whose redirect rules would send `instance` somewhere else, or null. An address that any site's rules redirect
   * cannot be an instance: it would bounce between the two sites, or through a chain, instead of reaching a front end.
   * Neither can an address on a host the extension acts on at all. Checking the address itself is not enough for that: the
   * Google, Wikipedia and Stack Overflow rules only match some pages, so "https://www.google.com" passes, and then every
   * search is sent to https://www.google.com/search?q=..., which the same rule sends there again, without end.
   */
  function loopOwner(instance) {
    const byRule = SITES.find((s) => redirectForSite(s, instance + '/', 'https://loop.invalid') !== null);
    if (byRule) return byRule;
    try { return siteForHost(new URL(instance).hostname); } catch { return null; }
  }

  function loopMessage(instance, owner) {
    return instance + ' is a ' + owner.label + ' address that this extension redirects, so it cannot be used as an instance';
  }

  // ---- custom redirects: a site the user names goes to an address the user names ------------------------------------------------
  // A rule is { source, target, enabled }. `source` is a host ("fandom.com") or a host with its subdomains ("*.fandom.com", which
  // is also the host itself, like a browser match pattern). `target` is a base address like a custom instance: https, no
  // credentials. The path and query of the address that was opened are kept and put after the target.
  // No rule may send a page to a host that anything else would send on again (another rule, a built-in site), and no rule may
  // take a host that the extension already acts on, so a chain, and with it a loop, cannot form.

  const hostOf = (url) => new URL(url).hostname;
  const bareHost = (pattern) => (pattern.startsWith('*.') ? pattern.slice(2) : pattern);
  const isUnder = (host, base) => host === base || host.endsWith('.' + base);

  /** Reads "fandom.com" or "*.fandom.com". Returns { source, host, wildcard } or { error }. */
  function parseSource(input) {
    const bad = { error: '"' + clip(input) + '" is not a site name. Enter only the name, such as fandom.com, or *.fandom.com for the site and its subdomains' };
    if (typeof input !== 'string') return bad;
    const text = input.trim().toLowerCase();
    const wildcard = text.startsWith('*.');
    const name = wildcard ? text.slice(2) : text;
    if (!name || /[\s/\\?#@:*%[\]]/.test(name)) return bad;
    let host;
    try { host = new URL('https://' + name).hostname; } catch { return bad; }
    const labels = host.split('.');
    if (host.length > 253 || !/^[a-z0-9_.-]+$/.test(host) || labels.length < 2 || labels.some((l) => !l || l.length > 63)) return bad;
    if (/^[0-9.]+$/.test(host)) return { error: 'Enter a site name, not a number address' };
    return { source: (wildcard ? '*.' : '') + host, host, wildcard };
  }

  /** The match pattern the browser is asked for to read this rule's source: exactly the source, nothing wider. */
  function patternsOfRule(rule) {
    const p = parseSource(rule.source);
    return p.error ? [] : ['*://' + (p.wildcard ? '*.' : '') + p.host + '/*'];
  }

  /** True when one host can be matched by both source patterns. */
  function sourcesOverlap(a, b) {
    const [x, y] = [bareHost(a), bareHost(b)];
    const wa = a.startsWith('*.');
    const wb = b.startsWith('*.');
    if (wa && wb) return isUnder(x, y) || isUnder(y, x);
    if (wa) return isUnder(y, x);
    if (wb) return isUnder(x, y);
    return x === y;
  }

  /** Every host that a built-in site or a custom instance sends links to. */
  function instanceHostsOf(settings) {
    const hosts = new Set();
    for (const s of SITES) {
      const cfg = settings.siteSettings && settings.siteSettings[s.key];
      for (const url of s.instances.concat(cfg ? cfg.customInstances : [])) hosts.add(hostOf(url));
    }
    return hosts;
  }

  /**
   * Why `rule` ({ source, target }, both already clean) cannot sit next to `others` (the rules that are there) and the instance
   * hosts `hosts`, or null. Refused: a source that is a host a built-in site acts on or a front end links are sent to; a target
   * that is on its own source, on a built-in site or on another rule's source; a source that another rule sends to; a source
   * that overlaps another rule's. Each refusal keeps a chain (and so a loop) from forming.
   */
  function ruleProblem(rule, others, hosts) {
    const source = rule.source;
    const target = hostOf(rule.target);
    for (const s of SITES) {
      if (s.hosts.some((h) => sourcesOverlap(source, h))) return source + ' is ' + s.label + ', which this extension already redirects. Change its front end on its own card instead';
    }
    for (const h of hosts) if (matchesHost(source, h)) return (source === h ? source + ' is' : source + ' includes ' + h + ', which is') + ' a front end that links are sent to, so it cannot be redirected';
    if (matchesHost(source, target)) return rule.target + ' is on ' + source + ', so the redirect would send every page to the site it came from';
    const owner = loopOwner(rule.target);
    if (owner) return rule.target + ' is a ' + owner.label + ' address that this extension redirects, so a link would be sent on a second time';
    for (const o of others) {
      if (o.source === source) return 'There is already a redirect for ' + source;
      if (sourcesOverlap(o.source, source)) return source + ' and ' + o.source + ' cover the same pages, so only one of them can exist';
      if (matchesHost(o.source, target)) return rule.target + ' is on ' + o.source + ', which has a redirect of its own, so a link would be sent on a second time';
      if (matchesHost(source, hostOf(o.target))) return o.source + ' goes to ' + o.target + ', which is on ' + source + ', so a link would be sent on a second time';
    }
    return null;
  }

  /** The rules that may act: switched on, and still passing every check against the others (settings that were not made by this code are not trusted). */
  function usableRules(settings) {
    const rules = Array.isArray(settings.customRules) ? settings.customRules : [];
    const hosts = instanceHostsOf(settings);
    return rules.filter((r) => r.enabled && !ruleProblem(r, rules.filter((o) => o !== r), hosts));
  }

  /** A custom redirect in the shape of a site of the table, so that the rules, the tracking cleanup and the explanation treat both alike. */
  function customSite(rule) {
    const p = parseSource(rule.source);
    const host = (p.wildcard ? '(?:[a-z0-9_-]+\\.)*' : '') + p.host.replace(/\./g, '\\.');
    return {
      key: 'custom:' + rule.source, label: rule.source, frontend: hostOf(rule.target), custom: true, hosts: [rule.source],
      track: '^https?://' + host + '/', trackParams: [],
      rules: [{ regex: '^https?://' + host + '(/.*)$', to: '{I}\\1' }]
    };
  }

  /** The custom redirect whose source matches `host`, or null. */
  function ruleForHost(settings, host) {
    return (Array.isArray(settings.customRules) ? settings.customRules : []).find((r) => matchesHost(r.source, host)) || null;
  }

  /** What storage or a file may hold: the rules that are well formed and pass every check, in order, at most MAX_RULES. */
  function normalizeRules(stored, hosts) {
    const out = [];
    for (const r of Array.isArray(stored) ? stored : []) {
      if (out.length >= MAX_RULES) break;
      if (!r || typeof r !== 'object') continue;
      const p = parseSource(r.source);
      const target = normalizeInstance(r.target);
      if (p.error || !target) continue;
      const rule = { source: p.source, target, enabled: typeof r.enabled === 'boolean' ? r.enabled : true };
      if (!ruleProblem(rule, out, hosts)) out.push(rule);
    }
    return out;
  }

  /** Applies { remove: [source], add: [{ source, target, enabled }], enabled: { source: boolean } } to next.customRules, refusing what does not pass. */
  function applyRuleChange(next, change) {
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw new Error('Not a change of the custom redirects');
    const remove = Array.isArray(change.remove) ? change.remove : [];
    next.customRules = next.customRules.filter((r) => !remove.includes(r.source));
    const hosts = instanceHostsOf(next);
    for (const a of Array.isArray(change.add) ? change.add : []) {
      const p = parseSource(a && a.source);
      if (p.error) throw new Error(p.error);
      const target = normalizeInstance(a.target);
      if (!target) throw new Error('Not a usable HTTPS address: ' + clip(a.target));
      if (next.customRules.length >= MAX_RULES) throw new Error('At most ' + MAX_RULES + ' custom redirects');
      const rule = { source: p.source, target, enabled: a.enabled !== false };
      const why = ruleProblem(rule, next.customRules, hosts);
      if (why) throw new Error(why);
      next.customRules.push(rule);
    }
    const enabled = change.enabled && typeof change.enabled === 'object' ? change.enabled : {};
    for (const source of Object.keys(enabled)) {
      if (typeof enabled[source] !== 'boolean') throw new Error('Not on or off: ' + clip(source));
      const rule = next.customRules.find((r) => r.source === source);
      if (rule) rule.enabled = enabled[source]; // a rule that was removed meanwhile (another tab) has nothing to switch
    }
  }

  function defaultSettings() {
    const siteSettings = {};
    for (const s of SITES) siteSettings[s.key] = { enabled: !s.noPublicInstance, mode: 'auto', preferredInstance: s.instances[0], customInstances: [], deadInstances: [] };
    return { extensionEnabled: true, stripTracking: true, checkFirst: true, dailyCheck: false, siteSettings, customRules: [] };
  }

  /** Merges whatever is in storage (any version) onto the defaults. Unknown sites and unusable values are dropped. */
  function normalize(stored) {
    const out = defaultSettings();
    if (!stored || typeof stored !== 'object') return out;
    if (typeof stored.extensionEnabled === 'boolean') out.extensionEnabled = stored.extensionEnabled;
    if (typeof stored.stripTracking === 'boolean') out.stripTracking = stored.stripTracking;
    if (typeof stored.checkFirst === 'boolean') out.checkFirst = stored.checkFirst;
    if (typeof stored.dailyCheck === 'boolean') out.dailyCheck = stored.dailyCheck;
    const saved = stored.siteSettings && typeof stored.siteSettings === 'object' ? stored.siteSettings : {};
    for (const s of SITES) {
      const prev = saved[s.key];
      if (!prev || typeof prev !== 'object') continue;
      const cur = out.siteSettings[s.key];
      if (typeof prev.enabled === 'boolean') cur.enabled = prev.enabled;
      if (MODES.includes(prev.mode)) cur.mode = prev.mode;
      const custom = [];
      for (const c of Array.isArray(prev.customInstances) ? prev.customInstances : []) {
        const n = normalizeInstance(c);
        if (n && !loopOwner(n) && s.instances.indexOf(n) < 0 && custom.indexOf(n) < 0 && custom.length < MAX_CUSTOM) custom.push(n);
      }
      cur.customInstances = custom;
      // Instances the user marked dead stay out until the user clears the mark. One instance always has to stay in use.
      const all = s.instances.concat(custom);
      const dead = [];
      for (const d of Array.isArray(prev.deadInstances) ? prev.deadInstances : []) if (typeof d === 'string' && all.indexOf(d) >= 0 && dead.indexOf(d) < 0) dead.push(d);
      cur.deadInstances = all.some((u) => dead.indexOf(u) < 0) ? dead : [];
      // An old default that is no longer offered falls back to the new default instead of a dead host.
      if (typeof prev.preferredInstance === 'string' && all.indexOf(prev.preferredInstance) >= 0) cur.preferredInstance = prev.preferredInstance;
      if (cur.deadInstances.indexOf(cur.preferredInstance) >= 0) cur.preferredInstance = firstLive(s, cur);
    }
    out.customRules = normalizeRules(stored.customRules, instanceHostsOf(out));
    return out;
  }

  /**
   * Follows the chain declarativeNetRequest does: a tracking rule rewrites the URL and the result is matched again, so the redirect
   * rule then sees the cleaned URL. Returns { cleaned, to, site }: the address after the tracking cleanup, and where the redirect rule
   * (of `site`) sends it, or null when no redirect rule applies.
   */
  function resolve(url, settings) {
    const rules = activeRules(settings);
    let cur = url;
    for (let hop = 0; hop < 10; hop++) {
      const hit = rules.find((r) => matchRule(r.rule, cur));
      if (!hit || hit.rule.allow) break;
      if (hit.rule.track) {
        const next = stripParams(cur, hit.rule.params);
        if (next === cur) break;
        cur = next;
        continue;
      }
      return { cleaned: cur, to: expand(hit.rule.to, hit.instance, matchRule(hit.rule, cur), cur), site: hit.site };
    }
    return { cleaned: cur, to: null, site: null };
  }

  /** Where `url` should go, or null to leave it alone. */
  function computeRedirect(url, settings) {
    const r = resolve(url, settings);
    if (r.to) return r.to;
    return r.cleaned === url ? null : r.cleaned;
  }

  /**
   * declarativeNetRequest rules for the current settings. Position in the list becomes priority. With `hop` (the address of the page that
   * checks a front end before opening it) a redirect does not go to the front end but to `hop?o=<the address, as it is after the
   * tracking cleanup>`, and that page sends the tab on; the cleanup rules are the same either way.
   */
  function buildDnrRules(settings, hop) {
    const flat = activeRules(settings);
    return flat.map(({ rule, instance }, i) => {
      const priority = flat.length - i;
      const condition = { regexFilter: rule.regex, resourceTypes: ['main_frame'] };
      if (rule.allow) return { id: i + 1, priority, action: { type: 'allow' }, condition };
      if (rule.track) {
        condition.isUrlFilterCaseSensitive = true;
        return { id: i + 1, priority, action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: rule.params } } } }, condition };
      }
      const target = hop ? hop + '?o=\\0' : rule.to.replace(/\{I\}/g, instance);
      return { id: i + 1, priority, action: { type: 'redirect', redirect: { regexSubstitution: target } }, condition };
    });
  }

  /**
   * The shape the popup and options page render. `granted` lists the keys of optional sites the browser has granted access to;
   * a site that needs permission and is not in it is reported with `needsPermission: true` and its patterns. The custom redirects
   * are listed the same way, `extra.grantedRules` being the sources the browser has granted access to.
   */
  function describe(settings, granted, extra) {
    const sites = {};
    const given = Array.isArray(granted) ? granted : [];
    const more = extra || {};
    const inUse = more.inUse || settings;
    for (const s of SITES) {
      const cur = settings.siteSettings[s.key];
      sites[s.key] = {
        label: s.label, frontend: s.frontend, instances: s.instances.slice(),
        enabled: cur.enabled, mode: cur.mode, preferredInstance: cur.preferredInstance, customInstances: cur.customInstances.slice(), deadInstances: cur.deadInstances.slice(),
        note: s.noPublicInstance ? NO_INSTANCE_NOTE : '',
        inUse: inUse.siteSettings[s.key].preferredInstance, checkPatterns: instancePatternsOf([s]),
        needsPermission: !!s.optional && !given.includes(s.key), permissionPatterns: s.optional ? patternsOf([s]) : []
      };
    }
    const rules = (settings.customRules || []).map((r) => ({
      source: r.source, target: r.target, enabled: r.enabled, permissionPatterns: patternsOfRule(r),
      needsPermission: !(Array.isArray(more.grantedRules) && more.grantedRules.includes(r.source))
    }));
    return { extensionEnabled: settings.extensionEnabled, stripTracking: settings.stripTracking, checkFirst: settings.checkFirst, dailyCheck: settings.dailyCheck, sites, rules, health: normalizeHealth(more.health, more.now) };
  }

  /** Applies a UI change (the options page "Save", a popup toggle) to `settings`, validating everything. */
  function applyChange(settings, change) {
    const next = normalize(settings);
    if (change && typeof change.extensionEnabled === 'boolean') next.extensionEnabled = change.extensionEnabled;
    if (change && typeof change.stripTracking === 'boolean') next.stripTracking = change.stripTracking;
    if (change && typeof change.checkFirst === 'boolean') next.checkFirst = change.checkFirst;
    if (change && typeof change.dailyCheck === 'boolean') next.dailyCheck = change.dailyCheck;
    if (change && change.rules !== undefined) applyRuleChange(next, change.rules);
    const sites = change && change.sites && typeof change.sites === 'object' ? change.sites : {};
    for (const key of Object.keys(sites)) {
      const site = SITE_BY_KEY[key];
      if (!site) throw new Error('Unknown site: ' + key);
      const want = sites[key] || {};
      const cur = next.siteSettings[key];
      if (typeof want.enabled === 'boolean') cur.enabled = want.enabled;
      if (want.mode !== undefined) {
        if (!MODES.includes(want.mode)) throw new Error('Unknown way of choosing an instance for ' + site.label + ': ' + clip(want.mode));
        cur.mode = want.mode;
      }
      if (Array.isArray(want.customInstances)) {
        const custom = [];
        for (const c of want.customInstances) {
          const n = normalizeInstance(c);
          if (!n) throw new Error('Not a usable HTTPS address: ' + c);
          const owner = loopOwner(n);
          if (owner) throw new Error(loopMessage(n, owner));
          const clash = ruleForHost(next, hostOf(n));
          if (clash) throw new Error(n + ' is on ' + clash.source + ', which has a custom redirect, so it cannot be an instance');
          if (site.instances.indexOf(n) < 0 && custom.indexOf(n) < 0) custom.push(n);
        }
        if (custom.length > MAX_CUSTOM) throw new Error('At most ' + MAX_CUSTOM + ' custom instances per site');
        cur.customInstances = custom;
      }
      const all = site.instances.concat(cur.customInstances);
      if (Array.isArray(want.deadInstances)) {
        const dead = [];
        for (const d of want.deadInstances) {
          if (typeof d !== 'string' || all.indexOf(d) < 0) throw new Error('Not an instance of ' + site.label + ': ' + clip(d));
          if (dead.indexOf(d) < 0) dead.push(d);
        }
        cur.deadInstances = dead;
      }
      cur.deadInstances = cur.deadInstances.filter((u) => all.indexOf(u) >= 0); // a custom address that was removed takes its mark with it
      if (all.every((u) => cur.deadInstances.indexOf(u) >= 0)) throw new Error('At least one instance of ' + site.label + ' has to stay in use');
      if (typeof want.preferredInstance === 'string') {
        if (all.indexOf(want.preferredInstance) < 0) throw new Error('Unknown instance for ' + site.label + ': ' + want.preferredInstance);
        if (cur.deadInstances.indexOf(want.preferredInstance) >= 0) throw new Error(want.preferredInstance + ' is marked dead. Clear the mark to use it');
        cur.preferredInstance = want.preferredInstance;
      } else if (all.indexOf(cur.preferredInstance) < 0) {
        cur.preferredInstance = site.instances[0];
      }
      if (cur.deadInstances.indexOf(cur.preferredInstance) >= 0) cur.preferredInstance = firstLive(site, cur);
    }
    return next;
  }

  // ---- instance health: what a check found, and what the sites do with it -----------------------------------------------

  const isObjectValue = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  /** Text that came from a server, made safe to show: no control or direction characters, one line, short. */
  function cleanText(text, max) {
    let plain = '';
    for (const ch of String(text === undefined || text === null ? '' : text)) {
      const c = ch.codePointAt(0);
      const unsafe = c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff;
      plain += unsafe ? ' ' : ch;
    }
    return plain.replace(/\s+/g, ' ').trim().slice(0, max || MAX_REASON_LEN);
  }

  /** The match patterns a check needs for these sites: the origin of each built-in instance (manifest optional_host_permissions). */
  function instancePatternsOf(sites) {
    return Array.from(new Set(sites.flatMap((s) => s.instances.map((u) => new URL(u).origin + '/*'))));
  }

  /** Every pattern a check can ask the browser for. */
  function instancePatterns() {
    return instancePatternsOf(SITES);
  }

  // What a bot check looks like. Words in the body only count for a short page: a front end's normal page may mention anything.
  const CHALLENGE_BODY = [/Making sure you.?re not a bot/i, /\/\.within\.website\//i, /<title>\s*Just a moment/i, /cdn-cgi\/challenge-platform/i,
    /<title>[^<]*Checking your browser/i, /Attention Required! \| Cloudflare/i, /Verifying you are human/i, /<title>[^<]*DDoS-Guard/i];
  const CHALLENGE_URL = [/\.gandalf\//, /\/cdn-cgi\/(?:challenge|l\/chk)/];
  // Anubis asks the browser for a small proof of work and lets it through, with nobody having to do anything. A fetch from an extension
  // page cannot do that work, so it sees the check page every time; a person's browser passes it. Every other check needs a person.
  const SELF_SOLVING = [/Making sure you.?re not a bot/i, /\/\.within\.website\//i];
  const SHORT_PAGE = 30000;

  /**
   * Reads one answer the way a person meets it. `res` is { status, finalUrl, bytes, body }, { error } or { redirect } (the text says what
   * kind of redirect was not followed); `expectedHost` is the host that was asked. Returns { class, reason } where class is
   *   content    a normal page came back
   *   challenge  a bot check (Anubis, Cloudflare, Gandalf, a captcha) came back, whatever the status; a person with a browser usually passes it
   *   redirects  the address answered with a redirect that was not followed, so what is behind it is not known
   *   moved      the address redirects to another host (a redirect that was followed)
   *   error      no answer, a certificate or HTTP error (502, 530 and the like), or an empty page
   */
  function classifyProbe(res, expectedHost) {
    if (res && res.redirect) return { class: 'redirects', reason: cleanText(typeof res.redirect === 'string' ? res.redirect : 'answers with a redirect') };
    if (!res || res.error) return { class: 'error', reason: cleanText(res && res.error ? res.error : 'no answer') };
    let host;
    try { host = new URL(res.finalUrl).hostname; } catch { return { class: 'error', reason: 'bad address in the answer' }; }
    const body = typeof res.body === 'string' ? res.body : '';
    const urlMark = CHALLENGE_URL.find((re) => re.test(res.finalUrl));
    if (urlMark) return { class: 'challenge', reason: 'sent to a check page: ' + cleanText(new URL(res.finalUrl).pathname, 40) };
    const title = (/<title[^>]*>([^<]*)/i.exec(body) || [])[1] || '';
    const bodyMark = CHALLENGE_BODY.find((re) => re.test(body));
    if (bodyMark && (res.bytes < SHORT_PAGE || bodyMark.test('<title>' + title))) {
      const out = { class: 'challenge', reason: 'HTTP ' + res.status + ', bot check page' + (title.trim() ? ': ' + cleanText(title, 50) : '') };
      if (SELF_SOLVING.some((re) => re.test(body))) out.auto = true;
      return out;
    }
    if (!(res.status >= 200 && res.status < 300)) return { class: 'error', reason: 'HTTP ' + res.status };
    if (res.bytes < 300) return { class: 'error', reason: 'only ' + res.bytes + ' bytes' };
    if (host !== expectedHost) return { class: 'moved', reason: 'now at ' + cleanText(host, 60) };
    return { class: 'content', reason: 'HTTP ' + res.status + ', ' + res.bytes + ' bytes' + (title.trim() ? ', ' + cleanText(title, 40) : '') };
  }

  /** The verdict for an instance from its home page and its sample page (null: none asked): content, challenge, redirects, home page only, moved or error. */
  function probeVerdict(root, sample) {
    if (root.class !== 'content') return root.class;
    if (!sample) return 'content';
    return sample.class === 'content' ? 'content' : sample.class === 'challenge' ? 'challenge' : sample.class === 'redirects' ? 'redirects' : 'home page only';
  }

  /** The things the extension acts on: { state: content | challenge | redirects | down, reason }. */
  function healthOf(root, sample) {
    const verdict = probeVerdict(root, sample);
    if (verdict === 'content') return { state: 'content', reason: root.reason };
    if (verdict === 'challenge') {
      const hit = root.class === 'challenge' ? root : sample;
      return hit.auto ? { state: 'challenge', reason: hit.reason, auto: true } : { state: 'challenge', reason: hit.reason };
    }
    if (verdict === 'redirects') return { state: 'redirects', reason: root.class === 'redirects' ? root.reason : 'the sample page ' + sample.reason };
    if (verdict === 'home page only') return { state: 'down', reason: 'the home page works, the sample page does not: ' + sample.reason };
    return { state: 'down', reason: root.reason };
  }

  const finiteMs = (v) => (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 600000 ? Math.round(v) : null);

  const isInstanceAddress = (url) => typeof url === 'string' && url.length <= MAX_INSTANCE_LEN && normalizeInstance(url) === url;

  /** True for a result that says the instance does not serve a page: it is down, or it shows a bot check that needs a person. */
  const isFailure = (h) => !!h && (h.state === 'down' || (h.state === 'challenge' && h.auto !== true));

  /** How long an instance that has failed `fails` times in a row is tried after the others: 30 seconds, then 2 minutes, 8 minutes, 30 minutes. */
  function backoffMs(fails) {
    const n = Math.min(Math.max(Math.floor(fails) || 1, 1), MAX_FAILS);
    return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(4, n - 1));
  }

  /**
   * What storage may hold: one entry per instance (built in or the user's own), with a known state, a short plain reason and the
   * time it was seen. `src` is 'check' (a check in Options or the daily one) or 'use' (a page opened through the instance);
   * `fails` is how many times in a row the instance failed (see backoffMs); `auto` marks a bot check that a browser passes by itself.
   * At most MAX_HEALTH entries stay, the oldest dropped. `known` (a Set from knownInstances) limits the entries to the addresses the settings use.
   */
  function normalizeHealth(stored, now, known) {
    const out = {};
    const clock = typeof now === 'number' ? now : Date.now();
    if (!isObjectValue(stored)) return out;
    for (const url of Object.keys(stored)) {
      const h = stored[url];
      if (!isInstanceAddress(url) || (known && !known.has(url)) || !isObjectValue(h) || !HEALTH_STATES.includes(h.state)) continue;
      if (typeof h.at !== 'number' || !isFinite(h.at) || h.at <= 0 || h.at > clock + 24 * 3600 * 1000) continue;
      const entry = { state: h.state, reason: cleanText(h.reason, MAX_REASON_LEN), ms: finiteMs(h.ms), at: Math.round(h.at) };
      if (h.src === 'use') entry.src = 'use';
      if (h.state === 'challenge' && h.auto === true) entry.auto = true;
      if (isFailure(entry)) entry.fails = Number.isInteger(h.fails) && h.fails >= 1 ? Math.min(h.fails, MAX_FAILS) : 1;
      out[url] = entry;
    }
    const urls = Object.keys(out);
    if (urls.length > MAX_HEALTH) for (const url of urls.sort((a, b) => out[b].at - out[a].at).slice(MAX_HEALTH)) delete out[url];
    return out;
  }

  /**
   * Adds results, [{ url, state, reason, ms, auto? }], to what is known. `src` is 'check' or 'use'. Refuses anything that is not a
   * result for an address that could be an instance, and (with `known`) for one the settings do not use. A failure seen in real use adds one to
   * the instance's count of failures in a row (a success clears it, and so does a gap of FAIL_FORGET_MS); a check keeps the count as it was.
   */
  function mergeHealth(previous, results, now, src, known) {
    if (!Array.isArray(results) || results.length > 200) throw new Error('Not a list of check results');
    const base = normalizeHealth(previous, now, known);
    const out = Object.assign({}, base);
    for (const r of results) {
      if (!isObjectValue(r) || !isInstanceAddress(r.url) || (known && !known.has(r.url)) || !HEALTH_STATES.includes(r.state)) {
        throw new Error('Not a usable check result: ' + clip(isObjectValue(r) ? r.url : r));
      }
      const entry = { state: r.state, reason: cleanText(r.reason, MAX_REASON_LEN), ms: finiteMs(r.ms), at: now };
      if (src === 'use') entry.src = 'use';
      if (r.state === 'challenge' && r.auto === true) entry.auto = true;
      if (isFailure(entry)) {
        // counted against what was known before this call, so that one message naming an instance five times is one more failure, not five
        const was = base[r.url];
        const before = was && isFailure(was) && now - was.at >= 0 && now - was.at <= FAIL_FORGET_MS ? was.fails : 0;
        entry.fails = Math.min(src === 'use' ? before + 1 : Math.max(before, 1), MAX_FAILS);
      }
      out[r.url] = entry;
    }
    return normalizeHealth(out, now, known);
  }

  /** Every address the settings send links to: the instances of the sites, the ones the user added and the targets of custom redirects. */
  function knownInstances(settings) {
    const out = new Set();
    for (const s of SITES) {
      for (const u of s.instances) out.add(u);
      const cfg = settings.siteSettings && settings.siteSettings[s.key];
      for (const u of cfg ? cfg.customInstances : []) out.add(u);
    }
    for (const r of Array.isArray(settings.customRules) ? settings.customRules : []) out.add(r.target);
    return out;
  }

  /**
   * 0 serves content, 1 needs a browser check, 2 answers with a redirect, 3 down; null when nothing is known or the result is too old
   * to rely on. What real use saw is believed for less than a check: a failure only once it happened twice in a row and while its
   * back-off lasts (one failure may be a blip, and the order of tries already handles it), anything else for NOTE_MS.
   */
  function rankOf(h, now) {
    if (!h || !HEALTH_STATES.includes(h.state) || now - h.at > HEALTH_MAX_AGE_MS) return null;
    if (h.src === 'use' && h.state !== 'content') {
      if (isFailure(h)) { if ((h.fails || 1) < 2 || now - h.at > backoffMs(h.fails)) return null; } else if (now - h.at > NOTE_MS) return null;
    }
    return HEALTH_STATES.indexOf(h.state);
  }

  /** Every instance of a site: the built-in ones, then the ones the user added. */
  function allChoices(site, cfg) {
    return site.instances.concat(cfg.customInstances);
  }

  /** The instances of a site that a mode may choose from: all of them except the ones the user marked dead. */
  function choices(site, cfg) {
    return allChoices(site, cfg).filter((u) => cfg.deadInstances.indexOf(u) < 0);
  }

  /** The first instance of the site that is not marked dead. */
  function firstLive(site, cfg) {
    return choices(site, cfg)[0];
  }

  /**
   * Where an Auto site should be: where it is, unless that instance is known not to serve content and another one is known to
   * do better. The first instance of the best kind wins, and nothing moves on unknown results. A check never asks a custom
   * address, so one is known only from pages that were opened through it.
   */
  function autoTarget(site, cfg, health, now) {
    const here = rankOf(health[cfg.preferredInstance], now);
    if (here === null || here === 0) return cfg.preferredInstance;
    let best = cfg.preferredInstance;
    let bestRank = here;
    for (const url of choices(site, cfg)) {
      const r = rankOf(health[url], now);
      if (r !== null && r < bestRank) { best = url; bestRank = r; }
    }
    return best;
  }

  /** Moves every Auto site off an instance that stopped serving content. Returns { settings, switched: [{ key, label, from, to }] }. */
  function applyAuto(settings, health, now) {
    const next = JSON.parse(JSON.stringify(settings));
    const switched = [];
    for (const site of SITES) {
      const cfg = next.siteSettings[site.key];
      if (cfg.mode !== 'auto') continue;
      const to = autoTarget(site, cfg, health, now);
      if (to !== cfg.preferredInstance) { switched.push({ key: site.key, label: site.label, from: cfg.preferredInstance, to }); cfg.preferredInstance = to; }
    }
    return { settings: next, switched };
  }

  /**
   * One instance per Random site: the one drawn before while it still serves content, otherwise a new draw from the instances
   * that served content in the last check, otherwise none (the site then uses its chosen instance). `rand` is for tests.
   */
  function updatePicks(settings, health, picks, now, rand) {
    const out = {};
    for (const site of SITES) {
      const cfg = settings.siteSettings[site.key];
      if (cfg.mode !== 'random') continue;
      const eligible = choices(site, cfg).filter((u) => rankOf(health[u], now) === 0);
      const kept = picks && typeof picks[site.key] === 'string' ? picks[site.key] : null;
      if (kept && eligible.includes(kept)) out[site.key] = kept;
      else if (eligible.length) out[site.key] = eligible[Math.min(eligible.length - 1, Math.floor((rand || Math.random)() * eligible.length))];
    }
    return out;
  }

  /** The settings the rules are built from: a Random site uses its draw in place of its chosen instance. */
  function withPicks(settings, picks) {
    const out = JSON.parse(JSON.stringify(settings));
    for (const site of SITES) {
      const cfg = out.siteSettings[site.key];
      const pick = picks ? picks[site.key] : null;
      if (cfg.mode === 'random' && typeof pick === 'string' && choices(site, cfg).includes(pick)) cfg.preferredInstance = pick;
    }
    return out;
  }

  // ---- the self-check: what this extension does with one address, and why ----------------------------------------------------

  /** The site of the table whose hosts include `hostname`, or null. */
  function siteForHost(hostname) {
    return SITES.find((s) => s.hosts.some((h) => matchesHost(h, hostname))) || null;
  }

  /**
   * Says what happens to `url` and why, from the settings alone. `ctx` carries what only the browser knows:
   *   active      the settings the rules are built from (a Random site uses its draw); default `settings`
   *   permission  true or false: whether the browser gives this extension access to the site's hosts (null: not known)
   *   health      what the last checks found (see normalizeHealth)
   *   now         the time, for the age of a check
   * Returns { verdict, site, rule, target, removed, blockers, instance, cameFrom }:
   *   verdict  'redirected' (it goes to `target`), 'blocked' (a rule matches but something stops it, see `blockers`),
   *            'left alone' (no rule of the site applies, or the rule says to leave it), 'not handled' (not an address of a listed site)
   *   rule     the first rule of the site that matches the address, whatever the switches say: { kind: 'redirect' | 'leave alone', pattern }
   *   blockers any of 'master off', 'site off', 'no access'
   *   removed  tracking parameters that are taken out of the address
   */
  function explain(url, settings, ctx) {
    const c = ctx || {};
    const active = c.active || settings;
    const out = { verdict: 'not handled', address: null, site: null, rule: null, target: null, removed: [], blockers: [], instance: null, cameFrom: null };
    let u;
    try { u = new URL(String(url)); } catch { return out; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return out;
    out.address = { host: u.hostname, path: u.pathname };
    const builtin = siteForHost(u.hostname);
    const custom = builtin ? null : ruleForHost(settings, u.hostname);
    if (!builtin && !custom) {
      const from = originalFor(u.href, settings);
      if (from) out.cameFrom = new URL(from).hostname;
      return out;
    }
    // A custom redirect is explained like a site of the table; its switch and its address stand in for the site's.
    const site = builtin || customSite(custom);
    const cfg = builtin ? settings.siteSettings[site.key] : { enabled: custom.enabled, mode: 'fixed', deadInstances: [] };
    out.site = { key: site.key, label: builtin ? site.label : 'Custom redirect ' + custom.source, frontend: site.frontend, enabled: cfg.enabled, mode: cfg.mode, optional: !builtin || !!site.optional };
    if (!builtin) out.site.custom = true;
    const href = u.href;
    const hit = site.rules.find((r) => matchRule(r, href));
    if (hit) out.rule = { kind: hit.allow ? 'leave alone' : 'redirect', pattern: hit.regex };
    // What would happen with every switch on, to tell "no rule applies" from "a rule applies but is switched off".
    const allOn = JSON.parse(JSON.stringify(active));
    allOn.extensionEnabled = true;
    if (builtin) allOn.siteSettings[site.key].enabled = true;
    else allOn.customRules.forEach((r) => { if (r.source === custom.source) r.enabled = true; });
    const wanted = computeRedirect(href, allOn);
    const real = computeRedirect(href, active);
    if (!settings.extensionEnabled) out.blockers.push('master off');
    if (!cfg.enabled) out.blockers.push('site off');
    if (c.permission === false) out.blockers.push('no access');
    if (wanted && !out.blockers.length) { out.verdict = 'redirected'; out.target = real; } else if (wanted) { out.verdict = 'blocked'; out.target = wanted; } else {
      out.verdict = 'left alone';
      out.blockers = [];
    }
    if (settings.stripTracking && trackingRules(site).some((r) => matchRule(r, href))) {
      const names = TRACKING_PARAMS.concat(site.trackParams || []);
      const present = u.search.slice(1).split('&').map((pair) => pair.split('=')[0]).filter((k) => names.includes(k));
      out.removed = Array.from(new Set(present));
    }
    if (!builtin) {
      out.instance = { url: custom.target, mode: 'fixed', builtin: false, custom: true, dead: 0, health: null };
      return out;
    }
    const inUse = active.siteSettings[site.key].preferredInstance;
    const known = c.health && c.health[inUse];
    const now = typeof c.now === 'number' ? c.now : Date.now();
    out.instance = {
      url: inUse, mode: cfg.mode, builtin: site.instances.includes(inUse), dead: cfg.deadInstances.length,
      health: known ? { state: known.state, reason: known.reason, at: known.at, fresh: rankOf(known, now) !== null } : null
    };
    return out;
  }

  // ---- the way back ---------------------------------------------------------------------------------------------------

  const hostUrl = (host, rest) => 'https://' + host + rest;
  const RESERVED_TUMBLR = new Set(['dashboard', 'explore', 'search', 'tagged', 'settings', 'login', 'register', 'likes', 'following', 'inbox', 'blog', 'about', 'policy', 'privacy']);

  // How to rebuild the original address from what follows the instance. `rest` starts with "/".
  const ORIGINAL = {
    'youtube.com': (rest) => hostUrl('www.youtube.com', rest),
    'music.youtube.com': (rest) => hostUrl('music.youtube.com', rest),
    'twitter.com': (rest) => hostUrl('twitter.com', rest),
    'x.com': (rest) => hostUrl('x.com', rest),
    'reddit.com': (rest) => hostUrl('www.reddit.com', rest),
    'medium.com': (rest) => hostUrl('medium.com', rest),
    'imgur.com': (rest) => hostUrl('imgur.com', rest),
    'stackoverflow.com': (rest) => hostUrl('stackoverflow.com', rest),
    'twitch.tv': (rest) => hostUrl('www.twitch.tv', rest),
    'translate.google.com': (rest) => {
      const m = /^\/([^/?#]+)\/([^/?#]+)(?:\/([^?#]*))?/.exec(rest);
      if (!m) return rest === '/' ? 'https://translate.google.com/' : null;
      return 'https://translate.google.com/?sl=' + m[1] + '&tl=' + m[2] + (m[3] ? '&text=' + m[3] : '');
    },
    'google.com': (rest) => {
      const u = new URL('https://x.invalid' + rest);
      const q = u.searchParams.get('q');
      return u.pathname === '/search' && q !== null ? 'https://www.google.com/search?q=' + encodeURIComponent(q) : null;
    },
    'wikipedia.org': (rest) => {
      const u = new URL('https://x.invalid' + rest);
      if (!u.pathname.startsWith('/wiki/')) return null;
      const lang = u.searchParams.get('lang') || 'en';
      if (!/^[a-z-]+$/.test(lang)) return null;
      u.searchParams.delete('lang');
      return 'https://' + lang + '.wikipedia.org' + u.pathname + u.search;
    },
    'genius.com': (rest) => (/^\/(?:albums\/[^/?#]+\/[^/?#]+|[^/?#]+-lyrics)(?:[?#]|$)/.test(rest) ? hostUrl('genius.com', rest) : null),
    'goodreads.com': (rest) => {
      const m = /^\/search\/([^/?#]+)\/?$/.exec(rest);
      return m ? hostUrl('www.goodreads.com', '/search?q=' + m[1]) : hostUrl('www.goodreads.com', rest);
    },
    'ultimate-guitar.com': (rest) => {
      const u = new URL('https://x.invalid' + rest);
      if (u.pathname === '/search') {
        const q = u.searchParams.get('search_term');
        return q === null ? null : 'https://www.ultimate-guitar.com/search.php?value=' + encodeURIComponent(q);
      }
      return u.pathname.startsWith('/tab/') ? hostUrl('tabs.ultimate-guitar.com', rest) : null;
    },
    'soundcloud.com': (rest) => {
      const m = /^\/on\/([A-Za-z0-9]+)\/?$/.exec(rest);
      return m ? hostUrl('on.soundcloud.com', '/' + m[1]) : hostUrl('soundcloud.com', rest);
    },
    'pixiv.net': (rest) => hostUrl('www.pixiv.net', rest),
    'tenor.com': (rest) => (rest.startsWith('/view/') ? hostUrl('tenor.com', rest) : null),
    'tumblr.com': (rest) => {
      const m = /^\/([^/?#]+)(\/[^]*)?$/.exec(rest);
      if (!m) return hostUrl('www.tumblr.com', rest);
      if (RESERVED_TUMBLR.has(m[1]) || !/^[a-z0-9-]+$/.test(m[1])) return hostUrl('www.tumblr.com', rest);
      return 'https://' + m[1] + '.tumblr.com' + (m[2] || '/');
    }
  };

  /**
   * The address a tab was sent from, rebuilt from the front end address it is on, or null if `url` is not one of this
   * extension's instances. Used to offer "open the original": the browser does not say where a redirected tab came from.
   * Whatever it returns is re-checked: it must be an https address on a host this extension acts on.
   */
  function originalFor(url, settings) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    for (const site of SITES) {
      const cur = settings.siteSettings[site.key];
      for (const base of new Set(site.instances.concat(cur.customInstances))) {
        const b = new URL(base);
        if (u.origin !== b.origin) continue;
        const prefix = b.pathname.replace(/\/+$/, '');
        if (prefix && u.pathname !== prefix && !u.pathname.startsWith(prefix + '/')) continue;
        const rest = (u.pathname.slice(prefix.length) || '/') + u.search;
        let out;
        try { out = ORIGINAL[site.key](rest); } catch { out = null; }
        if (!out) continue;
        try {
          const o = new URL(out);
          if (o.protocol === 'https:' && !o.username && SITES.some((s) => s.hosts.some((h) => matchesHost(h, o.hostname)))) return o.href;
        } catch { /* not a usable address */ }
      }
    }
    for (const rule of Array.isArray(settings.customRules) ? settings.customRules : []) {
      const b = new URL(rule.target);
      if (u.origin !== b.origin) continue;
      const prefix = b.pathname.replace(/\/+$/, '');
      if (prefix && u.pathname !== prefix && !u.pathname.startsWith(prefix + '/')) continue;
      // A source with subdomains does not say which one the page was on, so the way back goes to the host itself.
      return new URL('https://' + bareHost(rule.source) + (u.pathname.slice(prefix.length) || '/') + u.search).href;
    }
    return null;
  }

  function matchesHost(pattern, host) {
    return pattern.startsWith('*.') ? host === pattern.slice(2) || host.endsWith(pattern.slice(1)) : host === pattern;
  }

  // ---- export and import -------------------------------------------------------------------------------------------

  const EXPORT_APP = 'privacy-please';
  const EXPORT_FORMAT = 1;
  const MAX_IMPORT_SKIPPED = 50;

  // LibRedirect keeps, per service, the chosen front end (options[service].frontend) and the instances the user picked
  // (options[frontend], empty when the public list is used). Only services where it offers the same kind of front end map.
  const LIBREDIRECT = {
    'youtube.com': ['youtube', 'invidious'], 'twitter.com': ['twitter', 'nitter'], 'x.com': ['twitter', 'nitter'],
    'reddit.com': ['reddit', 'redlib'], 'google.com': ['search', 'searxng'], 'medium.com': ['medium', 'scribe'],
    'imgur.com': ['imgur', 'rimgo'], 'stackoverflow.com': ['stackOverflow', 'anonymousOverflow'],
    'wikipedia.org': ['wikipedia', 'wikiless'], 'tumblr.com': ['tumblr', 'priviblur'], 'twitch.tv': ['twitch', 'safetwitch'],
    'genius.com': ['genius', 'dumb'], 'goodreads.com': ['goodreads', 'biblioReads'], 'ultimate-guitar.com': ['ultimateGuitar', 'freetar'],
    'soundcloud.com': ['soundcloud', 'soundcloak'], 'pixiv.net': ['pixiv', 'vixipy'], 'tenor.com': ['tenor', 'mezzo']
  };

  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const own = (o, k) => (isObject(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const clip = (v) => String(v).slice(0, 60);

  /** The settings as a plain object for a backup file. */
  function exportSettings(settings, version) {
    const sites = {};
    for (const s of SITES) {
      const cur = settings.siteSettings[s.key];
      sites[s.key] = { enabled: cur.enabled, mode: cur.mode, preferredInstance: cur.preferredInstance, customInstances: cur.customInstances.slice(), deadInstances: cur.deadInstances.slice() };
    }
    const customRules = (settings.customRules || []).map((r) => ({ source: r.source, target: r.target, enabled: r.enabled }));
    return { app: EXPORT_APP, format: EXPORT_FORMAT, version: version || '', extensionEnabled: settings.extensionEnabled, stripTracking: settings.stripTracking, checkFirst: settings.checkFirst, sites, customRules };
  }

  /** Adds `url` to `custom` if it is a usable address; returns a reason when it is not. */
  function addCustom(site, custom, url, rules) {
    const n = normalizeInstance(url);
    if (!n) return '"' + clip(url) + '" is not a usable HTTPS address';
    const owner = loopOwner(n);
    if (owner) return n + ' is a ' + owner.label + ' address that this extension redirects';
    const clash = ruleForHost({ customRules: rules }, hostOf(n));
    if (clash) return n + ' is on ' + clash.source + ', which has a custom redirect';
    if (site.instances.indexOf(n) >= 0 || custom.indexOf(n) >= 0) return null;
    if (custom.length >= MAX_CUSTOM) return n + ': at most ' + MAX_CUSTOM + ' custom instances per site';
    custom.push(n);
    return null;
  }

  function importOwn(next, data, report) {
    if (typeof data.format !== 'number' || data.format > EXPORT_FORMAT) throw new Error('This file comes from a newer version of Privacy Please');
    if (typeof data.extensionEnabled === 'boolean') { next.extensionEnabled = data.extensionEnabled; report.applied.push('master switch'); }
    if (typeof data.stripTracking === 'boolean') { next.stripTracking = data.stripTracking; report.applied.push('tracking cleanup'); }
    // The daily check is never taken from a file: it makes requests of its own, which only the person at this browser may switch on.
    if (typeof data.checkFirst === 'boolean') { next.checkFirst = data.checkFirst; report.applied.push('check before opening'); }
    const sites = isObject(data.sites) ? data.sites : {};
    for (const key of Object.keys(sites)) if (!SITE_BY_KEY[key]) report.skipped.push('unknown site "' + clip(key) + '"');
    for (const site of SITES) {
      const want = own(sites, site.key);
      if (!isObject(want)) continue;
      const cur = next.siteSettings[site.key];
      if (typeof want.enabled === 'boolean') cur.enabled = want.enabled;
      if (MODES.includes(want.mode)) cur.mode = want.mode;
      else if (want.mode !== undefined) report.skipped.push(site.label + ': unknown way of choosing an instance "' + clip(want.mode) + '"');
      if (Array.isArray(want.customInstances)) {
        const custom = [];
        if (want.customInstances.length > MAX_IMPORT_ENTRIES) report.skipped.push(site.label + ': only the first ' + MAX_IMPORT_ENTRIES + ' addresses were read');
        for (const c of want.customInstances.slice(0, MAX_IMPORT_ENTRIES)) { const why = addCustom(site, custom, c, next.customRules); if (why) report.skipped.push(site.label + ': ' + why); }
        cur.customInstances = custom;
      }
      if (Array.isArray(want.deadInstances)) {
        const all = site.instances.concat(cur.customInstances);
        const dead = [];
        for (const d of want.deadInstances.slice(0, MAX_IMPORT_ENTRIES)) {
          const n = typeof d === 'string' ? normalizeInstance(d) : null;
          if (n && all.indexOf(n) >= 0) { if (dead.indexOf(n) < 0) dead.push(n); } else report.skipped.push(site.label + ': "' + clip(d) + '" is not an instance of this site, so it was not marked dead');
        }
        if (all.every((u) => dead.indexOf(u) >= 0)) report.skipped.push(site.label + ': every instance was marked dead, so the marks were ignored');
        else cur.deadInstances = dead;
      }
      const pick = typeof want.preferredInstance === 'string' ? normalizeInstance(want.preferredInstance) : null;
      if (pick && site.instances.concat(cur.customInstances).indexOf(pick) >= 0) cur.preferredInstance = pick;
      else if (want.preferredInstance !== undefined) report.skipped.push(site.label + ': the chosen instance is not in the list');
      report.applied.push(site.label);
    }
    if (data.customRules !== undefined) importRules(next, data.customRules, report);
  }

  /** Adds the rules of a file to `next`, or replaces the rule that has the same source. Rules that do not pass every check are skipped and listed. */
  function importRules(next, list, report) {
    if (!Array.isArray(list)) { report.skipped.push('custom redirects: not a list'); return; }
    if (list.length > MAX_RULES) report.skipped.push('custom redirects: only the first ' + MAX_RULES + ' were read');
    const hosts = instanceHostsOf(next);
    for (const r of list.slice(0, MAX_RULES)) {
      const p = parseSource(isObject(r) ? r.source : undefined);
      if (p.error) { report.skipped.push('custom redirect: ' + p.error); continue; }
      const target = normalizeInstance(r.target);
      if (!target) { report.skipped.push('custom redirect ' + p.source + ': "' + clip(r.target) + '" is not a usable HTTPS address'); continue; }
      const rule = { source: p.source, target, enabled: typeof r.enabled === 'boolean' ? r.enabled : true };
      const at = next.customRules.findIndex((x) => x.source === p.source);
      const why = ruleProblem(rule, next.customRules.filter((_, i) => i !== at), hosts);
      if (why) report.skipped.push('custom redirect ' + p.source + ': ' + why);
      else if (at >= 0) next.customRules[at] = rule;
      else if (next.customRules.length >= MAX_RULES) report.skipped.push('custom redirect ' + p.source + ': at most ' + MAX_RULES + ' custom redirects');
      else next.customRules.push(rule);
    }
    report.applied.push('custom redirects');
  }

  function importLibRedirect(next, data, report) {
    let any = false;
    for (const site of SITES) {
      const map = LIBREDIRECT[site.key];
      if (!map) continue;
      const [service, frontend] = map;
      const list = own(data, frontend);
      if (!Array.isArray(list) || !list.length) continue;
      const chosen = own(data, service);
      if (isObject(chosen) && typeof chosen.frontend === 'string' && chosen.frontend !== frontend) {
        report.skipped.push(site.label + ': LibRedirect uses ' + clip(chosen.frontend) + ', this extension uses ' + site.frontend);
        continue;
      }
      any = true;
      const cur = next.siteSettings[site.key];
      const custom = cur.customInstances.slice();
      let first = null;
      if (list.length > MAX_IMPORT_ENTRIES) report.skipped.push(site.label + ': only the first ' + MAX_IMPORT_ENTRIES + ' addresses were read');
      for (const u of list.slice(0, MAX_IMPORT_ENTRIES)) {
        const n = normalizeInstance(u);
        const why = addCustom(site, custom, u, next.customRules);
        if (why) report.skipped.push(site.label + ': ' + why);
        else if (n && first === null) first = n;
      }
      cur.customInstances = custom;
      if (first && site.instances.concat(custom).indexOf(first) >= 0) cur.preferredInstance = first;
      report.applied.push(site.label);
    }
    if (!any && !report.skipped.length) throw new Error('This LibRedirect file has no instances for the sites this extension handles');
  }

  /**
   * Applies a settings file to `current`: this extension's own export, or a LibRedirect settings file. Unusable entries are
   * skipped and listed, never applied; every address goes through normalizeInstance. Returns { settings, report }.
   */
  function importSettings(current, data) {
    if (!isObject(data)) throw new Error('This is not a settings file');
    const next = normalize(current);
    const report = { applied: [], skipped: [] };
    if (data.app === EXPORT_APP) importOwn(next, data, report);
    else if (SITES.some((s) => LIBREDIRECT[s.key] && Array.isArray(own(data, LIBREDIRECT[s.key][1])))) importLibRedirect(next, data, report);
    else throw new Error('This is not a Privacy Please or LibRedirect settings file');
    const result = normalize(next);
    // Say what the file changed that decides where links go, so that a file passed around by someone else cannot quietly
    // add an address and make every link of a site go there: every new address and every changed choice is listed.
    const before = normalize(current);
    report.added = [];
    report.selected = [];
    for (const site of SITES) {
      const was = before.siteSettings[site.key];
      const now = result.siteSettings[site.key];
      for (const url of now.customInstances) if (!was.customInstances.includes(url)) report.added.push(site.label + ': ' + url);
      if (now.preferredInstance !== was.preferredInstance) report.selected.push(site.label + ': ' + now.preferredInstance);
    }
    report.rulesAdded = [];
    report.rulesChanged = [];
    const wasRule = new Map(before.customRules.map((r) => [r.source, r]));
    for (const r of result.customRules) {
      const was = wasRule.get(r.source);
      if (!was) report.rulesAdded.push(r.source + ' goes to ' + r.target + (r.enabled ? '' : ' (switched off)'));
      else {
        if (was.target !== r.target) report.rulesChanged.push(r.source + ' goes to ' + r.target + ' (it went to ' + was.target + ')');
        if (was.enabled !== r.enabled) report.rulesChanged.push(r.source + ' is switched ' + (r.enabled ? 'on' : 'off'));
      }
    }
    for (const list of ['skipped', 'added', 'selected', 'rulesAdded', 'rulesChanged']) {
      if (report[list].length > MAX_IMPORT_SKIPPED) {
        const more = report[list].length - (MAX_IMPORT_SKIPPED - 1);
        report[list] = report[list].slice(0, MAX_IMPORT_SKIPPED - 1).concat(['and ' + more + ' more']);
      }
    }
    return { settings: result, report };
  }

  const PP = {
    SITES, MAX_CUSTOM, MAX_RULES, parseSource, patternsOfRule, ruleProblem, instanceHostsOf, ruleForHost, TRACKING_PARAMS, TRACK_CHUNK, MODES, HEALTH_STATES, HEALTH_MAX_AGE_MS, BACKOFF_BASE_MS, BACKOFF_MAX_MS, FAIL_FORGET_MS, backoffMs, isFailure, MAX_HEALTH, CHECK_GAP_MS, matchPatterns, instancePatterns,
    classifyProbe, probeVerdict, healthOf, isInstanceAddress, knownInstances, choices, cleanText, normalizeHealth, mergeHealth, rankOf, autoTarget, applyAuto, updatePicks, withPicks, siteForHost, explain, firstLive, normalizeInstance, patternsFor: (site) => patternsOf([site]), requiredPatterns, optionalPatterns, loopOwner, loopMessage, defaultSettings, normalize, computeRedirect,
    redirectForSite, resolve, buildDnrRules, activeRules, stripParams, describe, applyChange, originalFor, exportSettings, importSettings
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = PP;
  else root.PP = PP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
