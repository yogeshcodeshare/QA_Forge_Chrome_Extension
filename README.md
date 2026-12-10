# QA Forge: Chrome extension

Side-panel extension that records, documents and runs website tests as Playwright suites in **your own GitHub repos** (one repo per project, created from [QA_Forge_Std_Template](https://github.com/yogeshcodeshare/QA_Forge_Std_Template)).

**Status: AI brain (step 3).** Everything up to M6 (record, document, generate, save, run in GitHub Actions / on this PC / live in the tab) plus the **AI feature flow**: record a whole feature while explaining it, and an AI you choose (Gemini, Groq, OpenRouter, Claude or OpenAI, with your own key) understands it, asks questions, suggests extra checks, and proposes test cases for you to approve. Approved cases become **Playwright specs from a test plan** (rule-based, in the Playwright agents' formats), and failures can be fixed with the project's **Playwright healer agent** through Claude Code. Next: Ask Claude / Codex (push mode) and the QA Forge MCP server.

## For testers: the ready-made zip
Download `QA-Forge-<version>.zip` from the **[latest release](https://github.com/yogeshcodeshare/QA_Forge_Chrome_Extension/releases/latest)**, unzip, Load unpacked the `QA-Forge` folder, follow the Setup screen. No build needed; the runner installs with a double-click (**Install QA Forge Runner**). Step-by-step guide with screenshots: [docs/FOR_QAS.md](docs/FOR_QAS.md). Every push to main checks, builds and publishes the zip (`.github/workflows/release.yml`); `npm run package` builds it locally.

## Install from source (developers)
```bash
npm ci
npm run build          # → dist/
```
Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → choose `dist/`. Pin QA Forge and click it: the side panel opens on the right.

**Setup screen (first use):** a new project opens on *Set up QA Forge*: 1 GitHub and project · 2 QA Forge Runner (copy the install command, Connect) · 3 project folder (**Set it up for me** clones it, or Browse…) · 4 browser tools (video recorder) · 5 website access · 6 AI key (optional) · 7 Claude Code (optional, healer). It shows what works now, checks again every time the panel opens (Home shows *Finish setup* while something is missing), and is in Settings → Setup checklist. It also notices a runner registered for another copy (e.g. after moving the folder) and tells you to register it again.

**Setup check:** `npm run doctor -- "<path to your project clone>"` checks Node, Git, Chrome, Claude Code, the build, the runner registration for this `dist/` folder's extension id, and the project folder (read-only; prints the fix for anything missing). Step-by-step test script: `QA-Forge/docs/TESTING_GUIDE.md`.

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
runner/         QA Forge Runner (Node native-messaging host) + installer + Playwright reporter
public/         manifest.json, icons
tests/unit/     Vitest + in-memory fake GitHub
tests/e2e/      Playwright: loads dist/ as an extension
```

## Recording
1. Home → **● Record**, pick page and feature, choose the website tab, **Start recording**.
2. Chrome asks once for **access to all sites**: it only allows screenshots with that (per-site access is not enough). Decline and recording still works, without screenshots.
3. Use the site. Steps appear live with thumbnails. **Alt+C** (or *Add check*) → click an element → choose *is visible / has text / contains / has value / URL contains*.
4. Add notes (mic or typing) and manual steps (e.g. *Enter the OTP*).
5. **Stop & review**: *Document* tab (numbered steps + screenshots, **Export PDF**), *Test case* tab (fields + JSON, **Download JSON**), *Code* tab (generated files, then **Save to main** or **Save as pull request**).

Privacy: password values are never stored; password fields and `[data-qa-mask]` elements are greyed out in screenshots; a screenshot is skipped if the recorded tab is not the one in front. Voice uses Chrome speech recognition (audio goes to Google to transcribe); only the text is kept. Drafts and screenshots stay in this browser (IndexedDB).

## Generated code (M4)
Deterministic (no AI): the same recording always produces the same code. Files follow the template's `CLAUDE.md` rules:

| File | What |
|---|---|
| `testcases/<page>/TC-<PAGE>-<NNN>.json` | the test case, next free id read from the repo at save time |
| `tests/<page>/tc-<page>-<nnn>.spec.ts` | one spec per recorded case: TC id title, suite/page/feature/priority tags, a `visualStep` per step |
| `src/pages/locators/<page>.locators.ts` | the page's recorded locators, shared by its specs; an element recorded again reuses its entry |
| `test-data/data.json` | typed values under `recorded.<TC id>` (passwords come from `env.user.password`, never stored) |

Cases with a manual step (OTP, CAPTCHA, payment) are saved as test-case JSON only. Brittle locators (CSS path, not unique) and recordings without any check are flagged before saving. All files land in **one commit**; if the branch moved meanwhile, QA Forge regenerates against the new head and retries once.

Verified: a generated LEGO search test passes the project's `npm run verify` and ran green 3/3 against the live site.

## Running suites (M5)
1. **Library → ☑ Build a suite**: tick cases (or whole groups), name it (e.g. `release-sanity`) → saved to `suites.json` in one commit.
2. **Run → ▶ Run** on a suite opens the **permission screen**: number of tests, manual cases (skipped in the cloud), target website and whether it looks like **production**, optional staging URL. Nothing starts until you tick *I confirm…*.
3. On production, `@payment` tests never run and `@destructive` tests are left out unless you explicitly allow them (sent to the workflow as `--grep-invert`).
4. QA Forge starts the project's `playwright.yml` workflow with a unique run label, finds that run, and shows progress (waiting for runner → verify → preparing browser → running tests → collecting results). You can close the panel; it resumes.
5. When it finishes, the `qa-forge-results` artifact is downloaded and shown: pass rate, a row per test, and for each test its steps with screenshots, the screen at failure, the error and the AI note. **⬇ PDF report** and a link to the GitHub run (HTML report, videos, traces). The last 50 runs per project are kept in this browser.

Token needs **Actions: read & write** to start runs and download results.

## Run in this Chrome (plan 1C)
Run → a suite or Library → ▶ Run → **🧩 In this Chrome**. QA Forge reads the chosen tests' specs from the repo and runs the ones it generated (AI / plan-based tests) itself: a new window with a purple **"QA Forge" tab group** opens, real clicks and typing go through Chrome's debugger (Chrome shows "QA Forge started debugging this browser"), the checks use the same QA Forge rules as the Playwright specs, and every step gets a screenshot. Your own tabs are not touched; the window closes at the end. Known bugs (`test.fail`) count as passed while they still fail. Hand-written Playwright tests are listed as "needs the runner or GitHub". No runner, Node.js or download needed. Verified: the 9 LEGO search tests passed this way on the live site.

## Watching tests run (M6)
| Mode | Where | You see | Manual steps (OTP) |
|---|---|---|---|
| **Live replay** (Review → Document → ▶ Replay) | your current tab, replaying the recording | each step highlighted, with a step badge; real clicks/typing via the debugger | pauses: do it in the tab, then **Continue** (or Skip) |
| **On this PC** (Run → 🖥 On this PC) | QA Forge Runner runs the saved Playwright tests | a real browser window + live test/step list in the panel | not in specs (manual cases aren't automated) |
| **GitHub Actions** (Run → ☁) | GitHub's servers | progress in the panel, then results + screenshots | skipped |

- **Live replay** asks once for the `debugger` permission; Chrome shows a "QA Forge started debugging this browser" bar while it runs (closing it stops the replay). Actions may fall back to an alternative locator; **checks never do**, so a changed page fails the check instead of passing on a different element. Stops at the first failure with the reason.
- **Use my installed Google Chrome** (on by default when Chrome is installed and the project's `playwright.config.ts` has the template's `PW_CHANNEL` switch): visible runs use your Chrome instead of Playwright's Chromium, for PCs where that one won't start.
- **On this PC** needs the one-time runner install: see [runner/README.md](runner/README.md). Then set the project's local folder (a clone with `npm ci` done), optionally *git pull first*, and choose whether to show the browser.

## One test case or a whole feature
The Record screen asks first.
- **One test case:** 1 · *Is this right?* (steps, screenshots, transcript) → 2 · *Test case* (Test case title, Test scenario, Description, Priority, Test steps, Test data, Expected result) → 3 · *Code & save*.
- **A whole feature:** explain it while you click. Then 1 · *Is this right?* → 2 · *Test cases (AI) & save*:
  1. **Preview** exactly what will be sent (steps, transcript, page facts; emails/phones masked; screenshots only if ticked).
  2. **Here's what I understood:** summary + rules (with your words) + questions you answer.
  3. **Suggest extra checks:** web research where the provider supports it (Gemini, Claude); tick the ones you want.
  4. **Proposed test cases:** edit, approve or delete each; **Improve with AI** with your suggestions.
  5. **Save** to main or as a pull request. Optional (ticked by default): also save the **feature document** (README with steps, screenshots, transcript, rules and Q&A, plus recording.json and PDF) under `docs/features/<feature>/<date>-<id>/`. Single test cases never save a document.

  Each automated case comes with an **automation plan** (shown under the case): steps from a fixed vocabulary (`open`, `click`, `landsOnPath`, `landingMatches`, `forEachBannerButton`, …). The AI never writes code; invalid plan steps are dropped and shown. Cases without a valid plan are saved as `planned`, cases a person must judge as `manual`.

## AI test plans → Playwright code (same formats as the Playwright agents)
One commit per feature save:

| File | Format |
|---|---|
| `specs/<feature>.plan.md` | **Planner** format (`### 1. Section`, `**Seed:** tests/seed.spec.ts`, `#### 1.1 Scenario`, numbered steps, expected results). A later save adds section 2, 3… |
| `tests/<page>/tc-<page>-<nnn>.spec.ts` | **Generator** style (`// spec:` / `// seed:` headers, describe = section, `// n. step` comment before each step) + template rules (TC id title, tags, `visualStep`) |
| `src/rules/qa-forge-rules.ts` | The checks the specs call, e.g. the tester's banner rule `landingMatches` (heading has the button text, OR shares words with the banner text / image name, OR is the banner's product, OR the listing has it) and `eachBannerButton` (finds **every** banner button at run time, so tests survive banner changes; each button is its own step and all failures are reported). Added when missing, upgraded by version, never overwritten when the team edited it. |
| `test-data/data.json` → `ai.<TC id>` | values a plan types (`{{key}}`) |

So the planner, generator and healer agents in the project repo can read, extend and fix everything QA Forge writes.

Verified on the live LEGO site: `eachBannerButton` found the 6 real banner buttons and checked each landing page; a Summer-Sale image leading to Brick Friday is flagged as a mismatch.

## Heal with the Playwright healer
When a run has failures, the results show **🩹 Heal with Playwright healer**. The QA Forge Runner starts Claude Code in the project's local folder as the project's `playwright-test-healer` agent (`claude -p --agent playwright-test-healer`, the project's `.mcp.json` Playwright test server only, file tools only, no shell), for the failed TC ids. The panel streams what it does, then shows its summary and the changed files. Nothing is committed: re-run, review, commit. Needs Claude Code installed and signed in on this PC (your existing plan; QA Forge adds no cost). Verified: the healer fixed a deliberately broken LEGO banner test and re-ran it green.

**Settings → AI**: provider, model, API key (**Save & test key**, **Remove key**). The key stays in this browser and goes only to that provider.

## Permissions
Always: `sidePanel`, `storage`, `unlimitedStorage`, `scripting` (inject the recorder), `webNavigation` (keep recording across page loads); host access to `api.github.com` / `github.com`.
Asked when needed: the project's website (on project create / **Allow site access**), all sites (on first recording, for screenshots), `debugger` (first Live replay) and `nativeMessaging` (first local run).
