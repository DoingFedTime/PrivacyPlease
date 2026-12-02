# Changelog

Earlier releases: see `store-assets/release-notes.txt`.

## 1.2.0 (unreleased)

The manifests still say 1.1.1. The version is raised when 1.2.0 is released.

### Added

- Custom redirects. In Options you add a rule: a site (`fandom.com`, or `*.fandom.com` for the host and its subdomains) and an HTTPS address it goes to. The path and query are kept, and tracking parameters are removed while that switch is on.
- Rules work like the built-in sites: a switch each in Options and the popup, the master switch, "Check this page" names the rule, "Open the original" goes back, top-level page loads only, the address a rule goes to is never redirected again. Chrome uses declarativeNetRequest rules, Firefox the existing webRequest handler, both built from the same table.
- The browser is asked for access to exactly the rule's site when you add it. If you decline, the rule is saved and marked as needing permission, with an Allow access button. Removing a rule, or Reset to Defaults, gives its access back.
- A rule is refused when its site is one the table already acts on, when it is a front end that links are sent to, when it would send a page on a second time, when it covers the same pages as another rule, or when there are 50.
- Export includes the rules. An import that adds or changes rules lists each rule and its target first and applies nothing until you press Apply. An imported rule waits for you to allow its site.

- A front end that does not work is no longer where a link ends up. A link first goes to a short page of the extension, which asks the front end for the same page once, with no cookies, and sends the tab on only when it answers with a page. When the front end does not answer within five seconds, answers with an error, or shows a bot check that needs a person, the next instance is asked (five at most), and when none works the original address opens, with that site left alone in that tab so that it cannot redirect again. The page says which front end it is waiting for and offers "Try another" and "Open the original" after three seconds. A front end that answered in the last five minutes is opened at once. Switch it off in Options and links go straight to the front end as before.
- The extension remembers what each instance did (from these pages and from checks) on this device, one entry per instance. An instance that failed is tried after the others for 30 seconds, after a second failure in a row for 2 minutes, then 8 minutes, then half an hour at most; one success clears it. It is never left out: when the others have failed it is asked again, so a short outage of every instance of a site does not send the link to the original. Auto sites move to an instance that is known to work, after the same instance failed twice in a row.
- New installs start on Auto. A Fixed pick that is down is skipped for that link, and the popup says so; the pick stays. Settings from earlier versions keep their way of choosing.
- The popup shows what happened to a tab and has "Try another front end".
- An optional daily check of the front ends (off by default, never switched on by a settings file).
- A release gate: `./build.sh --release` builds nothing when the default instance of a site that ships switched on does not show its page in the latest browser reading.
- The instance check in Options moved to `probe.js`, which the new page and the daily check share.

### Removed

- `twitch.sudovanilla.org` from the Twitch instances: a browser check found it broken.

### Permissions

- `alarms`, for the daily check. It shows no warning in Chrome and no prompt in Firefox, so an update from 1.0.x or 1.1.1 shows nothing new. The page that checks a front end is listed as a web accessible resource for any address, which is not a permission. The extension does not use `tabs`, `webNavigation`, `declarativeNetRequestFeedback` or `notifications`, which would show "Read your browsing history" or a notification warning in Chrome and a prompt in Firefox. `tests/browser/permissions.py` measures this in both browsers, and its Firefox check of API permissions, which had read an empty list for Manifest V3, now reads the right one.
- Both manifests list any site (`*://*/*`) as an optional host permission, so that the browser can be asked for the one site of a rule. It is not a required permission and an optional permission shows no install or update warning. Nothing new is asked for on update from 1.1.1.
- The Firefox webRequest listener is now registered for every address, because the sites are not known in advance. The browser passes it only the page loads of sites the extension has access to.

### Tests

- Unit tests for parsing, validation, the overlap and loop checks, both browsers' rules, export and import, and the background.
- Unit tests for the order of instances, the memory of what failed, how a probe is judged, the page's address, the background's part and the release gate. A browser suite (`failover`) with a dead, a slow, a bot-check, an error-answering and a looping instance, all instances dead, a Fixed pick that is dead, and the popup, in both browsers and with access to the front ends allowed and not.
- A browser suite for custom redirects in both browsers, and a headed Chromium mode that answers the real permission prompt.
