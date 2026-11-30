# QA Forge: Chrome extension

Side-panel extension that records, documents and runs website tests as Playwright suites in **your own GitHub repos** (one repo per project, created from [QA_Forge_Std_Template](https://github.com/yogeshcodeshare/QA_Forge_Std_Template)).

**Status: M3 (recorder).** Connect GitHub (or use local-only mode), projects, library, and **recording**: clicks, typing, dropdowns, checkboxes, Enter, checks (Alt+C), manual steps, voice/typed notes, a screenshot per step, Scribe-style document with PDF export, and test-case JSON in the template standard. Code generation + Save to GitHub (M4) and running (M5/M6) come next.

## Install (unpacked)
```bash
npm ci
npm run build          # → dist/
```
Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → choose `dist/`. Pin QA Forge and click it: the side panel opens on the right.

## Sign in
- **Access token:** create a fine-grained token on GitHub (repo access: your test repos; permissions: Contents RW, Actions RW, Metadata R, plus Administration W for "New project"). Paste it in the panel.
- **Device code:** create a GitHub OAuth App with **Enable Device Flow** ticked, and paste its Client ID. No secret is needed.

## Develop
| Command | What |
|---|---|
| `npm run dev` | Rebuild `dist/` on change (reload the extension in Chrome) |
| `npm test` | Unit tests (Vitest): core logic against real LEGO repo files and a fake GitHub |
| `npm run test:e2e` | Build, then load the real extension in Chromium: panel flows (GitHub faked) and a full recording on a demo site |
| `npm run verify` | typecheck + unit + build |

If the bundled Chromium can't start on your machine, point E2E at another build: `CHROMIUM_PATH=/path/to/chrome npm run test:e2e`.

## Layout
```
src/core/       pure TS: GitHub client, device flow, project load/create, library grouping (unit-tested)
src/shared/     chrome.storage + site-permission helpers
src/content/    recorder injected into the recorded tab (single IIFE file: vite.content.config.ts)
src/sidepanel/  React UI (Connect, Projects, Home, Library, Record, Review, Settings)
src/sw/         service worker: opens the panel, owns the recording session + screenshots
src/mic/        one-time microphone permission page
public/         manifest.json, icons
tests/unit/     Vitest + in-memory fake GitHub
tests/e2e/      Playwright: loads dist/ as an extension
```

## Recording
1. Home → **● Record**, pick page and feature, choose the website tab, **Start recording**.
2. Chrome asks once for **access to all sites**: it only allows screenshots with that (per-site access is not enough). Decline and recording still works, without screenshots.
3. Use the site. Steps appear live with thumbnails. **Alt+C** (or *Add check*) → click an element → choose *is visible / has text / contains / has value / URL contains*.
4. Add notes (mic or typing) and manual steps (e.g. *Enter the OTP*).
5. **Stop & review**: *Document* tab (numbered steps + screenshots, **Export PDF**) and *Test case* tab (fields + JSON, **Download JSON**).

Privacy: password values are never stored; password fields and `[data-qa-mask]` elements are greyed out in screenshots; a screenshot is skipped if the recorded tab is not the one in front. Voice uses Chrome speech recognition (audio goes to Google to transcribe); only the text is kept. Drafts and screenshots stay in this browser (IndexedDB).

## Permissions
Always: `sidePanel`, `storage`, `unlimitedStorage`, `scripting` (inject the recorder), `webNavigation` (keep recording across page loads); host access to `api.github.com` / `github.com`.
Asked when needed: the project's website (on project create / **Allow site access**), and all sites (on first recording, for screenshots).
