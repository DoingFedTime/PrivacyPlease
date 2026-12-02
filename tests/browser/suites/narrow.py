"""The popup, Options and the check page at the width of a phone (360 CSS pixels): nothing sticks out sideways, nothing is cut off.

Each page is loaded in a frame exactly 360 pixels wide inside another page of the extension, so the layout width is the phone's
in both browsers without resizing a window. This is what can be tested without a device; touch, the look of the popup panel
on Firefox for Android and the Android permission dialog need a phone.
"""
import json

from . import common as c

WIDTH = 360

LONG_HOST = 'https://' + '.'.join(['a' * 50] * 3) + '.example.org/' + 'p' * 20

POPUP_STATES = {
    'the popup as it opens': '',
    'the popup with the update note, the tab box and an error': '''
      d.getElementById("notice").hidden = false; d.getElementById("notice-text").textContent = "Privacy Please was updated. 4 services are no longer redirected: TikTok, Facebook, IMDb, Quora. 2 instances were replaced. YouTube Music, Google Translate are switched off. Tracking cleanup is on.";
      d.getElementById("tab-box").hidden = false; d.getElementById("tab-text").textContent = "This tab was sent here from www.youtube.com.";
      const e = d.getElementById("error"); e.hidden = false; e.textContent = "Could not save: " + "x".repeat(120);''',
}
OPTIONS_STATES = {
    'Options as it opens': '',
    'Options with the update note, an import report, a long message and an open custom row': '''
      d.getElementById("update-note").hidden = false; d.getElementById("update-note-list").textContent = "";
      for (const t of ["No longer redirected: Instagram, TikTok, Facebook, IMDb, Quora. No working front end could be found for them.", "Instances that stopped working were replaced: Reddit: teddit.net is now redlib.zanity.net.", "Switched off: YouTube Music, Google Translate. No public instance worked when this version was released. Add your own instance on the site's card and switch it on to use it."]) {
        const li = d.createElement("li"); li.textContent = t; d.getElementById("update-note-list").appendChild(li);
      }
      const box = d.getElementById("import-report"); box.hidden = false; box.textContent = "1 entry was skipped: " + "https://" + "a".repeat(80) + ".example";
      const m = d.getElementById("message"); m.textContent = "Imported " + "Reddit, ".repeat(10); m.className = "message ok";
      d.querySelector(".custom-input-container").style.display = "block";''',
    'Options with a custom address that has no place to break, check results and Random': '''
      const api = f.contentWindow.chrome || f.contentWindow.browser;
      const yt = f.contentWindow.PP.SITES.find((s) => s.key === "youtube.com").instances;
      await api.runtime.sendMessage({ action: "saveSettings", data: { sites: { "youtube.com": { customInstances: [%s], preferredInstance: %s, mode: "random" } } } });
      await api.runtime.sendMessage({ action: "recordHealth", data: [{ url: yt[0], state: "down", reason: "HTTP 502", ms: 5 }, { url: yt[1], state: "challenge", reason: "HTTP 200, bot check page: Just a moment...", ms: 5 }, { url: yt[2], state: "content", reason: "HTTP 200, 4000 bytes, Video", ms: 5 }] });
      await api.runtime.sendMessage({ action: "saveSettings", data: { sites: { "youtube.com": { deadInstances: [yt[3]] } } } });
      await f.contentWindow.load();
      d.querySelector('.site-card[data-site="youtube.com"] details').open = true;''' % (json.dumps(LONG_HOST), json.dumps(LONG_HOST)),
}
CHECK_STATES = {
    'the check page with a long address': '''
      d.getElementById("address").value = "https://www.youtube.com/watch?v=" + "a".repeat(300) + "&si=1";
      d.getElementById("form").requestSubmit();
      for (let i = 0; i < 50 && d.getElementById("result").hidden; i++) await new Promise((r) => setTimeout(r, 100));''',
}

MEASURE = '''
  const root = d.documentElement;
  const wide = [...d.querySelectorAll("body *")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (r.right > %(w)d + 0.5 || r.left < -0.5);
  }).map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && e.className.baseVal === undefined ? "." + String(e.className).split(" ")[0] : ""));
  const clipped = [...d.querySelectorAll("button, label, p, li, h1, h2, dt, dd, span")].filter((e) => {
    const cs = f.contentWindow.getComputedStyle(e);
    return (cs.overflow === "hidden" || cs.overflowX === "hidden") && e.scrollWidth > e.clientWidth + 1;
  }).map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + "." + String(e.className).split(" ")[0]);
  const small = [...d.querySelectorAll("button, select, input:not([type=checkbox]), a[href]")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.height < 24 || r.width < 24);
  }).map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + " " + Math.round(e.getBoundingClientRect().width) + "x" + Math.round(e.getBoundingClientRect().height));
  return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, wide, clipped, small };'''


def measure(host, page, prep, wait_for, script=None):
    return host.eval('''
      document.body.textContent = "";
      const f = document.createElement("iframe");
      f.style.cssText = "width:%(w)dpx;height:900px;border:0;display:block";
      f.src = %(page)s;
      document.body.appendChild(f);
      await new Promise((r) => { f.onload = r; });
      for (let i = 0; i < 80 && !(%(ready)s); i++) await new Promise((r) => setTimeout(r, 100));
      const d = f.contentDocument;
      %(prep)s
      await new Promise((r) => setTimeout(r, 200));
    ''' % {'w': WIDTH, 'page': json.dumps(page), 'ready': wait_for, 'prep': prep} + (script or MEASURE % {'w': WIDTH}))


def run(drv, mock, ck):
    c.wait_ready(drv)
    host = drv.ext_tab('html/selfcheck.html')
    groups = [
        ('html/popup.html', POPUP_STATES, 'f.contentDocument && f.contentDocument.querySelectorAll("#sites-list li").length >= 12'),
        ('html/options.html', OPTIONS_STATES, 'f.contentDocument && f.contentDocument.querySelectorAll(".site-card").length >= 12'),
        ('html/selfcheck.html', CHECK_STATES, 'f.contentDocument && f.contentDocument.getElementById("form")'),
    ]
    for page, states, ready in groups:
        ck.section(f'{page} at {WIDTH} px')
        for label, prep in states.items():
            r = measure(host, drv.origin + '/' + page, prep, ready)
            ck.ok(r['scrollWidth'] <= r['clientWidth'], f'{label}: no sideways scrolling (content {r["scrollWidth"]} px in {r["clientWidth"]} px)')
            ck.eq(r['wide'], [], f'{label}: nothing sticks out of the frame')
            ck.eq(r['clipped'], [], f'{label}: no text is cut off')
            if r['small']:
                print(f'  note: {label}: controls under 24 x 24 px: {r["small"]}')
    c.options(drv).eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    host.close()
