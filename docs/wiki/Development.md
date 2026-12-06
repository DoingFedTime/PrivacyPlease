# Development

## Layout

    README.md, CHANGELOG.md, LICENSE
    build.sh              builds both extensions and reproducible zips
    package.json          npm scripts that call the tools below. There are no dependencies
    manifests/            chrome.json and firefox.json. Only the manifests differ between browsers
    src/                  the extension, the same code for both browsers
      js/core.js          the site table, the custom redirects and every redirect decision
      js/background.js    Chrome: service worker that keeps the rules in step. Firefox: event page
      js/failover.js      which instance is tried first and next, and how a probe is judged
      js/probe.js         asks an instance for a page and reads what comes back
      js/go.js            the page a redirect goes to first
      js/migrate.js       takes settings over from earlier versions
      js/popup.js, options.js, selfcheck.js, welcome.js   the four pages
      html/, css/         the markup and styles of those pages, and of the page in go.js
      icons/              16, 48 and 128 pixel icons
    tests/
      unit/               node tests (site table, rules, failover, health, import, background, release gate)
      browser/            browser suites for Chromium and Firefox, with a local stand-in for the web
      cases.json          one link per service and what it must become
      fixtures/           shared test data
    tools/
      check-instances.js  probes every instance for its home page and a sample page
      browser-check.js    opens every instance in a real browser and writes the reading the gate needs
      release-gate.js     refuses a release when a default instance does not show its page
      results/            the latest readings
    store-assets/         store texts, listing.json, screenshots, promo images, privacy page
    docs/                 wiki/ (these pages), demo.gif, img/ (the README clips)

The code for both browsers is in `src/`. `core.js` holds the site table, the custom redirects and
every redirect decision. Chrome turns it into declarativeNetRequest rules, and Firefox answers
each request from it. Unit tests check that the two agree for every rule.

## Build

You need `node`, `zip` and `rsync`.

    ./build.sh                  # both browsers
    ./build.sh chrome           # one browser
    ./build.sh --release        # run the release gate first

- Output goes to `build/<browser>` (unpacked) and `dist/privacy-please-<version>-<browser>.zip`.
  `BUILD_DIR` and `DIST_DIR` change the folders.
- The zips are reproducible. Entries are sorted, with fixed timestamps and modes and no extra
  fields, so the same tree gives the same bytes.
- `dist/SHA256SUMS` lists the zip hashes. `dist/release-gate.txt` says whether the zips passed the
  gate. A build without `--release` is a development build and not for a store.
- The build stops when the two manifests carry different versions.

## Test

    node --test "tests/unit/*.test.js"

| What | How |
| --- | --- |
| Unit tests | `node --test "tests/unit/*.test.js"` |
| Browser suites, Chromium | `python3 tests/browser/run.py --browser chromium --ext build/chrome` |
| Browser suites, Firefox | `python3 tests/browser/run.py --browser firefox --ext build/firefox` |
| One suite | add `--suite failover` (names are listed at the top of `tests/browser/run.py`) |
| Update from an older version | `tests/browser/upgrade.py` and `tests/browser/optionalupdate.py` |
| What a store update would ask the user | `tests/browser/permissions.py` |

Run `./build.sh` first, because the browser tests load `build/<browser>`. Python needs `playwright`
with its Chromium for Chromium, and `selenium` with geckodriver and Firefox for Firefox. Both run
headless. Every request a browser makes goes through a local stand-in for the web
(`tests/browser/mockweb.py`), so nothing leaves the machine and the tests can say which hosts were
contacted. `tests/README.md` describes each suite and the options in full.

The AMO linter runs on the Firefox build from `tests/unit/lint.test.js` when `WEB_EXT` is the path
of `web-ext`. Without it those tests are skipped.

## Tools

| Command | What it does |
| --- | --- |
| `node tools/check-instances.js` | probes the instance lists. `--only genius.com,tenor.com` asks only those sites. Results go to `tools/results/` |
| `npm run browser-check` | opens each instance on the sample page of its site in a headless Chrome with a new profile and writes `tools/results/browser-<date>.json`. It needs the network |
| `node tools/release-gate.js` | judges the latest browser reading |

## Store images and the README clips

`tests/browser/storemedia.py` takes the stills and the README clips from the built extension, and
`store-assets/make_assets.py` builds the store images from the stills and writes
`store-assets/SHA256SUMS`. Both are described at the top of the files.

## Release

1. Set the version in both manifests. They must match.
2. Update `CHANGELOG.md`, `store-assets/release-notes.txt`, and the zip names in
   `store-assets/listing.json`.
3. Run `npm run browser-check` and read the list of instances that do not load. Move or replace
   them in `src/js/core.js` if a default is one of them.
4. Run the unit tests, and the browser suites for both browsers.
5. Run `./build.sh --release`. It builds nothing when the default instance of a site that ships
   switched on does not show its page in the latest reading, which can be at most 14 days old.
6. Upload the two zips from `dist/` to the stores. Only a package built with `--release` is for a
   store.

An update must not ask for a new permission. A permission that the update itself asked for would
make Chrome switch the extension off and Firefox ask again, which is why the sites added after
1.0.x and the front end servers are optional permissions.
