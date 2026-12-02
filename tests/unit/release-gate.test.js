'use strict';
// A release is refused when the instance a new install uses for a site does not show its page in a browser, so a dead default cannot ship again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const PP = require('../../src/js/core.js');
const { judge, newestReading, PASS } = require('../../tools/release-gate.js');

const root = path.join(__dirname, '..', '..');
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const defaults = () => PP.defaultSettings();
const readingOf = (reading, generated = '2026-12-02') => ({ generated, results: PP.SITES.map((s) => ({ site: s.key, instance: s.instances[0], reading })) });

test('every default that loads, or passes a bot check by itself, passes', () => {
  assert.deepEqual(PASS, ['loads', 'passes after a bot check']);
  for (const r of PASS) assert.deepEqual(judge(readingOf(r), defaults(), NOW, 14).problems, [], r);
});

test('a default that needs a person, is broken, or was not read is named, with its site', () => {
  const s = defaults();
  const reading = readingOf('loads');
  reading.results.find((r) => r.site === 'youtube.com').reading = 'needs a person';
  reading.results.find((r) => r.site === 'reddit.com').reading = 'broken';
  reading.results = reading.results.filter((r) => r.site !== 'imgur.com');
  const { problems } = judge(reading, s, NOW, 14);
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => p.startsWith('YouTube:') && p.includes('needs a person')));
  assert.ok(problems.some((p) => p.startsWith('Reddit:') && p.includes('broken')));
  assert.ok(problems.some((p) => p.startsWith('Imgur:') && p.includes('no reading')));
});

test('a reading of an instance that is not the default does not count for the default', () => {
  const reading = readingOf('loads');
  const yt = reading.results.find((r) => r.site === 'youtube.com');
  yt.instance = PP.SITES.find((x) => x.key === 'youtube.com').instances[1];
  assert.equal(judge(reading, defaults(), NOW, 14).problems.length, 1);
});

test('sites that ship switched off are not asked for a working default; switching one on in the table asks', () => {
  const s = defaults();
  const off = PP.SITES.filter((x) => !s.siteSettings[x.key].enabled);
  assert.ok(off.every((x) => x.noPublicInstance), 'only the sites with no public instance ship off');
  const reading = readingOf('loads');
  for (const x of off) reading.results.find((r) => r.site === x.key).reading = 'broken';
  assert.deepEqual(judge(reading, s, NOW, 14).problems, []);
  assert.equal(judge(reading, s, NOW, 14).checked, PP.SITES.length - off.length);
  for (const x of off) s.siteSettings[x.key].enabled = true;
  assert.equal(judge(reading, s, NOW, 14).problems.length, off.length);
});

test('Twitter and X share instances, so one reading of the shared instance covers both', () => {
  const reading = readingOf('loads');
  reading.results = reading.results.filter((r) => r.site !== 'x.com');
  assert.deepEqual(judge(reading, defaults(), NOW, 14).problems, []);
});

test('a reading that is old, undated or not a reading at all is refused', () => {
  assert.match(judge(readingOf('loads', '2026-10-01'), defaults(), NOW, 14).problems[0], /more than 14 days old/);
  assert.match(judge({ results: readingOf('loads').results }, defaults(), NOW, 14).problems[0], /no date/);
  assert.ok(judge(null, defaults(), NOW, 14).problems.length > 1);
  assert.ok(judge({ generated: '2026-12-02', results: 'x' }, defaults(), NOW, 14).problems.length > 1);
  assert.match(judge(readingOf('loads', '2026-10-01'), defaults(), NOW, 90).problems.join(), /^$/, 'the limit can be raised');
});

test('the readings that ship are the ones that are asked for, newest first', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-gate-'));
  try {
    assert.equal(newestReading(dir), null);
    for (const n of ['browser-2026-11-24.json', 'browser-2026-12-02.json', 'instances-2026-12-30.json', 'browser-notes.json']) fs.writeFileSync(path.join(dir, n), '{}');
    assert.equal(path.basename(newestReading(dir)), 'browser-2026-12-02.json');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** A copy of what build.sh and the gate read, with `results` as its tools/results folder. */
function tree(results) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pp-release-'));
  for (const name of ['build.sh', 'LICENSE', 'src', 'manifests']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true, preserveTimestamps: true });
  fs.mkdirSync(path.join(dir, 'tools', 'results'), { recursive: true });
  fs.copyFileSync(path.join(root, 'tools', 'release-gate.js'), path.join(dir, 'tools', 'release-gate.js'));
  fs.writeFileSync(path.join(dir, 'tools', 'results', 'browser-' + new Date().toISOString().slice(0, 10) + '.json'), JSON.stringify(results));
  return dir;
}
const build = (dir, args) => spawnSync(path.join(dir, 'build.sh'), args, { env: { ...process.env, BUILD_DIR: path.join(dir, 'b'), DIST_DIR: path.join(dir, 'd') }, encoding: 'utf8' });
const today = () => new Date().toISOString().slice(0, 10);

test('build.sh --release builds nothing when a default fails, and says which', () => {
  const bad = readingOf('needs a person', today());
  const dir = tree(bad);
  try {
    const r = build(dir, ['--release']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /release gate: refused/);
    assert.match(r.stderr, /YouTube: the default .* reads "needs a person"/);
    assert.equal(fs.existsSync(path.join(dir, 'd')), false, 'no dist folder, so no package');
    assert.equal(fs.existsSync(path.join(dir, 'b')), false, 'no build folder either');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('build.sh --release builds when every default passes, and the folder says the zips passed; a build without it says they were not checked', () => {
  const dir = tree(readingOf('loads', today()));
  try {
    const r = build(dir, ['--release']);
    assert.equal(r.status, 0, r.stderr);
    const zips = fs.readdirSync(path.join(dir, 'd')).filter((n) => n.endsWith('.zip'));
    assert.equal(zips.length, 2);
    assert.match(fs.readFileSync(path.join(dir, 'd', 'release-gate.txt'), 'utf8'), /^release gate: passed\./);
    const dev = build(dir, []);
    assert.equal(dev.status, 0, dev.stderr);
    assert.match(fs.readFileSync(path.join(dir, 'd', 'release-gate.txt'), 'utf8'), /^release gate: not checked, a development build/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('build.sh --release with a target builds that target only, and with no reading at all refuses', () => {
  const dir = tree(readingOf('loads', today()));
  try {
    const one = build(dir, ['--release', 'chrome']);
    assert.equal(one.status, 0, one.stderr);
    assert.equal(fs.readdirSync(path.join(dir, 'd')).filter((n) => n.endsWith('.zip')).length, 1);
    fs.rmSync(path.join(dir, 'tools', 'results'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tools', 'results'));
    assert.match(build(dir, ['--release']).stderr, /no browser reading found/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the reading in this repository passes for the defaults in this repository', () => {
  const out = execFileSync('node', [path.join(root, 'tools', 'release-gate.js'), '--max-age-days', '3650'], { encoding: 'utf8' });
  assert.match(out, /^release gate: passed\./);
});
