"""Open the original: a tab the extension sent to a front end can go back, and stays unredirected until it is closed."""
import json
import time
from urllib.parse import quote

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123'
YT2 = 'https://www.youtube.com/watch?v=second'


def ask(tab, action, tab_id, url):
    return tab.eval(f'''const r = await (globalThis.browser || chrome).runtime.sendMessage({{ action: {json.dumps(action)}, data: {{ tabId: {tab_id}, url: {json.dumps(url)} }} }});
      return r;''')


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    first = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances[0]')

    ck.section('A tab the extension redirected')
    tab_id = opts.eval(f'return (await (globalThis.browser || chrome).tabs.create({{ url: {json.dumps(YT)} }})).id')
    tab = drv.find_tab(first)
    ck.ok(tab is not None, 'the new tab ends on the front end')
    if tab is None:
        return
    instance_url = tab.url
    found = ask(opts, 'originalFor', tab_id, instance_url)
    ck.ok(found['ok'] and found['result']['url'] == YT, 'the extension can say where the tab came from: ' + json.dumps(found))

    blind = ask(opts, 'originalFor', tab_id, None)['result']['url']
    if drv.name == 'firefox':
        ck.eq(blind, YT, 'Firefox remembers the address it redirected, so it needs nothing from the tab')
    else:
        ck.eq(blind, None, 'Chrome cannot know the original without the tab address (the popup reads it with activeTab)')

    ck.section('The popup offers it')
    pop = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(instance_url, safe="")}')
    ck.ok(c.wait_for(pop, 'return !document.getElementById("tab-box").hidden', 10), 'the popup shows "Open the original" for that tab')
    text = pop.eval('return document.getElementById("tab-text").textContent')
    ck.ok('www.youtube.com' in text, 'and says where it came from: ' + text)

    ck.section('Opening the original')
    mock.clear()
    pop.click('#open-original')
    end = time.time() + 15
    while time.time() < end and not tab.url.startswith('https://www.youtube.com/'):
        tab.pause(0.2)
    ck.eq(tab.url, YT, 'the tab is on YouTube again')
    ck.ok(any(r['host'] == 'www.youtube.com' and r['kind'] != 'connect' for r in mock.requests()), 'the browser really asked YouTube')
    mock.clear()
    tab.goto(YT2)
    ck.eq(tab.url, YT2, 'another YouTube address in the same tab stays on YouTube')
    ck.eq(c.visit(drv, YT).startswith(first), True, 'a different tab is still redirected')

    ck.section('Closing the tab forgets it')
    tab.close()
    gone = c.wait_for(opts, '''
      const api = globalThis.browser || chrome;
      if (api.declarativeNetRequest) return (await api.declarativeNetRequest.getSessionRules()).length === 0;
      const saved = (await api.storage.session.get('tabState')).tabState || { skip: [] };
      return !saved.skip.includes(%d) && saved.originals[%d] === undefined;''' % (tab_id, tab_id), 10)
    ck.ok(gone, 'no rule or memory is left for the closed tab')

    ck.section('A tab the extension did not send anywhere')
    plain = drv.tab('https://news.example/links')
    nothing = ask(opts, 'originalFor', 0, plain.url)
    ck.ok(nothing['ok'] and nothing['result']['url'] is None, 'there is nothing to go back to')
    plain.close()
    opts.close()
