#!/usr/bin/env node
'use strict';
/*
 * The release gate: refuses a release when the instance that a new install uses for a site does not show its page in a browser.
 *
 *   node tools/release-gate.js [tools/results/browser-<date>.json] [--max-age-days 14]
 *
 * It reads a browser reading of the instances (the format of tools/results/browser-*.json: for each site and instance, what a person
 * meets when the sample page is opened in a browser) and checks the first instance of every site that ships switched on, which is what
 * defaultSettings() gives a new install. A default passes when its reading is "loads" or "passes after a bot check". "needs a person",
 * "broken", no reading at all, and a reading older than the age limit all fail. Sites that ship switched off because no public instance
 * worked (noPublicInstance) are not asked for one. The plain check (tools/check-instances.js) reads Anubis and Cloudflare pages as errors
 * and is not used here.
 * build.sh --release runs this before it builds anything.
 */
const fs = require('node:fs');
const path = require('node:path');
const PP = require('../src/js/core.js');

const PASS = ['loads', 'passes after a bot check'];
const DAY = 24 * 3600 * 1000;

/** Newest tools/results/browser-<date>.json, or null. */
function newestReading(dir) {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^browser-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort() : [];
  return names.length ? path.join(dir, names[names.length - 1]) : null;
}

/**
 * Judges a reading ({ generated, results: [{ site, instance, reading }] }) against the settings a new install gets.
 * Returns { checked, problems } with one line per default that fails.
 */
function judge(reading, settings, now, maxAgeDays) {
  const problems = [];
  const results = reading && Array.isArray(reading.results) ? reading.results : [];
  const made = reading && typeof reading.generated === 'string' ? Date.parse(reading.generated) : NaN;
  if (!isFinite(made)) problems.push('the reading has no date');
  else if (now - made > maxAgeDays * DAY) problems.push('the reading is from ' + reading.generated + ', more than ' + maxAgeDays + ' days old');
  let checked = 0;
  for (const site of PP.SITES) {
    const cfg = settings.siteSettings[site.key];
    if (!cfg.enabled) continue;
    checked++;
    // Twitter and X share one list of instances, and the reading names each instance once, under the first site that has it.
    const asked = results.filter((r) => r && r.instance === cfg.preferredInstance);
    const entry = asked.find((r) => r.site === site.key) || asked[0];
    if (!entry) problems.push(site.label + ': the default ' + cfg.preferredInstance + ' has no reading');
    else if (!PASS.includes(entry.reading)) problems.push(site.label + ': the default ' + cfg.preferredInstance + ' reads "' + entry.reading + '"');
  }
  return { checked, problems };
}

function main() {
  const args = process.argv.slice(2);
  const age = args.indexOf('--max-age-days');
  const maxAge = age >= 0 ? Number(args.splice(age, 2)[1]) : 14;
  const file = args[0] || newestReading(path.join(__dirname, 'results'));
  if (!file || !fs.existsSync(file)) { console.error('release gate: no browser reading found (tools/results/browser-<date>.json)'); process.exit(1); }
  let reading;
  try { reading = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('release gate: ' + file + ' is not readable: ' + e.message); process.exit(1); }
  const { checked, problems } = judge(reading, PP.defaultSettings(), Date.now(), maxAge);
  if (problems.length) {
    console.error('release gate: refused. ' + problems.length + ' problem' + (problems.length === 1 ? '' : 's') + ' in ' + path.basename(file) + ':');
    for (const p of problems) console.error('  ' + p);
    process.exit(1);
  }
  console.log('release gate: passed. The default instance of each of the ' + checked + ' sites that ship switched on is read as showing its page (' + path.basename(file) + ').');
}

if (require.main === module) main();
module.exports = { judge, newestReading, PASS };
