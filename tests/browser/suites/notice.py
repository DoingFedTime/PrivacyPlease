"""After an update from 1.0.x the user is told, inside the extension, which services are gone. No tab is opened for it."""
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
    popup.close()

    ck.ok(wait_for(tab, 'return !document.getElementById("update-note").hidden'), 'Options shows the note')
    full = tab.eval('return document.getElementById("update-note-text").textContent')
    ck.ok(all(label in full for label in want), 'the Options note names them: ' + full)
    ck.ok(('Facebook' in want) == ('mobile site' in full), 'the Facebook explanation appears exactly when Facebook was affected')

    before = drv.tab_count()
    tab.click('#update-note-dismiss')
    ck.ok(wait_for(tab, 'return document.getElementById("update-note").hidden'), 'Got it hides the note')
    after = tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.notice')
    ck.eq(after, None, 'the note is gone from the background, so it stays gone')
    popup = drv.ext_tab('html/popup.html')
    wait_for(popup, 'return document.querySelectorAll("#sites-list li").length >= 14')
    ck.ok(popup.eval('return document.getElementById("notice").hidden'), 'the popup note is gone too')
    popup.close()
    ck.eq(drv.tab_count(), before, 'dismissing opened no tab')
