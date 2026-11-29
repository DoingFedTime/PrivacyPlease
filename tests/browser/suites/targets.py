"""Every control a person has to press is at least 24 by 24 CSS pixels (WCAG 2.2, success criterion 2.5.8, Target Size Minimum).

The popup, Options and the check page are measured in the states that draw the most controls: the open custom-address row, a
custom address with its remove button, the list of instances that can be marked dead, an update note. A switch is the label
that holds the hidden checkbox, since that is what a finger lands on. Controls that are not shown, and disabled ones, are not
targets. The pages are measured in a frame 360 pixels wide (the width of a phone), where nothing has room to spare.
"""
import json

from . import common as c
from .narrow import CHECK_STATES, OPTIONS_STATES, POPUP_STATES, measure

SMALL = '''
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && f.contentWindow.getComputedStyle(e).visibility !== "hidden"; };
  const named = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : "") +
    (e.getAttribute("aria-label") ? " [" + e.getAttribute("aria-label").slice(0, 40) + "]" : e.textContent.trim() ? " [" + e.textContent.trim().slice(0, 30) + "]" : "");
  const small = [];
  let count = 0;
  for (const e of d.querySelectorAll("button, select, a[href], summary, textarea, input:not([type=hidden])")) {
    if (e.disabled) continue;
    const box = e.tagName === "INPUT" && (e.type === "checkbox" || e.type === "radio") ? (e.closest("label") || e) : e;
    if (!shown(box)) continue;
    count++;
    const r = box.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) small.push(named(e) + " " + Math.round(r.width * 10) / 10 + "x" + Math.round(r.height * 10) / 10);
  }
  return { count, small };'''

# A custom address with its remove button, the list of instances that can be marked dead, an open custom row, and the button that
# switches a site to an instance that serves content
EXTRA_OPTIONS = '''
      const api = f.contentWindow.chrome || f.contentWindow.browser;
      const yt = f.contentWindow.PP.SITES.find((s) => s.key === "youtube.com").instances;
      await api.runtime.sendMessage({ action: "saveSettings", data: { sites: { "youtube.com": { customInstances: ["https://my.example.org"] } } } });
      await api.runtime.sendMessage({ action: "recordHealth", data: [{ url: yt[0], state: "down", reason: "HTTP 502", ms: 5 }, { url: yt[1], state: "content", reason: "HTTP 200, 4000 bytes, Video", ms: 5 }] });
      await f.contentWindow.load();
      d.querySelector('.site-card[data-site="youtube.com"] details').open = true;
      d.querySelector(".custom-input-container").style.display = "block";'''


def run(drv, mock, ck):
    c.wait_ready(drv)
    host = drv.ext_tab('html/selfcheck.html')
    groups = [
        ('html/popup.html', POPUP_STATES, 'f.contentDocument && f.contentDocument.querySelectorAll("#sites-list li").length >= 12'),
        ('html/options.html', dict(OPTIONS_STATES, **{'Options with a custom address, the dead-instance list and an open custom row': EXTRA_OPTIONS}),
         'f.contentDocument && f.contentDocument.querySelectorAll(".site-card").length >= 12'),
        ('html/selfcheck.html', CHECK_STATES, 'f.contentDocument && f.contentDocument.getElementById("form")'),
    ]
    for page, states, ready in groups:
        ck.section(f'{page}: targets of at least 24 x 24 px')
        for label, prep in states.items():
            r = measure(host, drv.origin + '/' + page, prep, ready, SMALL)
            ck.ok(r['count'] >= 1, f'{label}: {r["count"]} controls measured')
            ck.eq(r['small'], [], f'{label}: no control under 24 x 24 px')
    c.options(drv).eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    host.close()
