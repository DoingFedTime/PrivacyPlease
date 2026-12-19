# Changelog

Earlier releases: see `store-assets/release-notes.txt`.

## 1.2.0 (not yet published)

### Added

- Custom redirects. In Options you add a rule: a site (`fandom.com`, or `*.fandom.com` for the host and its subdomains) and an HTTPS address it goes to. The path and query are kept, and tracking parameters are removed while that switch is on.
- Rules work like the built-in sites: a switch each in Options and the popup, the master switch, "Check this page" names the rule, "Open the original" goes back, top-level page loads only, the address a rule goes to is never redirected again. Chrome uses declarativeNetRequest rules, Firefox the existing webRequest handler, both built from the same table.
- The browser is asked for access to exactly the rule's site when you add it. If you decline, the rule is saved and marked as needing permission, with an Allow access button. Removing a rule, or Reset to Defaults, gives its access back.
- A rule is refused when its site is one the table already acts on, when it is a front end that links are sent to, when it would send a page on a second time, when it covers the same pages as another rule, or when there are 50.
- Export includes the rules. An import that adds or changes rules lists each rule and its target first and applies nothing until you press Apply. An imported rule waits for you to allow its site.

- A front end that does not work is no longer where a link ends up. A link first goes to a short page of the extension, which asks the front end for the same page once, with no cookies, and sends the tab on only when it answers with a page. When the front end does not answer within five seconds, answers with an error, or shows a bot check that needs a person, the next instance is asked (five at most), and when none works the original address opens, with that site left alone in that tab so that it cannot redirect again. The page says which front end it is waiting for and offers "Try another" and "Open the original" after three seconds. A front end that answered in the last five minutes is opened at once. Switch it off in Options and links go straight to the front end as before.
- The extension remembers on this device what each instance did (from these pages and from checks), one entry per instance. Auto sites move to an instance that is known to work. How a failure is held against an instance is under the back-off below.
- New installs start on Auto. A Fixed pick that is down is tried last for a moment, so the next instance serves the link and the popup says so; the pick stays. Settings from earlier versions keep their way of choosing.
- The popup shows what happened to a tab and has "Try another front end".
- An optional daily check of the front ends (off by default, never switched on by a settings file).
- A release gate: `./build.sh --release` builds nothing when the default instance of a site that ships switched on does not show its page in the latest browser reading.
- `tools/browser-check.js` (`npm run browser-check`) makes that browser reading itself: it opens every instance of the site table on its sample page in a headless Chrome with a new profile, one at a time, and writes `tools/results/browser-<date>.json`.
- The instance check in Options moved to `probe.js`, which the new page and the daily check share.

- A setup page opens once after a new install. Its first step, recommended and in plain words, asks the browser (from a click, as an optional permission, so there is no install or update warning) for access to read the answers of the front ends; its second turns on the ten sites that need a permission. People who update from before 1.2 get no tab but one note in the popup with the first button, shown until it is answered (the note is spent when the button is pressed, whatever the answer) and kept as `accessNote` in storage. Whether this start is an install or an update is read from the saved settings and the version stamp `seenVersion`, not only from the browser's install event, which says "install" for an add-on loaded by hand.
- Each instance has its own back-off: 30 seconds after a failure, 2 minutes after the next in a row, then 8 minutes, then half an hour at most. An instance in back-off is tried after the others and is never left out, so when every instance failed a moment ago the next link asks them again before the original opens, and a short outage no longer sends a whole site to the original. One success clears the count; a failure more than 6 hours after the last starts it again. Auto moves a site after the same instance failed twice in a row in real use, or after one failed check (a check is a deliberate look at every instance, a failed page is not). An instance that answered when its page could not be read (no access) loses its recorded failure. The rule that marked every instance failed for five minutes when all of them failed together is gone.
- Six new sites, each an optional permission asked for from the setup page or a button on its card: Genius (Intellectual and Dumb: song and album pages), Goodreads (BiblioReads), Ultimate Guitar (Freetar), SoundCloud (soundcloak), Pixiv (Vixipy) and Tenor (Mezzo). Each has at least two instances from two operators that showed their page in a browser (`tools/results/browser-2026-12-02.json`, `instances-2026-12-02.json`). The release gate passes for every default. Patterns that Chrome's rule engine refused as too large (Goodreads, SoundCloud, Pixiv) are cut into smaller rules.
- A link of more than 8 KB goes to the first instance without being asked for first and without anything being remembered, so a web page cannot use the page that opens a front end to make an instance look broken with a link that no front end can answer.
- LibRedirect settings files import the instance lists of the six new front ends.
- `tools/check-instances.js --only <site key,...>` asks only some sites.
- Wiki pages in `docs/wiki/` (what it is, install, use, settings, privacy and permissions, troubleshooting, development). The README opens with the icon and links to them, and links to the two videos again.

- The page that opens a front end always shows a way out when it cannot do its job (the extension does not answer it, it was opened with no address or with an address that is not one of a listed site, or it sits inside another page). With the original address known and one of a listed site, the link "Open the original now" is on the screen at once and the tab goes there by itself after a few seconds; if the browser sends the tab straight back, it is not sent again by itself. Without a known original address it says why and offers the previous page and a new tab.

### Removed

- `twitch.sudovanilla.org` from the Twitch instances: a browser check found it broken.
- The scripts for the promo video (`media/`) and the first instance reading (`tools/results/instances-2026-11-24.json`, replaced by the one from 2026-12-02): nothing built, tested or documented used them.

- Instances that a reading in a browser on 2026-12-19 found gone or refusing: `tabs.adast.dk` (it was the Ultimate Guitar default, and its address no longer resolves), `redlib.thepixora.com` (the same), `redlib.catsarch.com` (Reddit refuses it, so its page is an error), `searx.tsmdt.de` (its search page shows no results) and `inv.nadeko.net` (behind a check of its own, and after that an Invidious error page for the sample video). Ultimate Guitar now starts on `tabs.utilibre.org`, and Imgur on `rimgo.catsarch.com`: `rimgo.reallyaweso.me` did not answer a browser in three readings in a row and is last in the list.

### Fixed

- Updating from Chrome 1.0.2, the version on the store: YouTube Music, whose default there was `beatbump.ml`, now counts as never touched and is switched off with the note, like on 1.0.4. Before, it stayed on and was moved to an instance that shows a bot check.
- Updating from Chrome 1.0.x: an instance the old menu offered that is gone now (`vid.puffyan.us`, `duckduckgo.com`, `search.brave.com` and 25 more that the 1.0.x lists held) is replaced by the new default and named in the note. Before, it was kept as an address of the person's own, because only the lists of 1.0.4 were known.

### Permissions

- Chrome's `use_dynamic_url` for the web accessible page was tried to hide the extension from web pages and is not used. It works within a session (the `failover` and `redirects` suites pass with it), but the address changes with every browser session while the redirect rules the browser keeps still hold the last one, so a link opened before the worker rewrites them would be sent to a dead address (measured: the address of the first session opens a blank page in the second). Firefox already gives every profile a random address.
- `alarms`, for the daily check. It shows no warning in Chrome and no prompt in Firefox, so an update from 1.0.x or 1.1.1 shows nothing new. The page that checks a front end is listed as a web accessible resource for any address, which is not a permission. The extension does not use `tabs`, `webNavigation`, `declarativeNetRequestFeedback` or `notifications`, which would show "Read your browsing history" or a notification warning in Chrome and a prompt in Firefox. `tests/browser/permissions.py` measures this in both browsers, and its Firefox check of API permissions, which had read an empty list for Manifest V3, now reads the right one.
- Both manifests list any site (`*://*/*`) as an optional host permission, only because a browser can be asked for hosts the manifest names and the site of a custom redirect is not known in advance. Nothing requests that entry as a whole: each request names the table's sites, the front end servers or the one site of a rule, and `tests/unit/hardening.test.js` checks that three places ask (Options, the setup page, the popup note) and that each refuses anything a click did not start. The entry is not a required permission and an optional permission shows no install or update warning. The ten optional sites and the front end servers are optional too. `tests/browser/permissions.py` and `optionalupdate.py` measure that an update from 1.0.0 and from 1.1.1 shows nothing new.
- The Firefox webRequest listener is now registered for every address, because the sites are not known in advance. The browser passes it only the page loads of sites the extension has access to.

### Tests

- Unit tests for parsing, validation, the overlap and loop checks, both browsers' rules, export and import, and the background.
- Unit tests for the order of instances, the memory of what failed, how a probe is judged, the page's address, the background's part and the release gate. A browser suite (`failover`) with a dead, a slow, a bot-check, an error-answering and a looping instance, all instances dead, a Fixed pick that is dead, and the popup, in both browsers and with access to the front ends allowed and not.
- A browser suite for custom redirects in both browsers, and a headed Chromium mode that answers the real permission prompt.
- A browser suite (`customfailover`) for custom redirects whose target is dead, slow or answers with an error, and for the update test with Chrome 1.0.2 (`--no-custom`).
- A browser suite (`setup`) for the setup page and the permission requests behind its buttons, and a check in the update test (`notice`) of the popup note after a real update.
- Unit tests for the back-off (blips, repeated failures, recovery, every instance in back-off) and for when the setup page and the popup note appear.
