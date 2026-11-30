"""One filming session: a new browser profile (Brave Origin) with the built Privacy Please package loaded and pinned to the toolbar, the stand-in web
served under every host name the extension acts on, and the real input devices (xdotool). Used by takes.py; each take starts its own session, so a
take can be filmed again alone.

The session is meant to run inside `unshare -rn` (media/film.sh): the browser then has a loopback and nothing else, so a start page, a
dictionary download or an update check cannot leave the machine, whatever the browser's own settings say."""
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import film_lib as L  # noqa: E402
from film_lib import Hand, Target, WebSite, Xvfb, sleep  # noqa: E402

SCRATCH = os.environ.get("TMPDIR") or tempfile.gettempdir()
THEME_DIR = os.path.join(HERE, "..", "frame-theme")
FIRST = "https://" + L.READING_HOST + "/reading"


def hosts_of(pkg_dir):
    """Every host name the package can send a tab to or act on, read from its manifest, plus the stand-in site's own and the original sites."""
    man = json.load(open(os.path.join(pkg_dir, "manifest.json")))
    out = set(L.ORIGINALS) | {L.READING_HOST}
    for pat in man.get("host_permissions", []) + man.get("optional_host_permissions", []):
        host = pat.split("://", 1)[1].split("/", 1)[0]
        if "*" not in host:
            out.add(host)
    return sorted(out)


class Session:
    def __init__(self, pkg_dir, out_dir, name, first=FIRST, prefs=None, extra=None):
        self.pkg_dir, self.out, self.name, self.first, self.prefs, self.extra = pkg_dir, out_dir, name, first, dict(prefs or {}), list(extra or [])
        self.facts = {}
        os.makedirs(out_dir, exist_ok=True)

    def start(self):
        self.root = tempfile.mkdtemp(prefix="site-", dir=SCRATCH)
        self.theme = os.path.join(self.root, "frame-theme")
        shutil.copytree(THEME_DIR, self.theme)
        self.load_dir = os.path.join(self.root, "loaded")      # the browser writes its own _metadata folder into the folder it loads
        shutil.copytree(self.pkg_dir, self.load_dir)
        self.site = WebSite(hosts_of(self.pkg_dir))
        self.xv = Xvfb()
        self.hand = Hand(self.xv)
        self.profile = tempfile.mkdtemp(prefix="prof-", dir=SCRATCH)
        self.home = tempfile.mkdtemp(prefix="home-", dir=SCRATCH)
        self.downloads = os.path.join(self.home, "Downloads")
        os.makedirs(self.downloads)
        self.netlog = os.path.join(self.out, f"{self.name}-netlog.json")
        self.ext_id = L.unpacked_extension_id(self.load_dir)
        prefs = {"extensions": {"pinned_extensions": [self.ext_id]}}
        prefs.update(self.prefs)
        self.proc, self.port = L.launch(self.xv, self.load_dir + "," + self.theme, self.site, self.profile, netlog=self.netlog, download_dir=self.downloads,
                                        prefs_extra=prefs, extra=["--force-dark-mode"] + self.extra, start_url=self.first)
        self.facts["extension_id"] = self.ext_id
        return self

    def stop(self):
        L.stop_browser(getattr(self, "proc", None))
        sleep(1.0)
        if getattr(self, "site", None):
            self.site.stop()
        if getattr(self, "xv", None):
            self.xv.stop()
        for d in (getattr(self, "profile", None), getattr(self, "root", None), getattr(self, "home", None)):
            if d:
                shutil.rmtree(d, ignore_errors=True)

    def __enter__(self):
        try:
            return self.start()
        except BaseException:
            self.stop()
            raise

    def __exit__(self, *a):
        self.stop()

    def shot(self, name, scale=1920):
        p = os.path.join(self.out, f"_{name}.png")
        L.grab(self.xv, p, scale)
        return p

    def pages(self):
        return [t for t in L.list_targets(self.port) if t["type"] == "page"]

    def page_target(self, part):
        return Target(self.port, lambda t: t["type"] == "page" and part in t["url"])
