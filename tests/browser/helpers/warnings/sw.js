// Asks the browser what it would show for a manifest. Test helper only; it is never part of a build.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  chrome.management.getPermissionWarningsByManifest(message.manifest).then(
    (warnings) => sendResponse({ ok: true, warnings }),
    (err) => sendResponse({ ok: false, error: String(err && err.message || err) })
  );
  return true;
});
