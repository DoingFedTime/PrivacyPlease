# Settings

Settings live on two pages. The popup has the master switch, the tracking switch and one switch
for each site and redirect, and saves each change at once. Options has all of them, and keeps its
changes when you press **Save Settings**. Adding or removing a custom redirect is saved at once.
**Reset to Defaults** puts every site, instance and custom redirect back to the defaults, after
you confirm.

## Global settings

| Setting | Where | What it does | Default |
| --- | --- | --- | --- |
| Enable all redirects | popup, Options | the master switch. Off stops every redirect, including custom ones | on |
| Remove tracking parameters | popup, Options | removes `utm_*`, `fbclid`, `gclid`, `gclsrc`, `dclid`, `msclkid`, `yclid`, `igshid`, `mc_cid`, `mc_eid`, `_ga`, `_gl` and similar from redirected links. A few sites add their own, such as `si` and `feature` for YouTube. Values the page needs, such as YouTube's `v=` and `t=` or a search's `q=`, are never removed | on |
| Check a front end before opening it | Options | asks the front end for the page first and uses the next instance when it does not work. Off: links go straight to the front end | on |
| Check the front ends once a day | Options | asks the instances of the sites that are switched on for their home page and one sample page, at most once a day, one request a second, with no cookies. It asks only servers you gave access to. A settings file cannot switch it on | off |

## Permissions you grant

These are optional permissions. The browser shows a question when you press the button, and
installing or updating shows no extra warning.

| Button | Where | What it allows |
| --- | --- | --- |
| Allow reading the answers of the front ends | setup page, popup note, Options | reading the answer of a request the extension makes to a built-in front end, so it can tell an error page, a bot check or a parking page from a real page |
| Allow the extra sites | setup page | Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor |
| Allow access | each of those sites' cards in Options | the same, for one site |
| Allow access | a custom redirect in Options | reading addresses of that one site |

## Per site

Each site has a card in Options. Every site has the same settings.

| Setting | What it does | Default |
| --- | --- | --- |
| Redirect switch | redirects the site | on. YouTube Music, Google Translate and Stack Overflow start off, because no public instance worked when this version was released |
| Instance choice | Auto, Fixed or Random. See [Using](Using.md#site-specific-settings) | Auto |
| Preferred Instance | the instance in use, from the built-in list or your own | the first built-in instance |
| Custom Instances | your own HTTPS addresses, no password. Up to ten per site. They cannot be checked | none |
| Mark dead | an instance that is never used, picked or checked until you clear the mark. One instance always stays in use | none |

A site that needs a permission also has an **Allow access** button. Until you allow it, its links
open normally.

## Custom redirects

Up to 50. Each has a site (`fandom.com`, or `*.fandom.com` for the host and its subdomains), an
HTTPS address it goes to, and a switch (on when you add it). See [Using](Using.md#custom-redirects)
for what is refused.

## Backup

| Control | What it does |
| --- | --- |
| Export settings | writes `privacy-please-settings.json`, with your custom redirects |
| Import settings from a file | reads a Privacy Please or LibRedirect file. It changes only what the file contains, lists every address it adds and every instance in use that it changes, and applies custom redirects only after you press Apply. A LibRedirect file changes only the instance lists |
| Forget check results | clears what the extension remembers about each instance |

## What the extension remembers

| What | Why |
| --- | --- |
| the settings above | so they last |
| what each instance did (answered, failed, needs a browser check, redirects) | so a failing instance is tried after the others. A failure holds an instance back for 30 seconds, then 2 minutes after the next failure in a row, then 8 minutes, and half an hour at most. One success clears it |
| the version that last started | to tell an install from an update |
| one note in the popup after an update | so it is shown once |

All of it stays on this device. Nothing is synced. Versions before 1.1 kept their settings in the
browser's sync storage. This version reads them once, to take them over, and keeps its own
settings on this device.
