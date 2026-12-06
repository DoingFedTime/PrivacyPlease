<p align="center"><img src="src/icons/icon128.png" width="96" alt=""></p>
<h1 align="center">Privacy Please</h1>
<p align="center">
Open links to YouTube, Twitter and X, Reddit, Google Search and more on privacy-friendly front ends
instead of the original sites.
</p>

A browser extension for Firefox and Chrome that sends links to YouTube, Twitter and X, Reddit, Google Search and a few other sites to open-source front ends instead of the original sites. Before it opens a front end it asks that front end for the same page, once, and it uses the next instance when one does not work. Apart from that it makes no requests of its own while you browse, has no telemetry and fetches no remote lists.

**Documentation:** [Home](docs/wiki/Home.md), [Install](docs/wiki/Install.md),
[Using Privacy Please](docs/wiki/Using.md), [Settings](docs/wiki/Settings.md),
[Privacy and permissions](docs/wiki/Privacy-and-permissions.md),
[Troubleshooting](docs/wiki/Troubleshooting.md) and [Development](docs/wiki/Development.md).

![Before and after using Privacy Please](docs/demo.gif)

## In use

These clips use the built extension on a made-up reading list, not real sites. Two links on the list open on front ends, with the tracking parameters gone:

![Two links on a reading list open on front ends instead of the original sites](docs/img/demo-redirect-v2.gif)

When the front end is slow, the page that waits for it offers "Try another", and the next instance opens:

![A slow front end, Try another, and the next instance opening](docs/img/demo-failover-v2.gif)

The check page says what happens to any address and why:

![The check page explains why a Reddit address goes to a front end](docs/img/demo-check-a-page-v2.gif)

Choosing another YouTube instance in Options and saving it:

![Choosing another YouTube instance in Options and saving it](docs/img/demo-pick-an-instance-v2.gif)

`tests/browser/storemedia.py` records them.

## What it redirects

The table is the extension's own site list. Only the page you navigate to is redirected. Embedded players, images and other resources on a page are left alone.

<!-- sites:start -->
| Original site | Front end | What is redirected |
|---|---|---|
| YouTube | Invidious | Videos, shorts and channels on youtube.com, www and m. YouTube's own `/redirect` link wrapper is left alone. |
| YouTube Music | Beatbump | music.youtube.com. Switched off until you add an instance of your own. |
| Twitter | Nitter | twitter.com, www and mobile |
| X | Nitter | x.com and www.x.com |
| Reddit | Redlib | reddit.com, www, old, new and np |
| Google Translate | Lingva | translate.google.com. Switched off until you add an instance of your own. |
| Google Search | SearXNG | Searches only (`/search?q=`). Maps, Drive, Mail and the rest of Google stay on Google. |
| Medium | Scribe | medium.com and www |
| Imgur | rimgo | imgur.com and www |
| Stack Overflow | AnonymousOverflow | Question pages only. Switched off until you add an instance of your own. Needs a permission you grant from a button in Options. |
| Wikipedia | Wikiless | Articles in every language, including the mobile site. Needs a permission you grant from a button in Options. |
| Tumblr | Priviblur | tumblr.com and blog addresses such as `name.tumblr.com`. Needs a permission you grant from a button in Options. |
| Twitch | SafeTwitch | twitch.tv and www. Needs a permission you grant from a button in Options. |
| Genius | Intellectual and Dumb | Song pages (`/Artist-song-lyrics`) and album pages. Artist pages, search and articles stay on Genius. Needs a permission you grant from a button in Options. |
| Goodreads | BiblioReads | Books, authors, series, quotes, lists and searches. Profiles, reviews and shelves stay on Goodreads. Needs a permission you grant from a button in Options. |
| Ultimate Guitar | Freetar | Chords, tabs, bass, drums and ukulele pages, and searches. Pro, Power and Official tabs, videos and the rest stay on Ultimate Guitar. Needs a permission you grant from a button in Options. |
| SoundCloud | soundcloak | Users, tracks, sets, tags, searches and `on.soundcloud.com` links. Your stream, uploads, settings and the typed searches stay on SoundCloud. Needs a permission you grant from a button in Options. |
| Pixiv | Vixipy | Artworks, users (with their illustrations and manga) and tags. A language folder such as `/en/` is dropped. Needs a permission you grant from a button in Options. |
| Tenor | Mezzo | GIF pages (`/view/...`). Needs a permission you grant from a button in Options. |
<!-- sites:end -->

Each front end has a built-in list of public instances. Pick another one per site in Options, or add your own (HTTPS address, no password, up to ten per site). The lists were chosen with `tools/check-instances.js`, which asks each instance for its home page and one sample page and reads what comes back; the latest result is in `tools/results/`. YouTube Music, Google Translate and Stack Overflow ship switched off, because no public instance of their front ends worked when this version was released. Their cards in Options say so; add an instance of your own and switch the site on to use it. Public instances come and go, so one may stop working between releases. Some instances put a bot check in front of their pages, which a person can usually pass. The six sites added in 1.2.0 each have at least two instances that showed their page in a browser when it was built, from two different operators (`tools/results/browser-<date>.json`). BiblioReads loads a book's data with JavaScript from its own server after the page arrives, so the plain check can tell only that its page answers; the browser reading is what shows that the book loads. Some BiblioReads instances send book covers through an image proxy run by a third party (`wsrv.nl`); an instance that sets `NEXT_PUBLIC_IMAGE_PROXY=next` does not.

## What it does

- Master switch and a switch per site, in the popup and in Options.
- Removes tracking parameters (`utm_*`, `fbclid`, `gclid`, `msclkid` and similar) from the links it redirects. This can be switched off.
- Leaves the rest of a site alone: Google Maps, Drive and Mail stay on Google, YouTube's own `/redirect` link wrapper is not touched, Stack Overflow is redirected for question pages only.
- "Open the original" in the popup sends a redirected tab back to the original address and leaves that tab alone until you close it.
- "Check this page" in the popup opens a page that says what happens to the address of the current tab (or one you type) and why: which rule matches, whether a switch or a missing browser permission stops it, which instance is used and what the last check found about it. It also lists what it cannot know, such as which other extensions are installed. It contacts no server.
- Custom redirects: your own site to address rules, up to 50, described under "Custom redirects" below.
- Export and import settings as a file, including your custom redirects, and import the instance lists from a LibRedirect settings file. An import lists every address it adds and every instance in use that it changes, so a file from someone else cannot quietly send a site's links to a server you do not know.
- Per site, the instance can be Auto (the one in use, until a check finds that it does not work, or a page opened through it fails twice in a row, and another instance works; then it moves to that one and stays there), Fixed (the one you pick; if it does not work when a link is opened, the next one is used for that link and your pick stays) or Random (one of the instances that served content in your last check, drawn once per browser session). New installs start on Auto. Settings from earlier versions keep what they had.
- A link does not go to a front end that is known to be down, and one that fails when the link is opened is replaced by the next instance or by the original. How much of that the extension can see depends on one optional permission: see "Opening a front end" below.
- An instance can be marked dead in Options. It is then never used, never picked by Auto or Random and not asked in a check, until you clear the mark; at least one instance of a site always stays in use.
- Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor each need one extra browser permission. The setup page that opens after a new install asks for all of them with one button, and each site's card in Options has its own button. Until you allow it their links open normally. They were added after 1.0.x, and a permission that the update itself asked for would make Firefox ask you again and Chrome switch the extension off until you agreed.

When Privacy Please updates from an earlier version, a site you never picked an instance for moves to the current default, an instance you picked stays unless it was removed from the list, and YouTube Music, Google Translate and Stack Overflow are switched off unless you had set them up yourself (an instance of your own, another instance than the old default, Auto or Random, or a dead mark). Options lists what was replaced and switched off.

Earlier versions also redirected Instagram, TikTok, Facebook, IMDb and Quora. They were removed because no working front end could be found for them.

## Opening a front end

A link to a listed site first goes to a short page of the extension. The page asks the front end for the same page, once, with no cookies and no referrer, and sends the tab on only when the front end answers with a page. The result is checked the way a person would meet it:

| What the front end does | What happens |
|---|---|
| Answers with a page | The tab opens it. A front end that answered in the last five minutes is opened at once, without asking again. |
| Does not answer (no connection, a certificate problem, nothing within five seconds) | The next instance of that site is asked. The page says which one did not answer and which it tries next. |
| Answers with an error (403, 404, 429, 5xx, an empty page) | The same. Only 403, 502, 503, 504, the 52x errors and an empty page are remembered against the instance; a 404, a 429 or a 500 says something about that page or that moment, not about the instance. |
| Answers with a bot check that needs a person (Cloudflare, Gandalf, a captcha) | The same. |
| Answers with a bot check that the browser passes by itself (Anubis) | The tab opens it. |
| Answers with a redirect | The tab opens it, and a tab that is sent straight back to the original three times in ten seconds opens the original. |
| Slow | After three seconds the page says so and offers "Try another" and "Open the original". After five seconds it moves on by itself. |
| Nothing works (up to five tried, each one asked for this link) | The original address opens, and "No private front end worked" is on the screen for a moment. That site is then left alone in that tab until it is closed, so the original does not redirect again; other listed sites in the tab are still redirected. |

At most five instances are asked for one link, and none is started after twelve seconds, so the wait before the original opens is at most about seventeen seconds, and usually much less because a connection that is refused fails at once. What each instance did is remembered on this device: each instance has a back-off of its own: after a failure it is tried only after the others, for 30 seconds, after the next failure in a row for 2 minutes, then 8 minutes, and half an hour at most; one success clears it. An instance in back-off is not left out: when every other instance has failed it is asked again, so a short outage of all of them does not send a link to the original for longer than it takes to try them. One that served content is tried first. Auto sites move to an instance that is known to work. "Forget check results" in Options clears all of it. In the popup, a tab that was sent to a front end shows what happened ("x did not answer, so this tab went to y") and has "Try another front end" and "Open the original".

What the extension can tell depends on what the browser lets it read. Without access to a front end's server it can tell only whether the server answers. A front end that is down, refuses the connection, has an expired certificate or does not answer in five seconds is left; one that answers with an error page or a bot check, or that redirects to a parking page, looks like a page and is opened. A permission that the install or the update itself asked for would make Chrome switch the extension off on update and Firefox ask again, so it is optional, and asking for it is part of the normal setup: a new install opens a setup page whose first step, "Let it read the answers of the front ends", asks the browser for access to the servers of the built-in instances; people who update from an earlier version get one note in the popup with the same button; Options has the button "Allow reading the answers of the front ends" at any time. It is an optional permission, so installing or updating shows no extra warning. With it, errors, bot checks and parking pages are told from pages. Instances you add yourself are read only if you give access to them too.

Costs: a link takes one extra round trip to the front end before it opens, unless the front end answered in the last five minutes. The page that does this stays blank for a third of a second, so a quick answer shows nothing. Switch "Check a front end before opening it" off in Options and links go straight to the front end as before. The front end sees the request twice, the first without cookies, referrer or `Origin` header (it differs from the tab's request only in its `Accept` and `Sec-Fetch` headers; `tests/browser/suites/failover.py` checks this in both browsers). A bot check that a person has already passed in this browser is still seen by the check, which carries no cookies; one that needs a person is therefore skipped even if you would pass it.

Optionally, "Check the front ends once a day" in Options asks the instances of the sites that are switched on for their home page and one sample page, at most once a day, one request a second, with no cookies and nothing about what you browse. It is off by default, asks only servers you have given access to, and cannot be switched on by importing a file. It uses the `alarms` permission, which shows no warning.

## Custom redirects

A custom redirect sends a site that is not in the table to an address you choose. In Options, under Custom redirects, type the site and the HTTPS address it goes to (no password, no query part):

- `fandom.com` is that host only. `*.fandom.com` is the host and all its subdomains.
- The path and query of the address you open are kept and put after your address: `https://fandom.com/wiki/Luke?utm_source=x` goes to `https://your-front-end.example/wiki/Luke` when the target is `https://your-front-end.example`. The subdomain is not added to it. Tracking parameters are removed while that switch is on.
- Redirects work like the sites in the table. Each has a switch (in Options and in the popup) and the master switch stops them all. Only the page you navigate to is redirected, never frames or images. "Check this page" names the redirect and where it goes, and "Open the original" goes back. The address a redirect goes to is never redirected again.
- When you add a redirect the browser asks to read addresses of that one site, for example only `fandom.com`. If you decline, the redirect is saved and marked as needing permission, with an Allow access button, and its links open normally until you allow it. Removing a redirect gives that access back, and so does Reset to Defaults. A file you import never grants access.
- A redirect is refused when its site is one the table already acts on (change that site's front end on its own card), when it is a front end that links are sent to, when it would send a page on a second time (so no chain and no loop can form), when it covers the same pages as another redirect, or when there are already 50.
- Export includes your redirects. An import that adds or changes redirects lists every redirect and its target first, and applies nothing until you press Apply.

In Chrome "Open the original" rebuilds the address from the tab's address, so for a redirect with subdomains it goes back to the host itself, and a tracking parameter that was removed does not come back. Firefox remembers the exact address it redirected.

The server a redirect goes to sees the address you open, the same as an instance does.

## What it asks for and what it contacts

| Browser | Permissions |
|---|---|
| Firefox | `storage`, `webRequest`, `webRequestBlocking`, `alarms`, and the hosts of the sites in the table that are not marked as needing a permission; optional: the ten sites marked as needing a permission (Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv, Tenor), the servers of the built-in instances (asked for in the setup step, from the popup note after an update, or when you press a check button) and the entry for any site, see below |
| Chrome | `storage`, `declarativeNetRequestWithHostAccess`, `activeTab`, `alarms`, and the hosts of the sites in the table that are not marked as needing a permission; optional: the ten sites marked as needing a permission (Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv, Tenor), the servers of the built-in instances (asked for in the setup step, from the popup note after an update, or when you press a check button) and the entry for any site, see below |

### What Privacy Please can do with a web page

The extension has access to the sites in its list (YouTube, YouTube Music, Twitter, X, Reddit, Google Translate, Google Search, Medium and Imgur), and your browser says so when you install it: Chrome's install prompt reads "Read and change your data on a number of websites". That access exists so the redirect can apply to a page load on those sites. The extension compares the address of the page being opened with its table and redirects it. It does not read the content of any page, and it does nothing on any other site. In Chrome, the `activeTab` permission also lets the popup read the address of the one tab you opened it on, after you click. Brave's extension page describes the `activeTab` permission as "This extension can read and change your data on sites", and Chrome's shows an "Automatically allow access on the following sites" switch for it. That is the browsers' own wording for every extension that has it. For Privacy Please, `activeTab` means that one tab, after you click. We read the extension page in Brave Origin 157 and Chrome for Testing 158 with the built Chrome package: the install prompt shows only "Read and change your data on a number of websites", and the extension page lists the hosts of the sites in the table.

An optional permission shows no warning at install or at update. The manifests list any site (`*://*/*`) as optional because a browser can be asked only for hosts that the manifest names, and the one site you type into a custom redirect cannot be known in advance. Nothing in the extension requests that entry itself: every request names a list that the extension owns (the table's sites, the built-in front end servers) or the single site of one custom redirect, and `tests/unit/hardening.test.js` checks that each request is started by a click. The Firefox listener is registered for every address, but the browser hands it only the page loads of sites the extension has access to.

Opening the popup or Options contacts nobody. The requests the extension makes are these: the one it makes to a front end just before it opens it for you (the same address the tab then asks for, with no cookies, only to the front end that is about to be opened or, when it fails, the next one, and to the server a front end redirects to, as the tab would follow it); the check you start with a check button in Options; and the daily check if you switch it on. The page that makes the first one is a web accessible page of the extension, listed in the manifest only so that a link on any site can lead to it; it adds no permission and no install or update warning (`tests/browser/permissions.py` measures that). In Chrome, any web page can find out that the extension is installed by asking for that page (Firefox gives every profile a random address for it). Chrome's `use_dynamic_url` option for web accessible resources would hide it, and it was tried: with it the redirects and the page work within one browser session (the `failover` and `redirects` suites pass), but Chrome gives the page a new address in every session while the browser keeps the redirect rules from the last one, so a link opened before the extension's worker has rewritten the rules (a tab restored at start-up, say) would be sent to an address that no longer exists. A dead page is what this version exists to prevent, so the option is not used; `tests/unit/manifests.test.js` keeps it out. The browser first asks your permission to reach the servers of the instances to be checked (they are optional permissions, so installing or updating shows no extra warning). A check then asks each of those servers for its home page and one sample page, one request a second, with no cookies and nothing about what you browse. The result for each instance (serves content, needs a browser check, answers with a redirect, or down) is kept on this device and sent nowhere; "Forget check results" removes it. No list is downloaded. Addresses you add yourself are not checked.

## Install

- Firefox: [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/privacy-please/). Needs Firefox 140 or newer.
- Chrome: [Chrome Web Store](https://chromewebstore.google.com/detail/privacy-please/pelceacokglomngpmedefbnlmmmpnlea). Needs Chrome 110 or newer.

A new install opens a setup page in a tab, once. It has two optional steps: letting Privacy Please read the answers of the front ends (recommended, see "Opening a front end") and turning on the ten sites that need a permission. Each is a button that makes the browser ask you; closing the page without pressing either changes nothing, and Options has the same buttons. People who update from an earlier version get no tab, but one note in the popup with the first button.

From source (needs `node`, `zip` and `rsync`):

```
git clone https://github.com/DoingFedTime/PrivacyPlease
cd PrivacyPlease
./build.sh
```

This writes the two unpacked extensions to `build/chrome` and `build/firefox` and installable zips to `dist/`. In Chrome open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and select `build/chrome`. In Firefox open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on" and select `build/firefox/manifest.json`. The zips in `dist/` are the files for the stores; Chrome installs a zip only after it is unpacked.

## Questions

**SponsorBlock or Return YouTube Dislike stopped working.** They work on YouTube. While a link is being sent to a front end you are no longer on YouTube, and browsers run those extensions only on YouTube pages, so they cannot run on Invidious or any other front end. Switch YouTube off in the popup if you need them; the extension then leaves YouTube pages alone.

**Does it run on Firefox for Android?** The manifest allows Firefox for Android 142 or newer. What is tested without a phone: the manifest and the API namespaces the code uses, that the extension keeps working when a browser lacks one of the APIs it asks for, and that the popup, Options and the page that checks an address fit a 360 pixel wide screen. It has not been run on a phone or an emulator, so touch, the look of the popup panel and Android's permission dialog are untested.

**A redirect lands on a page that asks me to prove I am human.** The extension skips instances that show a bot check which needs a person, once it has seen one. Without access to the front end servers it cannot see it (see "Opening a front end"); press "Allow reading the answers of the front ends" in Options. You can also choose another instance for the site in Options, or add your own.

**Does it leave bookmarks and typed addresses alone?** No. Every address you open in a tab on a listed site is redirected, however you got there.

## Development

[Development](docs/wiki/Development.md) in the wiki pages has the layout of the repository, the build, the tests and the release steps.

The code for both browsers is in `src/`; only the manifests differ and they are in `manifests/`. `core.js` holds the site table, the custom redirects and every redirect decision. Chrome turns it into declarativeNetRequest rules, Firefox answers each request from it.

- `./build.sh` builds both extensions and reproducible zips. `./build.sh --release` first runs the release gate and builds nothing when the default instance of a site that ships switched on does not show its page in the latest browser reading (`tools/results/browser-<date>.json`, at most 14 days old). `dist/release-gate.txt` says whether the zips passed it. Only a package built with `--release` is for a store.
- `node --test "tests/unit/*.test.js"` runs the unit tests.
- `tests/browser/run.py` runs the browser suites in headless Chromium or Firefox (see the top of that file for the requirements).
- `node tools/check-instances.js` probes the instance lists (`--only genius.com,tenor.com` asks only those sites). Results are kept in `tools/results/`.
- `npm run browser-check` (`node tools/browser-check.js`) makes the browser reading that the release gate needs, and is the step before a release. It reads the sites and instances from `src/js/core.js`, starts its own headless Chrome or Chromium (`--chrome <path>` or `CHROME_BIN` if it is not on the path) with a new temporary profile, opens each instance on the sample page of its site, one at a time and a second apart, in a context of its own with no cookies, and waits up to 25 seconds for the text of the real page. A bot check that the browser passes by itself reads "passes after a bot check"; one that needs a person reads "needs a person"; an error page or the home page reads "broken". It writes `tools/results/browser-<date>.json`, prints what the release gate says about it, and removes the profile. It needs the network, so run it outside the sandbox the browser tests use. What a real page of a new site says goes in `EXPECT` at the top of the file; the unit tests refuse a site that has no entry. A release goes: `npm run browser-check`, read the list of instances that do not load, move or replace them in `src/js/core.js` if a default is one of them, run the unit tests, then `./build.sh --release`.

## Videos

- [Announcement video](https://youtu.be/V5ad6y5sixU)
- [Enabling and disabling sites and changing instances](https://youtu.be/fk00ZuawomI), recorded on
  version 1.0. Options has more in it now.

## Licence

Privacy Please is released under the GNU General Public License v3.0, see [LICENSE](LICENSE). It builds on the ideas and instance lists of [LibRedirect](https://github.com/libredirect/libredirect) and Privacy Redirect, both GPL-3.0, and the instance lists of Farside (MIT). Thanks to 924312 for contributions.
