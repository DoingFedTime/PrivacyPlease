WHAT'S NEW IN 1.2.0
Dead front ends are skipped automatically; if none work, the original site opens.
• Before a front end opens, Privacy Please asks it for the page once, with no cookies. One that does not answer, shows an error or shows a bot check is skipped and the next instance is tried at once
• While it waits, a short page says which front end it is asking, and after three seconds offers "Try another" and "Open the original"
• New front ends: instances that no longer worked were replaced
• New sites: Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor. Each needs one permission that you grant with a button
• Custom redirects: send any site you name to an HTTPS address you choose, up to 50
• Chrome no longer shows the "Block content on any page" warning

Privacy Please opens links to YouTube, Twitter and X, Reddit, Google Search and a few other sites on open-source front ends instead. Click a link as usual and the front end shows that page. If a front end does not answer, Privacy Please tries the next one, and when none works it opens the original address. If you allow it to read the front ends' answers (the setup page after you install asks for it, and Options has the button), it does the same for an error page, a bot check or a parking page. Without that it can tell only whether a server answers. It says which front end it is waiting for, and after three seconds offers "Try another" and "Open the original".

Pick the instance per site in Options; some sites offer up to eight. You can switch any site off, or all of them at once.

- 19 sites, each with its own switch: YouTube, YouTube Music, Twitter, X, Reddit, Google Translate, Google Search, Medium, Imgur, Stack Overflow, Wikipedia, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor
- Removes tracking parameters (utm_*, fbclid, gclid and similar) from the links it redirects; you can switch that off
- Auto, Fixed or Random instance per site, your own instance address for any site, and a mark for an instance you know is dead
- Before a front end opens, the extension asks it for the same page once, with no cookies. It remembers which instances failed and tries them last for a short while, 30 seconds after one failure and longer after repeated ones. You can switch this off in Options
- An optional daily check of the front ends, off until you switch it on
- A check button that asks each instance for its home page and one sample page, only when you press it and after the browser asks your permission
- "Open the original" in the popup sends a redirected tab back to the original address
- "Check this page" says what happens to any address and why
- Custom redirects: send any other site you name, such as fandom.com or *.fandom.com, to an HTTPS address you choose, up to 50, each with its own switch
- Export and import your settings, including your custom redirects, or import a LibRedirect settings file
- Collects nothing, has no telemetry and downloads no lists; your settings stay on this device. Its only requests go to the front ends
- Free software, GPL v3

Site access: the extension has access to the sites in its list so the redirect can apply to them. Chrome's install prompt lists it as "Read and change your data on a number of websites". The extension compares the address of a page load with its table and reads no page content. Brave's extension page describes the activeTab permission (Chrome only, for the popup's one tab after you click) as "This extension can read and change your data on sites", and Chrome's shows an "Automatically allow access on the following sites" switch for it. That is their wording for every extension that has it.

Only the page you open is redirected. Embedded players, images and other parts of a page are left alone, and so are Google Maps, Drive and Mail.

Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor each need one browser permission. You give it from the setup page that opens after you install, or with a button on that site's card in Options. Until then, links to those sites open normally.

YouTube Music, Google Translate and Stack Overflow are switched off when you install. No public instance of their front ends worked when this version was released. Add your own instance on the site's card, then switch the site on.

A custom redirect needs access to its own site and nothing else. When you add one, the browser asks for that one site. If you decline, the redirect is kept and its links open normally until you press Allow access. Removing a redirect gives the access back. A file that adds or changes custom redirects is listed first when you import it, and nothing is applied until you press Apply.

Public instances come and go, and some put a bot check in front of their pages. If one does, pick another instance in Options or add your own.

SponsorBlock and Return YouTube Dislike run only on YouTube itself, so they cannot run on a front end. Switch that site off in the popup if you need them. Every address you open in a tab on a listed site is redirected, bookmarks and typed addresses included.

Older videos, recorded before this version (the Options page has changed since):
Introduction: https://youtu.be/V5ad6y5sixU
How to use the options: https://youtu.be/fk00ZuawomI

Source and issues: https://github.com/DoingFedTime/PrivacyPlease

Builds on the ideas and instance lists of LibRedirect and Privacy Redirect, both GPL-3.0. Not affiliated with or endorsed by any of the sites named above.
