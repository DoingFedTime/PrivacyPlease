# Tests

| What | How |
|---|---|
| Unit tests (site table, rules, migration, import and export, hostile addresses, the background against a stand-in browser API, README and manifest checks) | `node --test "tests/unit/*.test.js"` |
| Browser suites, Chromium | `python3 tests/browser/run.py --browser chromium --ext build/chrome` |
| Custom redirects with the browser's real permission prompt, Chromium | `xvfb-run -a python3 tests/browser/run.py --browser chromium --headed --ext build/chrome --suite rules` (run inside `unshare -rn` as the other suites are, with the display started inside it) |
| Browser suites, Firefox | `python3 tests/browser/run.py --browser firefox --ext build/firefox` |
| Update from an older version | `python3 tests/browser/upgrade.py --browser firefox --from <1.0.0 package> --to build/firefox`, or `--browser chromium --from <unpacked 1.0.4> --to build/chrome` |
| Sites whose host access became optional (Stack Overflow, Tumblr, Twitch): do they still redirect after an update, and if not, does the extension say so | `python3 tests/browser/optionalupdate.py --browser firefox --from <1.0.0 package or unpacked 1.0.4> --to build/firefox`, or `--browser chromium --from <unpacked Chrome 1.0.x> --to build/chrome`; add `--saved` to save settings in the old page first, `--revoke` to see it fail when access is taken away. Chrome 1.0.4 does not load in current Chromium (its YouTube rule uses a lookahead that Chrome refuses), so the copy used has that one rule removed |
| The browser reading the gate needs (`tools/browser-check.js`) | `node --test tests/unit/browser-check.test.js` (the last test starts a headless Chrome on 127.0.0.1 pages and is skipped when no Chrome is found). The reading itself is made with `npm run browser-check`, which needs the network |
| The release gate (`./build.sh --release`, `tools/release-gate.js`) | `node --test tests/unit/release-gate.test.js` (it needs no network: it reads `tools/results/browser-<date>.json`) |
| What a store update would ask the user | `python3 tests/browser/permissions.py --browser chromium`, or `--browser firefox --live-xpi <1.0.0 or 1.1.1 package>` |
| The harness itself (a browser that does not start is reported as that) | `python3 -m unittest tests/browser/test_drivers.py` |
| Accessibility (axe-core) | `AXE_CORE_JS=<path to axe.min.js> python3 tests/browser/run.py --browser chromium --ext build/chrome --suite a11y` |

Run `./build.sh` first: the browser tests load `build/<browser>`. Python needs `playwright` (with its Chromium) for Chromium and `selenium` with geckodriver and Firefox for Firefox; both run headless. Every request a browser makes goes through a local stand-in for the web (`tests/browser/mockweb.py`), so nothing leaves the machine and the tests can say which hosts were contacted.

`--ext` accepts any build, so a suite can be run against an older one to see it fail. `--suite` picks suites (default: all but `a11y`). `--grant-optional` runs a copy whose optional Wikipedia permission is already granted, which is the state after the user agrees (Chromium cannot answer that prompt headless).

The unit tests read `CORE_JS` if set, to run them against another copy of `core.js`, and `PP_SRC` (a folder holding `core.js`, `migrate.js` and `background.js`) to run the background tests against older sources. `tests/unit/lint.test.js` runs the AMO linter on the Firefox build, and on copies with a lower minimum Firefox, when `WEB_EXT` is the path of `web-ext`; without it those four tests are skipped.

`tests/cases.json` (one link per service and what it must become) and `tests/fixtures/hostile.json` are shared by the unit tests and the browser suites. `tests/fixtures/live-1.0.0-redirectSettings.json` is what the published Firefox 1.0.0 wrote after its own Options page saved.

The `allcontrols` suite uses every control of the three pages with real clicks and key presses and checks what each does: the instance choice of every site, Reset to Defaults (asked twice, once answered no), the address row of every site, the button that moves sites off a dead instance, the popup's tracking switch and Options button, and the check page's address field and Check button.

The `frontends` suite checks the three sites that have no public instance (YouTube Music, Google Translate, Stack Overflow): they ship switched off in Options and in the popup, the card says why, their links stay where they are, and a site turned on with an instance of the person's own redirects there. The suites that walk every case of `tests/cases.json` switch those three on first (`enable_all` in `suites/common.py`).

The `rules` suite is the custom redirects: adding one, declining and allowing the browser's permission prompt, the redirect and what it leaves alone, the switches, the check page, "open the original", a rule with subdomains, the checks that refuse an overlap or a loop, export, import with its list and Apply, reset, removal and the permission it gives back, and the limit of 50. Firefox answers its prompt through the notification. Chromium shows its prompt only when it runs headed, so `--headed` (on a private display; it needs `xdotool` and ImageMagick) answers it for real; headless, the page's request is replaced by one that says no and the steps that need a granted permission are skipped, with a note.

The `failover` suite is the page that checks a front end before a tab is sent there: a front end that answers (asked twice, once by the extension and once by the tab, and at once when it answered a moment ago), one that drops the connection, one that is slow (the buttons at three seconds, "Try another", "Open the original", a move at five seconds, a slow one that still answers), a bot check that needs a person and one that a browser passes by itself, a 502 and a 404, every instance dead (the original opens, three were asked, no loop, the next link in that tab stays on the original while another site there is still redirected), a Fixed pick that is dead, an instance that sends the tab back to the original, the popup's note and "Try another front end", the back button, the switch that turns it off and the daily check's switch. What the extension can read depends on the browser's permission for the front end servers, so Chromium runs it twice (as it is, and with `--grant-optional`); Firefox runs both parts in one go, the second after pressing the button in Options.

The `setup` suite is the page a new install opens: that the install opened it, what the two steps say, and the permission request behind each button (the front end servers, then the ten sites), declined and then allowed where the browser's prompt can be answered (Firefox, headed Chromium), and with the request replaced by a refusal that is recorded where it cannot (headless Chromium). The popup note that people get after an update is checked in the update test (`upgrade.py`, `notice` suite), because only a real update leaves it.

The `narrow` suite loads the popup, Options and the check page in a frame 360 pixels wide, which is what can be checked for Firefox for Android without a phone.

`tests/browser/helpers/` holds two small extensions that only the tests load: one asks Chromium for its permission warnings, one stands in for add-ons that run on YouTube pages.
