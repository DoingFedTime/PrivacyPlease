# Privacy Please

Privacy Please is a browser extension for Firefox and Chrome. It opens links to YouTube, Twitter
and X, Reddit, Google Search and a few other sites on open-source front ends instead of the
original sites. It collects nothing, has no telemetry and fetches no remote lists.

![Before and after using Privacy Please](../demo.gif)

## Who it is for

- People who want to read, watch and search without the original site tracking them.
- People who already use front ends such as Invidious or Redlib and are tired of changing the
  address by hand.
- People who run a front end of their own and want links to go there.

## What it does

- Sends a page you open on a listed site to a front end for that site.
- Asks the front end for the same page first, once, and opens it only when it answers with a page.
  When a front end does not work, it opens the next instance. When none works, it opens the
  original address.
- Removes tracking parameters (`utm_*`, `fbclid`, `gclid` and similar) from the links it redirects.
- Lets you pick the front end instance for each site, or let it choose.
- Lets you add your own redirects for sites that are not in its list.
- Has a switch for everything and for each site, in the popup and in Options.
- Explains what happens to any address, and why, on a page of its own.

## Sites

The extension redirects these sites. The README has the full table with what each one covers.

| Original site | Front end |
| --- | --- |
| YouTube | Invidious |
| YouTube Music | Beatbump |
| Twitter and X | Nitter |
| Reddit | Redlib |
| Google Translate | Lingva |
| Google Search | SearXNG |
| Medium | Scribe |
| Imgur | rimgo |
| Stack Overflow | AnonymousOverflow |
| Wikipedia | Wikiless |
| Tumblr | Priviblur |
| Twitch | SafeTwitch |
| Genius | Intellectual and Dumb |
| Goodreads | BiblioReads |
| Ultimate Guitar | Freetar |
| SoundCloud | soundcloak |
| Pixiv | Vixipy |
| Tenor | Mezzo |

Ten of these need a permission you grant from a button: Wikipedia, Stack Overflow, Tumblr, Twitch,
Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor. YouTube Music, Google Translate
and Stack Overflow ship switched off, because no public instance of their front ends worked when
this version was released.

## Pages

| Page | What is in it |
| --- | --- |
| [Install](Install.md) | the stores, loading from source, building the zips |
| [Using](Using.md) | the popup, Options, the setup page, custom redirects, the check page |
| [Settings](Settings.md) | every setting, what it does and its default |
| [Privacy and permissions](Privacy-and-permissions.md) | each permission and why, what is stored, what it contacts |
| [Troubleshooting](Troubleshooting.md) | a link did not redirect, a front end is down, known limits |
| [Development](Development.md) | repository layout, building, tests and releasing |

## Licence

GPL-3.0. It builds on the ideas and instance lists of LibRedirect and Privacy Redirect, both
GPL-3.0, and the instance lists of Farside (MIT). Thanks to 924312 for contributions.
