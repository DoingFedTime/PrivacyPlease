"""The extension pages never contact anyone on their own; requests happen only from a check button (suite health)."""
import time

from .common import wait_for

QUIET_S = 6  # long enough for the old page's checks (they start within a second of loading)


def run(drv, mock, ck):
    ck.section('Opening the extension pages contacts nobody')
    mock.clear()
    time.sleep(QUIET_S)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'control: an idle browser with the extension installed makes no request')

    mock.clear()
    options = drv.ext_tab('html/options.html')
    ck.ok(wait_for(options, 'return document.querySelectorAll(".site-card").length >= 13'), 'Options lists every site')
    time.sleep(QUIET_S)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'Options open: no host contacted')

    mock.clear()
    popup = drv.ext_tab('html/popup.html')
    ck.ok(wait_for(popup, 'return document.querySelectorAll("#sites-list li").length >= 13'), 'popup lists every site')
    time.sleep(QUIET_S)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'popup open: no host contacted')
    popup.close()

    ck.section('Toggling and saving settings contacts nobody either')
    mock.clear()
    options.click('.site-card .site-toggle')
    options.click('#save-btn')
    time.sleep(2)
    ck.eq(mock.hosts(drv.vendor_domains), [], 'Save: no host contacted')
    options.click('.site-card .site-toggle')  # put the setting back for the suites that follow
    options.click('#save-btn')
    time.sleep(1)

    options.close()
