'use strict';
// What the AMO linter says about the Firefox build, and what it says when the minimum Firefox version is lowered.
// Needs web-ext (which carries the linter): WEB_EXT=/path/to/web-ext. Without it these tests are skipped, not passed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const WEB_EXT = process.env.WEB_EXT;
const skip = WEB_EXT ? false : 'set WEB_EXT to the path of web-ext to run the AMO linter';

function lint(manifestChange) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-lint-'));
  try {
    execFileSync(path.join(root, 'build.sh'), ['firefox'], { env: { ...process.env, BUILD_DIR: path.join(dir, 'build'), DIST_DIR: path.join(dir, 'dist') }, stdio: 'pipe' });
    const built = path.join(dir, 'build', 'firefox');
    if (manifestChange) {
      const file = path.join(built, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      manifestChange(manifest);
      fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
    }
    const run = spawnSync(WEB_EXT, ['lint', '-s', built, '--output', 'json'], { encoding: 'utf8' });
    return JSON.parse(run.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the Firefox build passes the AMO linter with no error and no warning', { skip }, () => {
  const out = lint();
  assert.deepEqual(out.summary, { errors: 0, warnings: 0, notices: 0 }, JSON.stringify(out.warnings.concat(out.errors).map((m) => m.message)));
});

test('a lower minimum Firefox makes the linter warn about the data collection key (this is why 140 stays)', { skip }, () => {
  const out = lint((m) => { m.browser_specific_settings.gecko.strict_min_version = '128.0'; });
  assert.equal(out.summary.errors, 0);
  const warnings = out.warnings.map((w) => w.code + ' ' + (w.description || ''));
  assert.equal(warnings.length, 1, warnings.join(' | '));
  assert.match(warnings[0], /KEY_FIREFOX_UNSUPPORTED_BY_MIN_VERSION.*140.*data_collection_permissions/);
});

test('below Firefox 128 the optional host permissions are not understood either', { skip }, () => {
  const out = lint((m) => { m.browser_specific_settings.gecko.strict_min_version = '115.0'; });
  assert.ok(out.warnings.some((w) => /optional_host_permissions/.test(w.description || '')), JSON.stringify(out.warnings.map((w) => w.description)));
});

test('a lower Android minimum is flagged the same way', { skip }, () => {
  const out = lint((m) => { m.browser_specific_settings.gecko_android.strict_min_version = '128.0'; });
  assert.ok(out.warnings.some((w) => w.code === 'KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION'), JSON.stringify(out.warnings.map((w) => w.code)));
});
