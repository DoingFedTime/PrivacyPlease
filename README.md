**Privacy Please** is a browser extension that automatically redirects users from major websites to privacy-respecting frontend alternatives. Instead of feeding surveillance capitalism, you get clean access to content without tracking, ads, or engagement profiling.

## Enabling/disabling specific sites and changing instances (Youtube video👇🏻)

[![Watch How to Enable/Disable Sites](https://img.youtube.com/vi/fk00ZuawomI/hqdefault.jpg)](https://youtu.be/fk00ZuawomI)

---
## Comparison Before and After

![Before and after using Privacy Please](docs/demo.gif)

## 🔒 What It Does

When you navigate to sites like YouTube, Reddit, Twitter/X, or Google, the extension intercepts the request and redirects you to an open-source frontend. Same content, zero tracking.

Examples:
- YouTube → Invidious
- Twitter/X → Nitter
- Reddit → RedLib
- Google Search → SearXNG
- TikTok → ProxiTok

The extension supports multiple frontends for each service. You can pick your preferred instance or disable redirection for specific platforms entirely.

---

## ✅ Features

- Seamless redirection from centralized platforms to FOSS frontends
- User-configurable instance selection per service
- Enable/disable individual redirect rules from the UI
- Lightweight and fast — no telemetry, no bloat
- Open-source under GPL-3.0

---

## 🔧 Supported Frontends

| Original Site  | Privacy Frontend | Example Instance |
|----------------|------------------|------------------|
| YouTube        | Invidious        | `https://yewtu.be` |
| Twitter/X      | Nitter           | `https://nitter.net` |
| Reddit         | RedLib           | `https://safereddit.com` |
| TikTok         | ProxiTok         | `https://tok.artemislena.eu` |
| Instagram      | Proxigram        | `https://proxigram.lunar.icu` |
| Google Search  | SearXNG          | `https://search.disroot.org` |
| Medium         | Scribe           | `https://scribe.rip` |
| Facebook (Firefox only) | Mobile site, still Facebook | `https://m.facebook.com` |
| StackOverflow  | AnonymousOverflow| `https://code.whatever.social` |
| Tumblr         | Priviblur        | `https://pb.bloat.cat` |
| Twitch         | SafeTwitch       | `https://safetwitch.drgns.space` |
| IMDb           | LibreMDB         | `https://libremdb.iket.me` |
| Quora          | Quetre           | `https://quetre.iket.me` |
| Google Translate| Lingva Translate| `https://lingva.ml` |
| YouTube Music  | Beatbump         | `https://beatbump.io` |
| Imgur          | Rimgo            | `https://rimgo.bus-hit.me` |

---

## 🚀 Installation

### 🦊 Firefox

Install it from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/privacy-please/).

To run it from source, clone this repository, run `./build.sh`, open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on…" and select `build/firefox/manifest.json`.

---

### 🧩 Chrome / Chromium

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/privacy-please/pelceacokglomngpmedefbnlmmmpnlea).

To run it from source, clone this repository, run `./build.sh`, open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and select the `build/chrome` folder.

---

## 🛡️ Why This Matters

Most modern websites aren't just content platforms — they’re surveillance machines. Even without logging in, you’re being profiled. This extension bypasses the platform’s frontend entirely, reducing your exposure to:

- Tracking cookies
- Behavioral analytics
- Fingerprinting
- Ad targeting
- UI dark patterns

Instead of patching the surveillance model, this extension replaces it at the source.

---

## 🔊 Announcement Video

[![Watch the Announcement Video](https://img.youtube.com/vi/V5ad6y5sixU/hqdefault.jpg)](https://youtu.be/V5ad6y5sixU)



---

## 🧪 Development

The code for both browsers is in `src/`. Only the manifests differ, and they are in `manifests/`. `core.js` holds the site table and every redirect decision; Chrome turns it into declarativeNetRequest rules, Firefox answers each request from it. `./build.sh` writes the two unpacked extensions to `build/` and reproducible zips to `dist/`.

---

## Licence

Privacy Please is released under the GNU General Public License v3.0. See [LICENSE](LICENSE). The instance lists draw on the [LibRedirect](https://github.com/libredirect/instances) project's lists. Thanks to 924312 for contributions.
