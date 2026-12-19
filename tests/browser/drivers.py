"""One small interface over the two browsers the suites run in.

Chromium runs through Playwright with the extension loaded unpacked; Firefox runs through Selenium and geckodriver with
the extension installed as a temporary add-on. Both are started headless with every request sent through MockWeb, so a
suite can say which hosts were contacted. A Tab has the same methods in both browsers.
"""
import json
import os
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path

FIREFOX_BIN = os.environ.get('FIREFOX_BIN', '/usr/bin/firefox')
EXT_UUID = '5b1c4d2e-7a3f-4c1b-9e0d-1f2a3b4c5d6e'


def _manifest(ext):
    p = Path(ext)
    if p.is_file():  # a packed add-on (.xpi or .zip)
        with zipfile.ZipFile(p) as z:
            return json.loads(z.read('manifest.json'))
    return json.loads((p / 'manifest.json').read_text())


def wrap_body(body):
    return '(async () => {' + body + '\n})()'


class ChromiumTab:
    def __init__(self, drv, page):
        self.drv, self.page = drv, page

    @property
    def url(self):
        return self.page.url

    def goto(self, url, wait='load'):
        try:
            self.page.goto(url, wait_until=wait, timeout=20000)
        except Exception as e:  # a navigation that ends on a dropped connection still has a final URL
            self.last_error = str(e)
        return self.page.url

    def eval(self, body):
        """Runs an async function body in the page and returns its JSON-able result."""
        return self.page.evaluate(wrap_body(body))

    def click(self, sel):
        # the switches are visually hidden checkboxes behind a slider, so click the element itself
        self.eval(f'document.querySelector({json.dumps(sel)}).click()')

    def press(self, sel):
        """A real mouse click (counts as user input, which permission requests need)."""
        self.page.locator(sel).first.click(timeout=10000)

    def fill(self, sel, text):
        self.page.fill(sel, text)

    def select(self, sel, value):
        """Chooses an option of a select the way a person does (the page gets input and change events)."""
        self.page.select_option(sel, value)

    def key(self, sel, name):
        """Focuses `sel` and presses one key ('Enter', 'Escape') on it."""
        self.page.press(sel, name)

    def count(self, sel):
        return self.page.locator(sel).count()

    def text(self, sel):
        return self.page.locator(sel).first.inner_text()

    def download_text(self, sel):
        """Clicks `sel` and returns the text of the file the browser downloads."""
        with self.page.expect_download(timeout=15000) as info:
            self.press(sel)
        return Path(info.value.path()).read_text()

    def set_file(self, sel, path):
        self.page.set_input_files(sel, str(path))

    def pause(self, seconds):
        """Waits while letting the browser connection deliver events (a plain sleep would not update `url`)."""
        self.page.wait_for_timeout(int(seconds * 1000))

    def screenshot(self, path):
        self.page.screenshot(path=str(path))

    def close(self):
        self.page.close()


class ChromiumDriver:
    name = 'chromium'
    # The browser's own background traffic (time sync, sign-in checks, push registration) cannot be switched off with flags.
    # Suites ignore these vendor domains and nothing else.
    vendor_domains = ('google.com', 'googleapis.com', 'gstatic.com')

    # Chromium shows its permission prompt inside its own window, which only exists when the browser runs headed (on a display,
    # for the suites a private Xvfb). Headless it never appears, and a request waits for ever.
    PROMPT_COLOUR = b'\xd3\xe3\xfd'  # the background of the prompt's "Allow" button; nothing of the extension's pages has it

    def __init__(self, ext_dir, mock, scratch, profile=None, extras=(), headed=False):
        self.ext_dir, self.mock, self.scratch = str(Path(ext_dir).resolve()), mock, scratch
        self.profile = profile
        self.extras = [str(Path(e).resolve()) for e in extras]
        self.ext_id = None
        self.headed = headed

    @property
    def can_answer_prompt(self):
        return self.headed

    def _prompt_visible(self):
        shot = subprocess.run(['import', '-window', 'root', '-depth', '8', 'ppm:-'], capture_output=True, check=True).stdout
        return shot.count(self.PROMPT_COLOUR) > 300

    def answer_prompt(self, allow, seconds=15):
        """Presses Allow or Deny on the permission prompt the browser is showing. Returns False when none appeared in time."""
        end = time.time() + seconds
        while time.time() < end:
            if self._prompt_visible():
                # Deny has the focus; Tab moves it to Allow. Both buttons act on Enter.
                keys = ['Tab', 'Return'] if allow else ['Return']
                for key in keys:
                    subprocess.run(['xdotool', 'key', key], check=True)
                    time.sleep(0.15)
                return True
            time.sleep(0.25)
        return False

    def start(self):
        from playwright.sync_api import sync_playwright
        self.pw = sync_playwright().start()
        profile = self.profile or tempfile.mkdtemp(prefix='pp-chromium-', dir=self.scratch)
        args = [
            '--disable-extensions-except=' + ','.join([self.ext_dir] + self.extras), '--load-extension=' + ','.join([self.ext_dir] + self.extras),
            f'--proxy-server=http://127.0.0.1:{self.mock.port}', '--proxy-bypass-list=<-loopback>',
            '--ignore-certificate-errors', '--disable-background-networking', '--disable-component-update',
            '--disable-sync', '--no-first-run', '--no-default-browser-check', '--disable-default-apps',
            '--disable-breakpad', '--metrics-recording-only', '--disable-domain-reliability',
            '--disable-features=DisableLoadExtensionCommandLineSwitch,OptimizationHints,MediaRouter,AutofillServerCommunication',
        ]
        self.ctx = self.pw.chromium.launch_persistent_context(
            profile, channel='chromium', headless=not self.headed, args=args, ignore_https_errors=True,
            ignore_default_args=['--disable-extensions'], viewport={'width': 900, 'height': 900})
        self.profile = profile
        sw = self.ctx.service_workers[0] if self.ctx.service_workers else self.ctx.wait_for_event('serviceworker', timeout=15000)
        self.ext_id = sw.url.split('/')[2]
        self.origin = f'chrome-extension://{self.ext_id}'

    def on_every_page(self, js):
        """Runs `js` at the start of every page that opens from now on, in every tab (a test stand-in for a part of the browser that cannot be made to fail)."""
        self.ctx.add_init_script(script=js)

    def tab(self, url=None):
        t = ChromiumTab(self, self.ctx.new_page())
        if url:
            t.goto(url)
        return t

    def ext_tab(self, path):
        return self.tab(f'{self.origin}/{path}')

    def tab_count(self):
        return len(self.ctx.pages)

    def find_tab(self, prefix, seconds=15):
        """The open tab whose address starts with `prefix`, once there is one."""
        end = time.time() + seconds
        while time.time() < end:
            for page in self.ctx.pages:
                if page.url.startswith(prefix):
                    return ChromiumTab(self, page)
            self.ctx.pages[0].wait_for_timeout(200)
        return None

    def stop(self):
        # Also runs after a start that failed half way: whatever was not made yet is not closed, so the error that
        # stopped the start is the one the person reads, not one about a missing attribute.
        ctx, pw = getattr(self, 'ctx', None), getattr(self, 'pw', None)
        try:
            if ctx is not None:
                ctx.close()
        finally:
            if pw is not None:
                pw.stop()


class FirefoxTab:
    def __init__(self, drv, handle):
        self.drv, self.handle = drv, handle

    def _go(self):
        self.drv.d.switch_to.window(self.handle)
        return self.drv.d

    @property
    def url(self):
        return self._go().current_url

    def goto(self, url, wait='load'):
        d = self._go()
        try:
            d.get(url)
        except Exception as e:
            self.last_error = str(e)
        return d.current_url

    def eval(self, body):
        d = self._go()
        res = d.execute_async_script(
            'const done = arguments[arguments.length - 1];'
            f'{wrap_body(body)}.then((v) => done(v === undefined ? null : v), (e) => done({{__error: String((e && e.message) || e)}}))')
        if isinstance(res, dict) and '__error' in res:
            raise RuntimeError(res['__error'])
        return res

    def _find(self, sel):
        from selenium.webdriver.common.by import By
        return self._go().find_element(By.CSS_SELECTOR, sel)

    def click(self, sel):
        self.eval(f'document.querySelector({json.dumps(sel)}).click()')

    def press(self, sel):
        self._find(sel).click()

    def fill(self, sel, text):
        el = self._find(sel)
        el.clear()
        el.send_keys(text)

    def select(self, sel, value):
        from selenium.webdriver.support.ui import Select
        Select(self._find(sel)).select_by_value(value)

    def key(self, sel, name):
        from selenium.webdriver.common.keys import Keys
        self._find(sel).send_keys({'Enter': Keys.ENTER, 'Escape': Keys.ESCAPE}[name])

    def count(self, sel):
        from selenium.webdriver.common.by import By
        return len(self._go().find_elements(By.CSS_SELECTOR, sel))

    def text(self, sel):
        return self._find(sel).text

    def download_text(self, sel):
        folder = Path(self.drv.download_dir)
        before = set(folder.iterdir())
        self.press(sel)
        end = time.time() + 15
        while time.time() < end:
            new = [f for f in folder.iterdir() if f not in before and not f.name.endswith('.part')]
            if new:
                time.sleep(0.3)
                return new[0].read_text()
            time.sleep(0.2)
        raise RuntimeError('no download appeared')

    def set_file(self, sel, path):
        self._find(sel).send_keys(str(path))

    def pause(self, seconds):
        time.sleep(seconds)

    def screenshot(self, path):
        self._go().save_screenshot(str(path))

    def close(self):
        d = self._go()
        d.close()
        d.switch_to.window(d.window_handles[0])


class FirefoxDriver:
    name = 'firefox'
    vendor_domains = ('mozilla.com', 'mozilla.org', 'mozilla.net', 'firefox.com')

    can_answer_prompt = True

    def __init__(self, ext_dir, mock, scratch, profile=None, extras=(), headed=False):
        self.ext_dir, self.mock, self.scratch = str(Path(ext_dir).resolve()), mock, scratch
        self.extras = [str(Path(e).resolve()) for e in extras]
        self.profile_dir = profile
        self.gecko_id = _manifest(ext_dir)['browser_specific_settings']['gecko']['id']
        self.origin = f'moz-extension://{EXT_UUID}'

    def start(self):
        from selenium import webdriver
        from selenium.webdriver.firefox.options import Options
        from selenium.webdriver.firefox.service import Service
        opts = Options()
        opts.binary_location = FIREFOX_BIN
        opts.add_argument('-headless')
        opts.add_argument('--width=900')
        opts.add_argument('--height=900')
        opts.accept_insecure_certs = True
        prefs = {
            'extensions.webextensions.uuids': json.dumps({self.gecko_id: EXT_UUID}),
            'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': self.mock.port,
            'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': self.mock.port, 'network.proxy.no_proxies_on': '',
            'network.proxy.allow_hijacking_localhost': True,
            # keep the browser itself quiet so that every request the control window sees is the extension's
            'app.update.enabled': False, 'app.update.auto': False, 'extensions.update.enabled': False,
            'extensions.getAddons.cache.enabled': False, 'extensions.blocklist.enabled': False,
            'browser.safebrowsing.malware.enabled': False, 'browser.safebrowsing.phishing.enabled': False,
            'browser.safebrowsing.downloads.enabled': False, 'browser.safebrowsing.blockedURIs.enabled': False,
            'datareporting.healthreport.uploadEnabled': False, 'datareporting.policy.dataSubmissionEnabled': False,
            'toolkit.telemetry.enabled': False, 'toolkit.telemetry.unified': False, 'toolkit.telemetry.reportingpolicy.firstRun': False,
            'network.captive-portal-service.enabled': False, 'network.connectivity-service.enabled': False,
            'network.dns.disablePrefetch': True, 'network.prefetch-next': False, 'network.predictor.enabled': False,
            'browser.search.update': False, 'browser.region.update.enabled': False, 'browser.region.network.url': '',
            'services.settings.server': 'http://127.0.0.1:9/v1', 'security.remote_settings.crlite_filters.enabled': False,
            'security.pki.crlite_mode': 0, 'media.gmp-provider.enabled': False, 'browser.newtabpage.enabled': False,
            'browser.urlbar.suggest.quicksuggest.nonsponsored': False, 'browser.urlbar.suggest.quicksuggest.sponsored': False,
            'browser.startup.homepage': 'about:blank', 'browser.shell.checkDefaultBrowser': False,
            'extensions.systemAddon.update.enabled': False, 'extensions.autoDisableScopes': 0,
            'dom.security.https_first': False, 'network.http.speculative-parallel-limit': 0,
            'browser.discovery.enabled': False, 'extensions.htmlaboutaddons.recommendations.enabled': False,
        }
        for k, v in prefs.items():
            opts.set_preference(k, v)
        self.download_dir = tempfile.mkdtemp(prefix='pp-downloads-', dir=self.scratch)
        for k, v in {'browser.download.folderList': 2, 'browser.download.dir': self.download_dir, 'browser.download.useDownloadDir': True,
                     'browser.helperApps.neverAsk.saveToDisk': 'application/json,application/octet-stream',
                     'browser.download.manager.showWhenStarting': False, 'browser.download.alwaysOpenPanel': False}.items():
            opts.set_preference(k, v)
        self.profile_dir = self.profile_dir or tempfile.mkdtemp(prefix='pp-firefox-', dir=self.scratch)
        opts.add_argument('-profile')
        opts.add_argument(self.profile_dir)
        service = Service(os.environ.get('GECKODRIVER') or None, service_args=['--allow-system-access'])
        self.d = webdriver.Firefox(options=opts, service=service)
        self.d.install_addon(self.ext_dir, temporary=True)
        for extra in self.extras:
            self.d.install_addon(extra, temporary=True)
        self.first = self.d.current_window_handle

    def answer_prompt(self, allow, seconds=15):
        """Presses Allow or Deny on the permission notification the browser is showing (the notification's own button actions).
        Returns False when none appeared in time."""
        end = time.time() + seconds
        self.d.set_context('chrome')
        try:
            while time.time() < end:
                done = self.d.execute_script("""
                  const w = Services.wm.getMostRecentWindow('navigator:browser');
                  const n = w.PopupNotifications._currentNotifications.find((x) => x.id === 'addon-webext-permissions');
                  if (!n) return false;
                  if (arguments[0]) n.mainAction.callback({}); else n.secondaryActions[0].callback({});
                  return true;""", allow)
                if done:
                    return True
                time.sleep(0.25)
            return False
        finally:
            self.d.set_context('content')

    def tab(self, url=None):
        self.d.switch_to.new_window('tab')
        t = FirefoxTab(self, self.d.current_window_handle)
        if url:
            t.goto(url)
        return t

    def ext_tab(self, path):
        d = self.d
        before = set(d.window_handles)
        d.set_context('chrome')
        d.execute_script('const t = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); gBrowser.selectedTab = t;', f'{self.origin}/{path}')
        d.set_context('content')
        deadline = time.time() + 10
        while time.time() < deadline:
            new = [h for h in d.window_handles if h not in before]
            if new:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError('extension tab did not open')
        tab = FirefoxTab(self, new[0])
        d.switch_to.window(new[0])
        deadline = time.time() + 10
        while time.time() < deadline and not d.current_url.startswith('moz-extension://'):
            time.sleep(0.1)
        # The address changes before the page's scripts have run; a test that uses the page at once would find none of its
        # globals (PP, the page's own functions). Chromium's goto already waits for the load event.
        while time.time() < deadline and d.execute_script('return document.readyState') != 'complete':
            time.sleep(0.1)
        return tab

    def tab_count(self):
        return len(self.d.window_handles)

    def find_tab(self, prefix, seconds=15):
        end = time.time() + seconds
        while time.time() < end:
            for handle in self.d.window_handles:
                self.d.switch_to.window(handle)
                if self.d.current_url.startswith(prefix):
                    return FirefoxTab(self, handle)
            time.sleep(0.2)
        return None

    def stop(self):
        d = getattr(self, 'd', None)  # not there when the browser did not start
        if d is not None:
            d.quit()


def make_driver(browser, ext_dir, mock, scratch, profile=None, extras=(), headed=False):
    """`headed` runs Chromium on the display in DISPLAY (the suites use a private Xvfb), which is what lets a test answer its permission prompts."""
    return {'chromium': ChromiumDriver, 'firefox': FirefoxDriver}[browser](ext_dir, mock, scratch, profile, extras, headed)
