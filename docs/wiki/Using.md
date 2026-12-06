# Using Privacy Please

Once it is installed there is nothing to do. Open a link to a listed site, in any way, and the tab
goes to a front end. Bookmarks and typed addresses are redirected too. Only the page you navigate
to is redirected. Embedded players, images and other resources on a page are left alone.

## The popup

Click the toolbar button. Every change in the popup is saved at once.

| Control | What it does |
| --- | --- |
| Enable all redirects | the master switch. Off stops every redirect, including custom ones |
| Remove tracking parameters | takes `utm_*`, `fbclid`, `gclid`, `msclkid` and similar out of the links it redirects |
| Sites | one switch per site |
| Custom redirects | one switch per redirect. The list shows only when you have added one |
| Options | opens the Options page |
| Check this page | opens the check page for the tab you are on |

The popup also shows these when they apply:

- **A note after an update**, with **Details** and **Got it**. It says what was replaced or
  switched off.
- **A note about reading answers**, after an update from an earlier version. **Allow reading the
  answers** makes the browser ask. **Not now** puts the note away.
- **A box for a tab that was sent to a front end.** It says "This tab was sent here from" and the
  original site, and says what happened if the first front end did not answer. **Try another
  front end** moves the tab to the next instance. **Open the original** goes back to the original
  address and leaves that tab unredirected until you close it.

## When a link opens

A link to a listed site first goes to a short page of the extension. The page asks the front end
for the same page, once, with no cookies and no referrer. It sends the tab on only when the front
end answers with a page.

| What happens | What you see |
| --- | --- |
| The front end answers | the tab opens it. A front end that answered in the last five minutes opens at once |
| It does not answer, or answers with an error or a bot check that needs a person | the page says which front end did not answer and which it tries next |
| It is slow | after three seconds the page offers **Try another** and **Open the original**. After five seconds it moves on by itself |
| No instance works (five are tried at most) | the original address opens, with "No private front end worked" on the screen for a moment. That site stays on the original in that tab until you close it |

Other listed sites in that tab are still redirected. The wait before the original opens is at
most about seventeen seconds, and usually much less, because a connection that is refused fails at
once.

If you switch **Check a front end before opening it** off in Options, links go straight to the
front end.

## Options

Open Options from the popup. Changes to switches and instances are kept when you press **Save
Settings**. Adding or removing a custom redirect is saved at once. **Reset to Defaults** puts every
site, instance and custom redirect back to the defaults, after you confirm.

### Global settings

- **Enable all redirects** and **Remove tracking parameters**, as in the popup.
- **Check a front end before opening it, and use the next one when it does not work.**
- **Allow reading the answers of the front ends**: the optional permission that lets the extension
  tell an error page or a bot check from a real page. The browser asks you.
- **Check the front ends once a day**: off by default. See [Settings](Settings.md).
- **Check all instances**, **Stop checking** and **Forget check results**. A check asks each instance
  for its home page and one sample page and shows what came back.
- **Move every site whose instance does not serve content to one that does** shows after a check
  that found such sites.

### Site-specific settings

Each site has a card with:

- a switch to redirect the site;
- for a site that needs a permission, **Allow access**. Until you allow it, its links open normally;
- **Instance choice**: **Auto**, **Fixed** or **Random**;
- **Preferred Instance**, a list of the built-in instances and your own, with the result of the last
  check beside it. **Use** and a host name appears when a working instance is known;
- a **Check** button that names the site and says "instances", to check only that site;
- **Mark instances as dead**, a fold-out with a **Mark dead** or **Clear mark** button for each
  instance. A dead instance is never used, never picked by Auto or Random and not asked in a check.
  At least one instance of a site always stays in use;
- **+ Add Custom Instance**, to type your own HTTPS address and press **Add**. Up to ten per
  site. Your own instances are listed under **Custom Instances:** with a remove button, and they
  cannot be checked.

How the three choices work:

| Choice | What it does |
| --- | --- |
| Auto | uses the instance in use until a check finds that it does not work, or a page opened through it fails twice in a row, and another instance works. It then moves to that one and stays there. New installs start here |
| Fixed | uses the instance you pick. If it does not work when a link is opened, the next one is used for that link and your pick stays |
| Random | uses one of the instances that served content in your last check, drawn once per browser session |

### Backup

**Export settings** saves a file named `privacy-please-settings.json`. It includes your custom
redirects. **Import settings from a file** accepts a Privacy Please file or a LibRedirect file.
Importing changes only what the file contains. From a LibRedirect file only the instance lists are
used. An import lists every address it adds and every instance in use that it changes. A file that
adds or changes custom redirects is listed first, and nothing is applied until you press **Apply**.

## Custom redirects

A custom redirect sends a site that is not in the list to an address you choose.

1. In Options, find Custom redirects.
2. Under **Site**, type `fandom.com` for that host only, or `*.fandom.com` for the host and all its
   subdomains.
3. Under **Goes to**, type the HTTPS address, with no password and no query part.
4. Press **Add redirect**.
5. Your browser asks to read addresses of that one site. Allow it.

The path and query of the address you open are kept and put after your address. So
`https://fandom.com/wiki/Luke?utm_source=x` goes to `https://your-front-end.example/wiki/Luke`
when the target is `https://your-front-end.example`. Tracking parameters are removed while that
switch is on. The subdomain is not added.

If you decline the browser's question, the redirect is saved and marked as needing permission, with an
**Allow access** button. Its links open normally until you allow it. Removing a redirect gives that
access back, and so does **Reset to Defaults**. A file you import never grants access.

A redirect is refused when:

- its site is one the list already acts on (change that site's front end on its own card);
- it is a front end that links are sent to;
- it would send a page on a second time, so no chain and no loop can form;
- it covers the same pages as another redirect;
- there are already 50.

The server a redirect goes to sees the address you open, the same as an instance does.

## Check this page

In the popup, **Check this page** opens a page that says what happens to the address of the tab you
are on. You can type another address in the **Address** box and press **Check**. Nothing on this page
contacts any server. It shows:

- which site and which rule match;
- whether a switch or a missing browser permission stops the redirect;
- which instance is used and what the last check found about it;
- the tracking parameters it would remove;
- whether the browser holds the rules the extension gave it;
- what it cannot know: which other extensions are installed, whether another extension or a filter
  on your network changed the page first, and whether an instance works for you right now.

## The setup page

It opens once after a new install. See [Install](Install.md#after-you-install). You can do the same
things later from Options.
