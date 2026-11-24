# Privacy Please

A browser extension for Firefox and Chrome that sends links to YouTube, Twitter and X, Reddit, Google Search and a few other sites to open-source front ends instead of the original sites. It makes no requests of its own while you browse, has no telemetry and fetches no remote lists.

![Before and after using Privacy Please](docs/demo.gif)

## What it redirects

The table is the extension's own site list. Only the page you navigate to is redirected. Embedded players, images and other resources on a page are left alone.

<!-- sites:start -->
| Original site | Front end | What is redirected |
|---|---|---|
| YouTube | Invidious | Videos, shorts and channels on youtube.com, www and m. YouTube's own `/redirect` link wrapper is left alone. |
| YouTube Music | Beatbump | music.youtube.com |
| Twitter | Nitter | twitter.com, www and mobile |
| X | Nitter | x.com and www.x.com |
| Reddit | Redlib | reddit.com, www, old, new and np |
| Google Translate | Lingva | translate.google.com |
| Google Search | SearXNG | Searches only (`/search?q=`). Maps, Drive, Mail and the rest of Google stay on Google. |
| Medium | Scribe | medium.com and www |
| Imgur | rimgo | imgur.com and www |
| Stack Overflow | AnonymousOverflow | Question pages only |
| Wikipedia | Wikiless | Articles in every language, including the mobile site. Needs a permission you grant from a button in Options. |
| Tumblr | Priviblur | tumblr.com and blog addresses such as `name.tumblr.com` |
| Twitch | SafeTwitch | twitch.tv and www |
<!-- sites:end -->

Each front end has a built-in list of public instances. Pick another one per site in Options, or add your own (HTTPS address, no password, up to ten per site). The lists were chosen with `tools/check-instances.js`, which asks each instance for its home page and one sample page and reads what comes back; the latest result is in `tools/results/`. Public instances come and go, so one may stop working between releases. Some instances put a bot check in front of their pages, which a person can usually pass.

## What it does

- Master switch and a switch per site, in the popup and in Options.
- Removes tracking parameters (`utm_*`, `fbclid`, `gclid`, `msclkid` and similar) from the links it redirects. This can be switched off.
- Leaves the rest of a site alone: Google Maps, Drive and Mail stay on Google, YouTube's own `/redirect` link wrapper is not touched, Stack Overflow is redirected for question pages only.
- "Open the original" in the popup sends a redirected tab back to the original address and leaves that tab alone until you close it.
- Export and import settings as a file, and import the instance lists from a LibRedirect settings file.
- Wikipedia needs one extra browser permission, which you grant from a button in Options. Until then Wikipedia links open normally.

Earlier versions also redirected Instagram, TikTok, Facebook, IMDb and Quora. They were removed because no working front end could be found for them.

## What it asks for and what it contacts

| Browser | Permissions |
|---|---|
| Firefox | `storage`, `webRequest`, `webRequestBlocking`, and the hosts of the sites in the table |
| Chrome | `storage`, `declarativeNetRequestWithHostAccess`, `activeTab`, and the hosts of the sites in the table |

Opening the popup or Options contacts nobody. The only requests the extension makes are the ones you start with the "Check instances" button in Options, which asks each listed instance for its home page. Nothing is sent anywhere else.

## Install

- Firefox: [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/privacy-please/). Needs Firefox 140 or newer.
- Chrome: [Chrome Web Store](https://chromewebstore.google.com/detail/privacy-please/pelceacokglomngpmedefbnlmmmpnlea). Needs Chrome 110 or newer.

From source (needs `node`, `zip` and `rsync`):

```
git clone https://github.com/DoingFedTime/PrivacyPlease
cd PrivacyPlease
./build.sh
```

This writes the two unpacked extensions to `build/chrome` and `build/firefox` and installable zips to `dist/`. In Chrome open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and select `build/chrome`. In Firefox open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on" and select `build/firefox/manifest.json`. The zips in `dist/` are the files for the stores; Chrome installs a zip only after it is unpacked.

## Questions

**SponsorBlock or Return YouTube Dislike stopped working.** They work on YouTube. While a link is being sent to a front end you are no longer on YouTube, and browsers run those extensions only on YouTube pages, so they cannot run on Invidious or any other front end. Switch YouTube off in the popup if you need them; the extension then leaves YouTube pages alone.

**A redirect lands on a page that asks me to prove I am human.** That instance has a bot check. Choose another instance for that site in Options, or add your own.

**Does it leave bookmarks and typed addresses alone?** No. Every address you open in a tab on a listed site is redirected, however you got there.

## Development

The code for both browsers is in `src/`; only the manifests differ and they are in `manifests/`. `core.js` holds the site table and every redirect decision. Chrome turns it into declarativeNetRequest rules, Firefox answers each request from it.

- `./build.sh` builds both extensions and reproducible zips.
- `node --test "tests/unit/*.test.js"` runs the unit tests.
- `tests/browser/run.py` runs the browser suites in headless Chromium or Firefox (see the top of that file for the requirements).
- `node tools/check-instances.js` probes the instance lists. Results are kept in `tools/results/`.

## Licence

Privacy Please is released under the GNU General Public License v3.0, see [LICENSE](LICENSE). It builds on the ideas and instance lists of [LibRedirect](https://github.com/libredirect/libredirect) and Privacy Redirect, both GPL-3.0. Thanks to 924312 for contributions.
