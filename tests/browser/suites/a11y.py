"""axe-core on the popup and the Options page, in the states they can be in.

Needs the path of an axe-core build in AXE_CORE_JS (test only, never shipped). run.py adds that file to a copy of the extension
and the pages load it from there, so the extension's own content security policy still applies.
"""
import json
import os

from . import common as c

FAIL_ON = ('critical', 'serious', 'moderate')

PREP_OPTIONS = {
    'Options as it opens': '',
    'Options with the update note, the import report and an open custom-address row': '''
      document.getElementById("update-note").hidden = false;
      document.getElementById("update-note-list").textContent = "";
      for (const t of ["No longer redirected: Instagram.", "Instances were replaced: Reddit: a is now b.", "Tracking parameters are now removed."]) {
        const li = document.createElement("li"); li.textContent = t; document.getElementById("update-note-list").appendChild(li);
      }
      const box = document.getElementById("import-report"); box.hidden = false; box.textContent = "1 entry was skipped:";
      const row = document.querySelector(".custom-input-container"); row.style.display = "block";''',
    'Options with check results, Auto and Random sites, a dead instance and a bot check detail': '''
      const api = globalThis.browser || chrome;
      const yt = PP.SITES.find((s) => s.key === "youtube.com").instances;
      await api.runtime.sendMessage({ action: "recordHealth", data: [
        { url: yt[0], state: "down", reason: "HTTP 502", ms: 20 }, { url: yt[1], state: "challenge", reason: "HTTP 200, bot check page: Just a moment...", ms: 30 },
        { url: yt[2], state: "content", reason: "HTTP 200, 4000 bytes, Video", ms: 40 }] });
      await api.runtime.sendMessage({ action: "saveSettings", data: { sites: { "youtube.com": { deadInstances: [yt[3]] } } } });
      await load();
      document.querySelector('.site-card[data-site="youtube.com"] details').open = true;
      for (const key of ["youtube.com", "reddit.com"]) {
        const m = document.getElementById("mode-" + key); m.value = key === "youtube.com" ? "auto" : "random"; m.dispatchEvent(new Event("change"));
      }
      document.querySelector('.site-card[data-site="youtube.com"] .instance-select').value = yt[1];
      document.querySelector('.site-card[data-site="youtube.com"] .instance-select').dispatchEvent(new Event("change"));
      document.getElementById("message").textContent = "Checked 3 instances: 1 serve content, 1 need a browser check, 1 down.";''',
    'Options with an error message': 'document.getElementById("message").textContent = "Could not save: nope"; document.getElementById("message").className = "message error";',
}
PREP_POPUP = {
    'Popup as it opens': '',
    'Popup with the update note, the tab box and an error': '''
      document.getElementById("notice").hidden = false; document.getElementById("notice-text").textContent = "Privacy Please was updated. Tracking cleanup is on.";
      document.getElementById("tab-box").hidden = false; document.getElementById("tab-text").textContent = "This tab was sent here from www.youtube.com.";
      const e = document.getElementById("error"); e.hidden = false; e.textContent = "Could not save: nope";''',
    'Popup with the master switch off': '''
      document.getElementById("master-toggle").click();
      for (let i = 0; i < 30 && !document.getElementById("sites-list").classList.contains("off"); i++) await new Promise((r) => setTimeout(r, 100));''',
}


PREP_SELFCHECK = {
    'Check page as it opens': '',
    'Check page with a result': '''
      document.getElementById("address").value = "https://www.youtube.com/watch?v=abc123&si=1";
      document.getElementById("form").requestSubmit();
      for (let i = 0; i < 50 && document.getElementById("result").hidden; i++) await new Promise((r) => setTimeout(r, 100));''',
    'Check page with a blocked result, missing access, a stale check and a tab note': '''
      show({ address: { host: "en.wikipedia.org", path: "/wiki/Foo" }, site: { key: "wikipedia.org", label: "Wikipedia", frontend: "Wikiless", optional: true, enabled: true, mode: "random" },
        rule: { kind: "redirect", pattern: "^https?://x" }, verdict: "blocked", blockers: ["no access", "site off"], target: "https://w.example/wiki/Foo", removed: ["si"], permission: false,
        instance: { url: "https://w.example", mode: "random", builtin: true, health: { state: "down", reason: "HTTP 502", at: Date.now() - 20 * 86400000, fresh: false } },
        rules: { expected: 5, held: 3 }, tab: { skipped: false, cameFrom: null }, engine: "chrome", cameFrom: null });''',
    'Check page with an error': 'document.getElementById("error").hidden = false; document.getElementById("error").textContent = "Could not check: nope";',
}


def scan(tab, prep, ck, label):
    res = tab.eval(f'''
      {prep}
      if (!window.axe) {{
        await new Promise((resolve, reject) => {{
          const s = document.createElement('script');
          s.src = (globalThis.browser || chrome).runtime.getURL('axe.min.js');
          s.onload = resolve; s.onerror = () => reject(new Error('axe did not load'));
          document.head.appendChild(s);
        }});
      }}
      const r = await axe.run(document, {{ resultTypes: ['violations'] }});
      return {{ version: axe.version, violations: r.violations.map((v) => ({{ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4) }})) }};''')
    bad = [v for v in res['violations'] if v['impact'] in FAIL_ON]
    minor = [v for v in res['violations'] if v['impact'] not in FAIL_ON]
    for v in minor:
        print(f'  note ({v["impact"]}): {v["id"]} {v["nodes"]}')
    ck.eq([f'{v["id"]} ({v["impact"]}) {v["nodes"]}' for v in bad], [], f'{label}: no violation (axe {res["version"]})')


def run(drv, mock, ck):
    if not os.environ.get('AXE_CORE_JS'):
        raise RuntimeError('set AXE_CORE_JS to the path of axe.min.js')
    c.wait_ready(drv)
    ck.section('Options')
    for label, prep in PREP_OPTIONS.items():
        opts = c.options(drv)
        scan(opts, prep, ck, label)
        opts.close()
    ck.section('Popup')
    for label, prep in PREP_POPUP.items():
        pop = c.popup(drv)
        scan(pop, prep, ck, label)
        pop.close()
    ck.section('Check page')
    for label, prep in PREP_SELFCHECK.items():
        page = drv.ext_tab('html/selfcheck.html')
        scan(page, prep, ck, label)
        page.close()
