"""The extension pages never contact anyone on their own; requests happen only from a button."""
import time

QUIET_S = 6  # long enough for the old page's checks (they start within a second of loading)


def wait_for(tab, body, seconds=15):
    end = time.time() + seconds
    while time.time() < end:
        if tab.eval(body):
            return True
        time.sleep(0.2)
    return False


def run(drv, mock, ck):
    ck.section('Opening the extension pages contacts nobody')
    mock.clear()
    time.sleep(QUIET_S)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'control: an idle browser with the extension installed makes no request')

    mock.clear()
    options = drv.ext_tab('html/options.html')
    ck.ok(wait_for(options, 'return document.querySelectorAll(".site-card").length >= 14'), 'Options lists every site')
    time.sleep(QUIET_S)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'Options open: no host contacted')

    mock.clear()
    popup = drv.ext_tab('html/popup.html')
    ck.ok(wait_for(popup, 'return document.querySelectorAll("#sites-list li").length >= 14'), 'popup lists every site')
    time.sleep(QUIET_S)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'popup open: no host contacted')
    popup.close()

    ck.section('Toggling and saving settings contacts nobody either')
    mock.clear()
    options.click('.site-card .site-toggle')
    options.click('#save-btn')
    time.sleep(2)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'Save: no host contacted')

    ck.section('The Check instances button is the only thing that makes requests')
    instances = options.eval('return PP.SITES.flatMap((s) => s.instances)')
    wanted = sorted({u.split('//')[1] for u in instances})
    mock.clear()
    options.click('#check-btn')
    done = wait_for(options, 'return /answered|not answering|reachable/i.test(document.getElementById("message").textContent)', 40)
    ck.ok(done, 'the check reports a result')
    got = mock.hosts(drv.vendor_domains)
    ck.ok(len(got) > 0, 'the button contacts the instances')
    ck.ok(set(got) <= set(wanted), f'only listed instances are contacted (extra: {sorted(set(got) - set(wanted))})')
    ck.ok(all(r['method'] in ('GET', 'HEAD') and r['path'] == '/' for r in mock.requests(ignore=drv.vendor_domains) if r['kind'] == 'https'),
          'each check is a plain request for the instance home page')
    options.close()
