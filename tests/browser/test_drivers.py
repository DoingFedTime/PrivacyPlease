"""The test harness itself: when a browser does not start, the error that says why is the one that ends the output, and the
harness adds no error of its own about a half-made driver.

  python3 -m unittest tests/browser/test_drivers.py

Needs no browser: each case starts run.py with a browser that cannot be found.
"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


def start_failure(browser, extra_env):
    env = dict(os.environ, SE_OFFLINE='true', SE_AVOID_STATS='true', **extra_env)
    with tempfile.TemporaryDirectory() as scratch:
        ext = Path(scratch) / 'ext'  # an extension folder that holds only a manifest: the browser never gets as far as reading it
        ext.mkdir()
        manifest = ROOT / 'manifests' / ('firefox.json' if browser == 'firefox' else 'chrome.json')
        (ext / 'manifest.json').write_text(manifest.read_text())
        env['TMPDIR'] = scratch
        out = subprocess.run([sys.executable, str(HERE / 'run.py'), '--browser', browser, '--ext', str(ext), '--suite', 'network'],
                             capture_output=True, text=True, env=env, timeout=120)
    return out.returncode, out.stderr


class StartFailure(unittest.TestCase):
    def test_firefox_that_cannot_start_is_reported_as_that(self):
        code, full = start_failure('firefox', {'FIREFOX_BIN': '/nonexistent/firefox', 'GECKODRIVER': '/nonexistent/geckodriver'})
        self.assertNotEqual(code, 0)
        self.assertNotIn('AttributeError', full)
        self.assertRegex(full.strip().splitlines()[-1], r'(?i)geckodriver|firefox|binary|no such file|not found|unable to obtain', full)

    def test_chromium_that_cannot_start_is_reported_as_that(self):
        code, full = start_failure('chromium', {'PLAYWRIGHT_BROWSERS_PATH': '/nonexistent/browsers'})
        self.assertNotEqual(code, 0)
        self.assertNotIn('AttributeError', full)
        self.assertRegex(full, r"(?i)executable doesn't exist|playwright install")


if __name__ == '__main__':
    unittest.main()
