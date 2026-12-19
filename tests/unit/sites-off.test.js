'use strict';
// The lists of front ends changed: four sites got a new default, some instances were removed, and three sites that have no
// working public instance ship switched off with a note on their card.
const test = require('node:test');
const assert = require('node:assert/strict');
const PP = require('../../src/js/core.js');

const site = (key) => PP.SITES.find((s) => s.key === key);
const fresh = (key) => site(key).instances[0];
const OFF = ['music.youtube.com', 'translate.google.com', 'stackoverflow.com'];

test('the three sites with no public instance ship off, with a note on their card, and no other site does', () => {
  const d = PP.defaultSettings();
  for (const s of PP.SITES) assert.equal(d.siteSettings[s.key].enabled, !OFF.includes(s.key), s.key);
  const view = PP.describe(d, [], {});
  for (const s of PP.SITES) {
    assert.equal(view.sites[s.key].note, OFF.includes(s.key) ? 'No public instance worked when this version was released; add your own to use it.' : '', s.key);
  }
  assert.deepEqual(PP.SITES.filter((s) => s.noPublicInstance).map((s) => s.key), OFF);
});

test('a site that ships off still takes an instance of its own, and then redirects', () => {
  const next = PP.applyChange(PP.defaultSettings(), { sites: { 'translate.google.com': { enabled: true, customInstances: ['https://lingva.example.org'], preferredInstance: 'https://lingva.example.org' } } });
  assert.equal(PP.computeRedirect('https://translate.google.com/?sl=en&tl=de&text=hello', next), 'https://lingva.example.org/en/de/hello');
  assert.equal(PP.computeRedirect('https://translate.google.com/?sl=en&tl=de&text=hello', PP.defaultSettings()), null);
});

test('the new defaults and lists', () => {
  assert.equal(fresh('youtube.com'), 'https://invidious.tiekoetter.com');
  assert.ok(site('youtube.com').instances.includes('https://yewtu.be') && !site('youtube.com').instances.includes('https://inv.nadeko.net'), 'inv.nadeko.net shows an Invidious error page for a video and is gone');
  assert.equal(fresh('reddit.com'), 'https://redlib.zanity.net');
  for (const h of ['redlib.reallyaweso.me', 'redlib.hbubli.cc', 'redlib.utilibre.org']) assert.ok(site('reddit.com').instances.includes('https://' + h), h);
  assert.equal(fresh('google.com'), 'https://paulgo.io');
  assert.ok(!site('google.com').instances.includes('https://anonsearch.win'));
  assert.ok(site('google.com').instances.length - 5 >= 3 && site('google.com').instances.length - 5 <= 5, 'three to five were added to the five that stay');
  assert.equal(fresh('medium.com'), 'https://scribe.rawbit.ninja');
  assert.deepEqual(site('medium.com').instances, ['https://scribe.rawbit.ninja']);
  assert.ok(!site('imgur.com').instances.includes('https://rimgo.hostux.net') && !site('imgur.com').instances.includes('https://rimgo.ducks.party'));
  assert.equal(site('imgur.com').instances.length, 5);
  for (const s of PP.SITES) assert.equal(new Set(s.instances).size, s.instances.length, s.key + ' lists an address twice');
});
