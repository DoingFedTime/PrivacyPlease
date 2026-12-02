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

### Permissions

- Both manifests list any site (`*://*/*`) as an optional host permission, so that the browser can be asked for the one site of a rule. It is not a required permission and an optional permission shows no install or update warning. Nothing new is asked for on update from 1.1.1.
- The Firefox webRequest listener is now registered for every address, because the sites are not known in advance. The browser passes it only the page loads of sites the extension has access to.

### Tests

- Unit tests for parsing, validation, the overlap and loop checks, both browsers' rules, export and import, and the background.
- A browser suite for custom redirects in both browsers, and a headed Chromium mode that answers the real permission prompt.
