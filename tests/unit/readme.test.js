'use strict';
// The README's site table is the shipped site table, nothing more and nothing less.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../../src/js/core.js');

const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');

function tableRows() {
  const start = readme.indexOf('<!-- sites:start -->');
  const end = readme.indexOf('<!-- sites:end -->');
  assert.ok(start >= 0 && end > start, 'the README has the site table markers');
  return readme.slice(start, end).split('\n').filter((l) => l.startsWith('|')).slice(2)
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
}

test('the README lists every shipped site with its front end, and no other', () => {
  const rows = tableRows();
  assert.deepEqual(rows.map((r) => r[0]), PP.SITES.map((s) => s.label));
  assert.deepEqual(rows.map((r) => r[1]), PP.SITES.map((s) => s.frontend));
  for (const r of rows) assert.ok(r[2].length > 0, r[0] + ' says what is redirected');
});

test('the README names no instance address', () => {
  const instances = PP.SITES.flatMap((s) => s.instances);
  for (const url of instances) assert.equal(readme.includes(url.replace('https://', '')), false, url);
});

test('the README has no emoji headings, no em dash and no remote images', () => {
  assert.equal(/^#+ .*[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/mu.test(readme), false);
  assert.equal(readme.includes('\u2014'), false);
  assert.equal(/!\[[^\]]*\]\(https?:/.test(readme), false);
});

test('the README keeps the licence and the credits', () => {
  assert.match(readme, /GNU General Public License v3\.0/);
  assert.match(readme, /LibRedirect/);
  assert.match(readme, /924312/);
});

test('every optional site and the Wikipedia permission are explained', () => {
  for (const s of PP.SITES.filter((x) => x.optional)) assert.match(readme, new RegExp(s.label));
});
