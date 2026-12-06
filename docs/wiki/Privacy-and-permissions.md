# Privacy and permissions

Privacy Please does not collect, transmit or sell personal data. It has no analytics, no telemetry,
no account and no third-party code. The store privacy text is in `store-assets/`. This page explains
the same facts from the code and the manifests.

## What it does with a page

When you open a page on a listed site, the extension compares the address with a table that ships
inside it and decides on your device where the page goes. It does not read the content of any page
and keeps no history of the addresses it redirects.

For as long as a redirected tab stays open, the extension remembers which address that tab was
sent from, in the browser's session storage, so **Open the original** can go back. Closing the tab
or the browser drops it.

## Requests it makes

Opening the popup, Options or the check page contacts nobody, and so does saving settings. The
extension makes requests of its own only to front end servers, in these cases:

| Request | When | What it carries |
| --- | --- | --- |
| The page for the front end that is about to open | just before a tab is sent there, unless that front end answered in the last five minutes | the same address the tab then asks for, with no cookies, no referrer and no `Origin` header. It differs from the tab's request only in its `Accept` and `Sec-Fetch` headers |
| The next instance, and a server a front end redirects to | when the first one fails, as the tab would follow it | the same |
| A check from Options | when you press a check button | a request for each instance's home page and one sample page, one a second, with no cookies and nothing about what you browse |
| The daily check | only if you switch it on | the same as a check |

No list is downloaded. Addresses you add yourself are not checked. A link of more than 8 KB goes to
the first instance without being asked for first, and without anything being remembered.

The front end that serves the page is run by someone else. It sees the address you open and your IP
address, and has its own privacy practices. The server a custom redirect goes to sees the address
you open in the same way.

## Permissions

| Browser | Permissions |
| --- | --- |
| Firefox | `storage`, `webRequest`, `webRequestBlocking`, `alarms`, and the hosts of the listed sites that do not need a permission |
| Chrome | `storage`, `declarativeNetRequestWithHostAccess`, `activeTab`, `alarms`, and the hosts of the listed sites that do not need a permission |

| Permission | Why |
| --- | --- |
| `storage` | keeps your settings and what it learned about each instance, on this device |
| `webRequest`, `webRequestBlocking` (Firefox) | sends a page load on a listed site to its front end |
| `declarativeNetRequestWithHostAccess` (Chrome) | the same, with rules the extension builds from its table |
| `activeTab` (Chrome) | lets the popup read the address of the one tab you opened it on, after you click |
| `alarms` | runs the daily check, if you switch it on. It shows no warning |
| hosts: YouTube, YouTube Music, Twitter, X, Reddit, Google Translate, Google Search, Medium, Imgur | so the redirect can apply to a page load on those sites. Chrome's install prompt reads "Read and change your data on a number of websites" |

Brave describes `activeTab` as "This extension can read and change your data on sites", and Chrome
shows an "Automatically allow access on the following sites" switch for it. That is the browsers'
own wording for every extension with the permission. For Privacy Please it means that one tab, after
you click.

### Optional permissions

These show no warning at install or update. You grant each from a click, and the browser asks.

| What | Asked for from |
| --- | --- |
| Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv, Tenor | the setup page, or the site's card in Options |
| The servers of the built-in front end instances | the setup page, the popup note after an update, or a check button |
| The one site of a custom redirect | when you add the redirect |
| Any site (`*://*/*`) | never as a whole. The manifests list it only because a browser can be asked for hosts the manifest names, and the site of a custom redirect is not known in advance. Every request names a list the extension owns or the single site of one redirect |

The extension asks for no `tabs`, `webNavigation`, `declarativeNetRequestFeedback`,
`notifications` or `management` permission. It runs no remote code.

### The check page

The page that asks a front end for the page before a tab goes there is a web accessible page of the
extension. It is listed in the manifest only so that a link on any site can lead to it. It adds no
permission and no install or update warning. In Chrome, any web page can find out that the
extension is installed by asking for that page. Firefox gives every profile a random address for it.

Chrome's `use_dynamic_url` option would hide it, and it was tried. Chrome gives the page a new
address in every session while the browser keeps the redirect rules from the last one, so a link
opened before the extension's worker rewrote the rules would go to an address that no longer
exists. A dead page is what this version exists to prevent, so the option is not used.

## What is stored

| What | Where |
| --- | --- |
| Settings, custom redirects, the memory of each instance, the version that last started, one popup note | `storage.local`, on this device. Nothing syncs |
| The address a redirected tab was sent from | `storage.session`, until the tab or the browser closes |

Versions before 1.1 kept settings in the browser's sync storage. This version reads them once, to
take them over, and keeps its own on this device.

**Forget check results** in Options clears the memory of each instance. Removing the extension
deletes everything it stores.

## Import files

An import changes only what the file contains, lists every address it adds and every instance in
use that it changes, and never grants a permission. A file from someone else cannot quietly send a
site's links to a server you do not know.

## Contact

The support address is in `store-assets/listing.json` and in the store privacy text.
