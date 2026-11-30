# QA Forge: Chrome extension

Side-panel extension that records, documents and runs website tests as Playwright suites in **your own GitHub repos** (one repo per project, created from [QA_Forge_Std_Template](https://github.com/yogeshcodeshare/QA_Forge_Std_Template)).

**Status: M2 (shell).** Connect GitHub, add or create projects, project home, test-case library. Recording (M3), code generation (M4) and running (M5/M6) come next. See `../docs/PRD_QA_Forge.md` and `../docs/ERD_QA_Forge.md`.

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
| `npm run test:e2e` | Build, then load the real extension in Chromium and drive the panel (GitHub faked) |
| `npm run verify` | typecheck + unit + build |

If the bundled Chromium can't start on your machine, point E2E at another build: `CHROMIUM_PATH=/path/to/chrome npm run test:e2e`.

## Layout
```
src/core/       pure TS: GitHub client, device flow, project load/create, library grouping (unit-tested)
src/shared/     chrome.storage + site-permission helpers
src/sidepanel/  React UI (screens: Connect, Projects, Home, Library, Settings)
src/sw/         MV3 service worker (opens the panel; recorder/run orchestration later)
public/         manifest.json, icons
tests/unit/     Vitest + in-memory fake GitHub
tests/e2e/      Playwright: loads dist/ as an extension
```

## Permissions (M2)
`sidePanel`, `storage`; host access to `api.github.com` / `github.com` only. Each project's website is requested separately (`optional_host_permissions`) when you create it, or with **Allow site access** on Home.
