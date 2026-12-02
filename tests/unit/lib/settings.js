'use strict';
// Settings with every site switched on. The defaults ship the sites that have no public instance switched off, and the tests that
// walk every site of the table (tests/cases.json, the hostile addresses) need each of them to redirect.
module.exports = {
  everySiteOn(settings) {
    for (const cfg of Object.values(settings.siteSettings)) cfg.enabled = true;
    return settings;
  }
};
