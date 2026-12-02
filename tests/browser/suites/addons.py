"""Add-ons that run on YouTube pages (SponsorBlock, Return YouTube Dislike) keep working on every page this extension leaves alone.

Needs the stand-in add-on in helpers/youtube-addon, which run.py loads for this suite: a content script on youtube.com
that marks the page. The real add-ons are not used here (they are not part of this repository and are not downloaded).
"""
import time
from urllib.parse import quote

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123'
WRAPPER = 'https://www.youtube.com/redirect?q=' + quote('https://example.org/', safe='') + '&event=video_description'


def marker(tab):
    return tab.eval('return document.documentElement.getAttribute("data-standin")')


def visit(drv, url):
    tab = drv.tab()
    tab.goto(url)
    time.sleep(0.5)
    tab.pause(0.5)
    c.settle_hop(drv, tab)
    tab.pause(0.5)
    return tab, tab.url


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    first = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances[0]')

    ck.section("YouTube's own link wrapper is left alone, so the add-on runs on it")
    tab, url = visit(drv, WRAPPER)
    ck.eq(url, WRAPPER, 'the /redirect page is not sent to a front end')
    ck.eq(marker(tab), 'ran:www.youtube.com', 'the add-on ran on it')
    tab.close()

    ck.section('A video is sent to the front end, where a YouTube add-on cannot run')
    tab, url = visit(drv, YT)
    ck.ok(url.startswith(first + '/watch?v=abc123'), 'the video opens on the front end: ' + url)
    ck.eq(marker(tab), None, 'the add-on did not run there (it only runs on youtube.com)')
    tab.close()

    ck.section('With YouTube switched off the add-on runs on videos')
    c.set_checked(opts, c.site_toggle('youtube.com'), False)
    c.save(opts)
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', False, None, None):
        time.sleep(0.2)
    tab, url = visit(drv, YT)
    ck.eq(url, YT, 'the video stays on YouTube')
    ck.eq(marker(tab), 'ran:www.youtube.com', 'the add-on ran on it')
    tab.close()

    c.set_checked(opts, c.site_toggle('youtube.com'), True)
    c.save(opts)
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', True, None, None):
        time.sleep(0.2)
    opts.close()
