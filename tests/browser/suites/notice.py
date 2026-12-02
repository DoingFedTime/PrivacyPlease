"""After an update from 1.0.x the user is told, inside the extension, which services are gone. No tab is opened for it."""
import json
import time


def wait_for(tab, body, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if tab.eval(body):
            return True
        time.sleep(0.2)
    return False


def run_upgraded(drv, tab, state, mock, ck):
    want = state['expectRemoved']
    ck.section('Update note: removed services are explained inside the extension')
    notice = state.get('notice')
    ck.ok(notice is not None, 'the background keeps a note after the update')
    ck.eq(notice and notice['removed'], want, 'the note lists exactly the services the user had on that are gone')
    if not notice:
        return

    popup = drv.ext_tab('html/popup.html')
    ck.ok(wait_for(popup, 'return !document.getElementById("notice").hidden'), 'the popup shows a short note')
    text = popup.eval('return document.getElementById("notice-text").textContent')
    ck.ok(all(label in text for label in want), 'the popup note names them: ' + text)
    ck.ok('replaced' in text and 'switched off' in text and 'Tracking cleanup is on' in text, 'and mentions replaced instances, the sites switched off and tracking cleanup: ' + text)
    tabs = drv.tab_count()
    popup.press('#notice-details')
    time.sleep(1.0)
    ck.eq(drv.tab_count(), tabs, 'Details brings up the Options page that is already open, in no new tab')
    ck.ok(not popup.eval('return document.getElementById("notice").hidden'), 'and leaves the note where it is')
    popup.close()
    replaced = {r['label']: r for r in notice['replaced']}
    ck.ok(all(label in replaced for label in state['expectReplaced']), 'the note records the instances that were replaced: ' + ', '.join(replaced))
    ck.ok(all(r['to'].startswith('https://') and r['from'] != r['to'] for r in replaced.values()), 'each says from what to what')
    ck.eq(notice['tracking'], True, 'the note says tracking cleanup is now on')

    ck.ok(wait_for(tab, 'return !document.getElementById("update-note").hidden'), 'Options shows the note')
    full = tab.eval('return document.getElementById("update-note-list").textContent')
    ck.ok(all(label in full for label in want), 'the Options note names them: ' + full)
    ck.ok(all(label in full for label in state['expectReplaced']) and 'is now' in full, 'it says which instances were replaced and by what')
    ck.ok(all(label in full for label in notice['switchedOff']) and 'Switched off:' in full, 'it names the sites that are switched off: ' + full)
    ck.ok('Tracking parameters' in full and 'switch this off' in full, 'it says tracking cleanup is now on and where to switch it off')
    ck.ok(('Facebook' in want) == ('mobile site' in full), 'the Facebook explanation appears exactly when Facebook was affected')

    before = drv.tab_count()
    tab.press('#update-note-dismiss')
    ck.ok(wait_for(tab, 'return document.getElementById("update-note").hidden'), 'Got it hides the note')
    after = tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.notice')
    ck.eq(after, None, 'the note is gone from the background, so it stays gone')
    popup = drv.ext_tab('html/popup.html')
    wait_for(popup, 'return document.querySelectorAll("#sites-list li").length >= 13')
    ck.ok(popup.eval('return document.getElementById("notice").hidden'), 'the popup note is gone too')
    popup.close()
    ck.eq(drv.tab_count(), before, 'dismissing opened no tab')
    run_access_note(drv, tab, state, mock, ck)


def run_access_note(drv, tab, state, mock, ck):
    """The one note in the popup after an update, with the button that asks for access to read the front ends' answers."""
    api = '(globalThis.browser || chrome)'
    ck.section('Update note: one note in the popup asks to read the answers of the front ends')
    ck.eq(state.get('accessNote'), True, 'the background keeps the note after the update')
    patterns = state.get('readPatterns') or []
    ck.ok(len(patterns) > 40 and all(p.startswith('https://') and p.endswith('/*') for p in patterns), 'with the list of front end servers, each one host')
    popup = drv.ext_tab('html/popup.html')
    tabs = drv.tab_count()
    ck.ok(wait_for(popup, 'return !document.getElementById("access-note").hidden'), 'the popup shows the note')
    text = popup.eval('return document.getElementById("access-text").textContent')
    ck.ok('front end' in text and 'answers' in text and 'nothing leaves your device' in text, 'in plain words, saying what it reads: ' + text)
    ck.eq(popup.eval('return [...document.querySelectorAll("#access-note button")].map((b) => b.textContent)'), ['Allow reading the answers', 'Not now'], 'with the button and a way to say not now')
    ck.eq(popup.eval(f'return await {api}.permissions.contains({{ origins: {json.dumps(patterns)} }})'), False, 'nothing has been granted by the update')
    popup.eval(f'''const api = {api};
      window.__asked = [];
      const real = api.permissions.request.bind(api.permissions);
      api.permissions.request = (o) => {{ window.__asked.push(JSON.parse(JSON.stringify(o))); return {str(not drv.can_answer_prompt).lower()} ? Promise.resolve(false) : real(o); }};''')
    popup.press('#access-allow')
    if drv.can_answer_prompt:
        ck.ok(drv.answer_prompt(True), 'the browser showed its permission prompt')
    ck.ok(wait_for(popup, 'return !document.getElementById("access-result").hidden'), 'the note says what happened')
    ck.eq(popup.eval('return window.__asked.length === 1 && window.__asked[0].origins.length'), len(patterns), 'one request, for the front end servers and nothing wider')
    ck.eq(popup.eval('return window.__asked[0].origins.every((o) => o.startsWith("https://") && o.indexOf("*") === o.length - 1)'), True, 'each a single host')
    result = popup.eval('return document.getElementById("access-result").textContent')
    if drv.can_answer_prompt:
        ck.ok('Done' in result, 'allowed: ' + result)
        ck.eq(popup.eval(f'return await {api}.permissions.contains({{ origins: {json.dumps(patterns)} }})'), True, 'the browser now holds access to every front end server')
    else:
        ck.ok('Not allowed' in result, 'declined, because headless Chromium cannot show the prompt: ' + result)
    after = popup.eval(f'return (await {api}.runtime.sendMessage({{ action: "getSettings" }})).result.accessNote')
    ck.eq(after, False, 'the note is spent as soon as the button was pressed, whatever the answer')
    ck.eq(drv.tab_count(), tabs, 'and no tab was opened')
    popup.close()
    again = drv.ext_tab('html/popup.html')
    wait_for(again, 'return document.querySelectorAll("#sites-list li").length >= 13')
    ck.ok(again.eval('return document.getElementById("access-note").hidden'), 'the next time the popup opens it is gone')
    again.close()
