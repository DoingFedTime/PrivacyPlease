'use strict';
// build.sh must give the same zips for the same tree, and the zips must hold exactly the sources and the browser's manifest.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const manifest = (name) => JSON.parse(fs.readFileSync(path.join(root, 'manifests', name + '.json'), 'utf8'));

function build() {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-build-'));
  execFileSync(path.join(root, 'build.sh'), [], { env: { ...process.env, BUILD_DIR: path.join(dir, 'build'), DIST_DIR: path.join(dir, 'dist') }, stdio: 'pipe' });
  return dir;
}
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const listing = (zip) => execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');

test('two builds of the same tree give byte-identical zips', () => {
  const a = build();
  const b = build();
  try {
    for (const name of ['chrome', 'firefox']) {
      const file = 'privacy-please-' + manifest(name).version + '-' + name + '.zip';
      assert.equal(sha(path.join(a, 'dist', file)), sha(path.join(b, 'dist', file)), file);
    }
  } finally {
    fs.rmSync(a, { recursive: true, force: true });
    fs.rmSync(b, { recursive: true, force: true });
  }
});

test('a zip holds the sources, the licence and the browser manifest, in sorted order, with fixed timestamps', () => {
  const dir = build();
  try {
    const sources = [];
    const walk = (d, prefix) => { for (const e of fs.readdirSync(path.join(root, 'src', d))) { const p = path.join(d, e); if (fs.statSync(path.join(root, 'src', p)).isDirectory()) walk(p); else sources.push(p); } };
    walk('');
    for (const name of ['chrome', 'firefox']) {
      const zip = path.join(dir, 'dist', 'privacy-please-' + manifest(name).version + '-' + name + '.zip');
      const names = listing(zip);
      assert.deepEqual(names, names.slice().sort(), name + ' entries are sorted');
      assert.deepEqual(names, sources.concat(['manifest.json', 'LICENSE']).sort(), name + ' holds exactly the sources, the manifest and the licence');
      const stamps = new Set(execFileSync('unzip', ['-Z', zip], { encoding: 'utf8' }).split('\n').filter((l) => /^-r/.test(l)).map((l) => l.split(/\s+/).slice(6, 8).join(' ')));
      assert.equal(stamps.size, 1, name + ' has one timestamp for every file: ' + [...stamps]);
      const inside = JSON.parse(execFileSync('unzip', ['-p', zip, 'manifest.json'], { encoding: 'utf8' }));
      assert.deepEqual(inside, manifest(name));
    }
    assert.ok(fs.readFileSync(path.join(dir, 'dist', 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean).length === 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the two browsers differ only in their manifest', () => {
  const dir = build();
  try {
    const c = path.join(dir, 'build', 'chrome');
    const f = path.join(dir, 'build', 'firefox');
    const files = (d) => execFileSync('find', [d, '-type', 'f'], { encoding: 'utf8' }).trim().split('\n').map((p) => path.relative(d, p)).sort();
    assert.deepEqual(files(c), files(f));
    for (const p of files(c).filter((x) => x !== 'manifest.json')) assert.equal(sha(path.join(c, p)), sha(path.join(f, p)), p);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
