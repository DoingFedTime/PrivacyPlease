'use strict';
// build.sh must give the same zips for the same tree, and the zips must hold exactly the sources and the browser's manifest.
// A zip must also follow an edit that leaves a file's size unchanged: nothing may be taken over from an earlier build.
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

/** A copy of what build.sh reads (the script, the licence, the sources and the manifests), so a test can edit them. */
function copyOfTree() {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-tree-'));
  for (const name of ['build.sh', 'LICENSE', 'src', 'manifests']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true, preserveTimestamps: true });
  return dir;
}
const runBuild = (tree, out) => execFileSync(path.join(tree, 'build.sh'), [], { env: { ...process.env, BUILD_DIR: path.join(out, 'build'), DIST_DIR: path.join(out, 'dist') }, stdio: 'pipe' });
const zipPath = (out, name, version) => path.join(out, 'dist', 'privacy-please-' + version + '-' + name + '.zip');
const inZip = (zip, file) => execFileSync('unzip', ['-p', zip, file], { encoding: 'utf8' });

/** Rewrites the first occurrence of `from` in `file` with `to`, which must have the same length, and puts the file's times back. */
function sameSizeEdit(file, from, to) {
  assert.equal(from.length, to.length, 'the edit must keep the size');
  const before = fs.statSync(file);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(from), file + ' contains ' + from);
  fs.writeFileSync(file, text.replace(from, to));
  fs.utimesSync(file, before.atime, before.mtime);
  const after = fs.statSync(file);
  assert.equal(after.size, before.size);
  assert.equal(Math.floor(after.mtimeMs / 1000), Math.floor(before.mtimeMs / 1000));
}

test('an edit that keeps a file\'s size and time reaches the zip and the build folder, and the build stays reproducible', () => {
  const tree = copyOfTree();
  const out = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-out-'));
  const fresh = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-out-'));
  try {
    runBuild(tree, out);
    const version = manifest('chrome').version;
    // the manifest of one browser and a source file that both browsers share, each edited without a change of size or time
    sameSizeEdit(path.join(tree, 'manifests', 'chrome.json'), 'Collects nothing.', 'Collects nothinG.');
    sameSizeEdit(path.join(tree, 'src', 'js', 'migrate.js'), "'Facebook'", "'Facebooq'");
    runBuild(tree, out);
    const chrome = zipPath(out, 'chrome', version);
    const firefox = zipPath(out, 'firefox', version);
    assert.ok(inZip(chrome, 'manifest.json').includes('Collects nothinG.'), 'the Chrome zip holds the edited manifest');
    assert.ok(inZip(firefox, 'manifest.json').includes('Collects nothing.'), 'the Firefox zip still holds its own, unedited manifest');
    assert.ok(!inZip(firefox, 'manifest.json').includes('nothinG'));
    for (const zip of [chrome, firefox]) assert.ok(inZip(zip, 'js/migrate.js').includes("'Facebooq'"), 'both zips hold the edited source file');
    assert.ok(fs.readFileSync(path.join(out, 'build', 'chrome', 'manifest.json'), 'utf8').includes('Collects nothinG.'), 'the build folder holds the edited manifest');
    // the sums file describes the zips that are there
    const sums = fs.readFileSync(path.join(out, 'dist', 'SHA256SUMS'), 'utf8');
    for (const zip of [chrome, firefox]) assert.ok(sums.includes(sha(zip) + '  ' + path.basename(zip)), path.basename(zip) + ' is in SHA256SUMS with its current sum');
    // a build into empty folders gives the same bytes as the rebuild over the old one
    runBuild(tree, fresh);
    for (const zip of [chrome, firefox]) assert.equal(sha(zip), sha(path.join(fresh, 'dist', path.basename(zip))), path.basename(zip) + ' is the same as a build into empty folders');
  } finally {
    for (const d of [tree, out, fresh]) fs.rmSync(d, { recursive: true, force: true });
  }
});

/** Lines of a zip that name a folder of the machine that built it (/mnt/ or /home/), as "member: line". */
function privateHits(zip) {
  const hits = [];
  for (const name of listing(zip)) {
    const text = execFileSync('unzip', ['-p', zip, name], { encoding: 'latin1', maxBuffer: 1 << 28 });
    text.split('\n').forEach((line, i) => { if (/\/(?:mnt|home)\//.test(line)) hits.push(name + ':' + (i + 1) + ': ' + line.slice(0, 120)); });
  }
  return hits;
}

test('no zip names a folder of the machine that built it', () => {
  const dir = build();
  try {
    for (const name of ['chrome', 'firefox']) {
      const zip = path.join(dir, 'dist', 'privacy-please-' + manifest(name).version + '-' + name + '.zip');
      assert.deepEqual(privateHits(zip), [], name + ' zip');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the private-path check notices a source file that names such a folder', () => {
  const tree = copyOfTree();
  const out = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-out-'));
  try {
    fs.appendFileSync(path.join(tree, 'src', 'js', 'migrate.js'), '\n// built in /home/someone/privacyplease\n');
    runBuild(tree, out);
    const hits = privateHits(zipPath(out, 'chrome', manifest('chrome').version));
    assert.equal(hits.length, 1);
    assert.match(hits[0], /^js\/migrate\.js:\d+: \/\/ built in \/home\/someone\//);
  } finally {
    for (const d of [tree, out]) fs.rmSync(d, { recursive: true, force: true });
  }
});
