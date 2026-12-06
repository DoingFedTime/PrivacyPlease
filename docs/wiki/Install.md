# Install

## From a store

| Browser | Where | Needs |
| --- | --- | --- |
| Firefox | [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/privacy-please/) | Firefox 140 or newer |
| Chrome, and Chromium browsers such as Brave and Edge | [Chrome Web Store](https://chromewebstore.google.com/detail/privacy-please/pelceacokglomngpmedefbnlmmmpnlea) | Chrome 110 or newer |

The manifest allows Firefox for Android 142 or newer. It has not been run on a phone or an
emulator. See [Troubleshooting](Troubleshooting.md#firefox-for-android).

Version 1.2.0 (custom redirects, failover between front ends, the status page and the setup
page) is not in the stores yet. Until it is, build it from source with the steps below.

## After you install

A new install opens a setup page in a tab, once. It has two optional steps:

1. **Let it read the answers of the front ends (recommended).** Your browser asks you to confirm.
   Without this permission Privacy Please can tell only whether a front end's server answers.
2. **Turn on the extra sites.** Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads,
   Ultimate Guitar, SoundCloud, Pixiv and Tenor each need your browser's permission before their
   links can be redirected. Until you allow it, links to those sites open normally.

Each step is a button that makes the browser ask you. Closing the page without pressing either
changes nothing, and Options has the same buttons. People who update from an earlier version get
no tab, but one note in the popup with the first button.

## From source

You need `node`, `zip` and `rsync`.

    git clone https://github.com/DoingFedTime/PrivacyPlease
    cd PrivacyPlease
    ./build.sh

This writes the two unpacked extensions to `build/chrome` and `build/firefox`, and installable
zips to `dist/`. The zips are reproducible: the same tree gives the same bytes.

### Chrome, Brave and Edge

1. Open `chrome://extensions` (`brave://extensions` in Brave, `edge://extensions` in Edge).
2. Turn on Developer mode.
3. Choose Load unpacked.
4. Select `build/chrome`.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose Load Temporary Add-on.
3. Select `build/firefox/manifest.json`.

Firefox removes a temporary add-on when it closes, so load it again after a restart.

### The zips

`dist/privacy-please-<version>-chrome.zip` and `dist/privacy-please-<version>-firefox.zip` are the
files for the stores. Chrome installs a zip only after it is unpacked. `dist/SHA256SUMS` lists their
hashes. A plain `./build.sh` makes a development build. Only a package built with
`./build.sh --release` is for a store. See [Development](Development.md#release).

## Update and remove

The stores update the extension themselves. To update a copy built from source, build again and
reload it on the extensions page.

An update from an earlier version moves your settings over. A site you never picked an instance for
moves to the current default, and an instance you picked stays unless it was removed from the list.
Options lists what was replaced and switched off.
