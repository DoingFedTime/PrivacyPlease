"""Helpers shared by the suites: waiting, visiting a URL, and driving the Options and popup pages."""
import json
import time


def wait_for(tab, body, seconds=15):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if tab.eval(body):
                return True
        except RuntimeError:
            pass
        time.sleep(0.2)
    return False


def settle_hop(drv, tab, seconds=15):
    """A redirect first goes to the extension's own page, which asks the front end and then moves the tab on. Waits until the tab has left it."""
    end = time.time() + seconds
    # Firefox shows about:blank for a moment between the page and the address it moves the tab to
    while time.time() < end and (tab.url.startswith(drv.origin + '/html/go.html') or tab.url == 'about:blank'):
        tab.pause(0.2)
    return tab.url


def visit(drv, url, wait=True):
    """Opens `url` in a fresh tab and returns the URL the tab ends on (after the page that checks the front end has moved it on)."""
    tab = drv.tab()
    tab.goto(url)
    final = settle_hop(drv, tab)
    if final == 'about:blank':
        print('  note: no navigation committed for', url, '-', getattr(tab, 'last_error', 'no error')[:300].replace('\n', ' '))
    tab.close()
    return final


def options(drv):
    tab = drv.ext_tab('html/options.html')
    time.sleep(0.5)
    if not wait_for(tab, 'return document.querySelectorAll(".site-card").length >= 12', 4):
        tab.goto(tab.url)  # 1.0.4 answers its first request before its settings are loaded; a reload fills the page
        wait_for(tab, 'return document.querySelectorAll(".site-card").length >= 12')
    return tab


def popup(drv):
    tab = drv.ext_tab('html/popup.html')
    wait_for(tab, 'return document.querySelectorAll("#sites-list li").length >= 12')
    return tab


def site_toggle(site):
    return f'.site-toggle[data-site="{site}"], .site-card[data-site="{site}"] .site-toggle'


def set_checked(tab, selector, on):
    tab.eval(f'''const t = document.querySelector({json.dumps(selector)});
      if (t.checked !== {str(on).lower()}) t.click();''')


def choose(tab, site, url):
    ok = tab.eval(f'''const s = document.getElementById("instance-{site}");
      if (![...s.options].some((o) => o.value === {json.dumps(url)})) return false;
      s.value = {json.dumps(url)}; s.dispatchEvent(new Event("change")); return true;''')
    return ok


def add_custom(tab, site, url):
    """Adds a custom instance through the page's own controls and selects it."""
    tab.eval(f'''const btn = document.querySelector('.add-custom-btn[data-site="{site}"], .site-card[data-site="{site}"] .add-custom-btn');
      btn.click();''')
    box = f'.add-custom-btn[data-site="{site}"] + div, .site-card[data-site="{site}"] .custom-input-container'
    tab.eval(f'''const row = document.querySelector({json.dumps(box)});
      const input = row.querySelector(".custom-instance-input");
      input.value = {json.dumps(url)};
      row.querySelector(".custom-add-btn").click();''')


def remove_custom(tab, site, url):
    tab.eval(f'''const u = {json.dumps(url)};
      [...document.querySelectorAll('.remove-custom-btn')].find((b) => b.dataset.instance === u || (b.getAttribute('aria-label') || '').includes(u)).click();''')


def save(tab):
    tab.click('#save-btn')


def save_and_wait(tab, seconds=15):
    """Presses Save and waits until the page has drawn the saved settings. The page says so last ("Settings saved"), after it has
    replaced its cards, so a click on a card before that can land on an element that is about to be replaced."""
    tab.eval('document.getElementById("message").textContent = ""')
    tab.click('#save-btn')
    return wait_for(tab, 'return document.getElementById("message").textContent === "Settings saved"', seconds)


def applied(tab, site, enabled, instance=None, master=None):
    """True once the background has taken the change over: the settings it reports match and, on Chrome, the browser's
    redirect rules are exactly the ones those settings imply. Builds that do not answer in the current shape (1.0.4) just get a pause."""
    return tab.eval(f'''
      const api = globalThis.browser || chrome;
      const r = await api.runtime.sendMessage({{ action: 'getSettings' }});
      if (!r || !r.ok) {{ await new Promise((res) => setTimeout(res, 1500)); return true; }}
      const s = r.result.sites[{json.dumps(site)}];
      if (s.enabled !== {json.dumps(enabled)}) return false;
      if ({json.dumps(instance)} && s.preferredInstance !== {json.dumps(instance)}) return false;
      if ({json.dumps(master)} !== null && r.result.extensionEnabled !== {json.dumps(master)}) return false;
      if (api.declarativeNetRequest && typeof PP !== 'undefined') {{
        const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
        const st = await api.storage.local.get(['extensionEnabled', 'stripTracking', 'siteSettings']);
        const want = PP.buildDnrRules(PP.normalize(st));
        const have = await api.declarativeNetRequest.getDynamicRules();
        return canon(want) === canon(have);
      }}
      return true;''')


def enable_all(tab):
    """Switches every site on through the message the pages send. The defaults ship the sites that have no public instance
    (YouTube Music, Google Translate, Stack Overflow) switched off, and a suite that walks every case in cases.json needs them on."""
    tab.eval('''const api = globalThis.browser || chrome;
      const now = (await api.runtime.sendMessage({ action: 'getSettings' })).result;
      const sites = {};
      for (const key of Object.keys(now.sites)) sites[key] = { enabled: true };
      const r = await api.runtime.sendMessage({ action: 'saveSettings', data: { sites } });
      if (!r.ok) throw new Error(r.error);
      return true;''')
    end = time.time() + 15
    while time.time() < end and not applied(tab, 'translate.google.com', True):
        time.sleep(0.2)


def wait_ready(drv, site='youtube.com'):
    """Blocks until the extension has finished its first start (settings written, browser rules in place)."""
    tab = options(drv)
    end = time.time() + 15
    while time.time() < end and not applied(tab, site, True):
        time.sleep(0.2)
    tab.close()


def auto_grant(drv):
    """Firefox: lets a permission request from a click be granted without the dialog nobody can answer headless.
    Chromium has no such switch; its suites run on a copy that already holds the permissions (run.py --grant-optional)."""
    if drv.name != 'firefox':
        return
    drv.d.set_context('chrome')
    try:
        drv.d.execute_script("Services.prefs.setBoolPref('extensions.webextOptionalPermissionPrompts', false)")
    finally:
        drv.d.set_context('content')


def show_prompts(drv, shown):
    """Firefox: sets whether a permission request shows its prompt (the browser's default, which a test can answer) or is granted at once
    (what auto_grant does, and what an earlier suite may have left on). Returns the setting that was in force, to put back."""
    if drv.name != 'firefox':
        return shown
    drv.d.set_context('chrome')
    try:
        before = drv.d.execute_script("return Services.prefs.getBoolPref('extensions.webextOptionalPermissionPrompts', true)")
        drv.d.execute_script("Services.prefs.setBoolPref('extensions.webextOptionalPermissionPrompts', arguments[0])", shown)
        return before
    finally:
        drv.d.set_context('content')


def load_cases():
    from pathlib import Path
    return json.loads((Path(__file__).resolve().parents[2] / 'cases.json').read_text())['cases']
