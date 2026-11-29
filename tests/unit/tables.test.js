'use strict';
// Every table in core.js that is keyed by site names a site the extension acts on. Quora was dropped from the site list in 1.1.0
// (no working front end; migrate.js reports it as removed), and two tables kept an entry for it that nothing could reach:
// the way back from an instance and the LibRedirect map. The tables are not exported, so their keys are read from the source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../../src/js/core.js');

const source = fs.readFileSync(process.env.CORE_JS || path.join(__dirname, '..', '..', 'src', 'js', 'core.js'), 'utf8');

/** The quoted site keys at the start of an entry (or after a comma on the same line) in `const NAME = { ... };`. */
function keysOf(name) {
  const start = source.indexOf('const ' + name + ' = {');
  assert.ok(start >= 0, name + ' is in core.js');
  const end = source.indexOf('\n  };', start);
  return Array.from(source.slice(start, end).matchAll(/(?:^|,)\s*'([a-z0-9.-]+\.[a-z]+)':/gm), (m) => m[1]);
}

const offered = PP.SITES.map((s) => s.key);

test('the way back from an instance has an entry for no site that is not offered', () => {
  const keys = keysOf('ORIGINAL');
  assert.ok(keys.length >= 10, 'the keys were read: ' + keys.join(', '));
  assert.deepEqual(keys.filter((k) => !offered.includes(k)), []);
});

test('the LibRedirect map has an entry for no site that is not offered', () => {
  const keys = keysOf('LIBREDIRECT');
  assert.ok(keys.length >= 10, 'the keys were read: ' + keys.join(', '));
  assert.deepEqual(keys.filter((k) => !offered.includes(k)), []);
});

test('Quora is not offered, and is still reported as removed to people who had it', () => {
  assert.ok(!offered.includes('quora.com'));
  assert.ok(!/quora/i.test(source), 'core.js does not mention it');
  const M = require('../../src/js/migrate.js');
  assert.ok(M.updateNotice({ found: false }, '1.0.0', 'firefox').removed.includes('Quora'));
});
