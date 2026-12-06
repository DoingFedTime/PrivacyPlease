# Troubleshooting

The quickest check is **Check this page** in the popup. It says what happens to the address of the
tab you are on, which rule matches, whether a switch or a missing permission stops it, and which
instance is used.

## A link did not redirect

| Check | What to do |
| --- | --- |
| Is it on? | **Enable all redirects** in the popup must be on, and so must the site's switch |
| Is the site one that needs a permission? | Wikipedia, Stack Overflow, Tumblr, Twitch, Genius, Goodreads, Ultimate Guitar, SoundCloud, Pixiv and Tenor open normally until you press **Allow access** on the site's card in Options, or **Allow the extra sites** on the setup page |
| Is the site switched off on its own? | YouTube Music, Google Translate and Stack Overflow ship switched off, because no public instance of their front ends worked when this version was released. Add an instance of your own on the site's card and switch the site on |
| Is it a page the extension leaves alone? | Only some pages of a site are redirected. Google Maps, Drive and Mail stay on Google. Google Search is redirected for searches only. YouTube's own `/redirect` link wrapper is left alone. Genius artist pages and search stay on Genius |
| Did you use "Open the original"? | That tab stays unredirected until you close it. Open the link in a new tab |
| Did every front end fail? | The original opens, with "No private front end worked". That site then stays on the original in that tab until you close it. Other listed sites in the tab are still redirected |
| Is it a custom redirect that waits for permission? | The redirect shows an **Allow access** button. Its links open normally until you press it |
| Does the address have a port or a user name in it? | A custom redirect matches the site name and a path, and does not match such an address |
| Is another extension involved? | The check page cannot tell whether another extension, a browser policy or a filter on your network changed the page first |

## The page that opens a front end stays on screen

It stays only while there is something to say. After three seconds it offers **Try another** and
**Open the original**. After five seconds it moves on by itself. A tab that is sent straight back
to the original three times in ten seconds opens the original. To skip the check altogether, switch
off **Check a front end before opening it** in Options.

## A redirect lands on a page that asks me to prove I am human

The extension skips instances that show a bot check that needs a person, once it has seen one.
Without access to the front end servers it cannot see it. Press **Allow reading the answers of the
front ends** in Options. You can also choose another instance for the site, or add your own. A bot
check that a person has already passed in this browser is still seen by the check, which carries no
cookies, so an instance that shows one is skipped even if you would pass it.

## A front end is down or slow

Public instances come and go, and one may stop working between releases. In Options:

1. Press the **Check** button on the site's card (it names the site and says "instances"), or
   **Check all instances**. The browser first
   asks permission to reach the servers.
2. Read the result beside each instance.
3. Press **Use** and the host name to switch to a working one, or **Move every site whose instance
   does not serve content to one that does**. Press **Save Settings** to keep the change.
4. If you know an instance is bad, **Mark dead** keeps it out until you clear the mark.

Sites on Auto move to a working instance by themselves. A Fixed pick that is down is tried after the
others for a moment, so the next instance serves the link, the popup says so, and your pick stays.
**Forget check results** clears what the extension has learned.

## Options says it could not save or add something

Messages name the cause. An instance address must be a full HTTPS address with no password. An
instance on a host that the extension redirects from is refused, so no loop can form. A custom
redirect is refused when its site is in the list already, when it is a front end that links are sent
to, when it would send a page on a second time, when it covers the same pages as another redirect, or
when there are 50. An import lists what it would change and applies nothing until you press **Apply**.

## SponsorBlock or Return YouTube Dislike stopped working

They work on YouTube. While a link is being sent to a front end you are no longer on YouTube, and
browsers run those extensions only on YouTube pages, so they cannot run on Invidious or any other
front end. Switch YouTube off in the popup if you need them. The extension then leaves YouTube pages
alone.

## Bookmarks and typed addresses

They are redirected too. Every address you open in a tab on a listed site is redirected, however you
got there.

## Firefox for Android

The manifest allows Firefox for Android 142 or newer. What is tested without a phone: the manifest
and the API names the code uses, that the extension keeps working when a browser lacks one of the
APIs it asks for, and that the popup, Options and the check page fit a 360 pixel wide screen. It has
not been run on a phone or an emulator, so touch, the look of the popup panel and Android's
permission dialog are untested.

## Chrome: "Open the original" and subdomains

In Chrome, **Open the original** rebuilds the address from the tab's address. For a custom redirect
with subdomains it goes back to the host itself, and a tracking parameter that was removed does not
come back. Firefox remembers the exact address it redirected.

## Known limits

- It acts on page loads of a tab you navigate to. Embedded players, images and other resources are
  left alone.
- It cannot know which other extensions are installed.
- Some instances put a bot check in front of their pages.
- BiblioReads loads a book's data with JavaScript from its own server after the page arrives. The
  plain check can tell only that its page answers, and the browser reading shows that the book loads.
  Some BiblioReads instances send book covers through an image proxy run by a third party.
- In Chrome, any web page can find out that the extension is installed. See
  [Privacy and permissions](Privacy-and-permissions.md#the-check-page).
- Instagram, TikTok, Facebook, IMDb and Quora were removed, because no working front end could be
  found for them.
