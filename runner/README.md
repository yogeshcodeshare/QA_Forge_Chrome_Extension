# QA Forge Runner

Runs a project's Playwright tests **on your PC**, in a visible browser window, for the QA Forge extension (Run → **On this PC**). It's a small Node script that Chrome starts through *Native Messaging*.

## Install (once, per user, no admin rights)
Needs Node.js 20+.

```bash
node runner/install.mjs <extension-id>
```

QA Forge shows the exact command, with your extension id, under Run → On this PC → Connect. Then reload the extension.

- **Windows:** writes `com.qaforge.runner.json` + `qa-forge-runner.cmd` next to this file and registers them under `HKCU\Software\{Google\Chrome,Chromium,Microsoft\Edge}\NativeMessagingHosts`.
- **macOS / Linux:** writes the manifest into the browsers' per-user `NativeMessagingHosts` folders.

Remove with `node runner/install.mjs --uninstall`.

## What it can do (and nothing else)
| Message from QA Forge | What the runner does |
|---|---|
| `hello` | reports its version |
| `check {projectPath}` | confirms the folder is a QA Forge project (`qa-forge.project.json`, `@playwright/test` installed); shows branch / commit / local changes |
| `run {projectPath, grep, grepInvert?, baseUrl?, headed, pull}` | optional `git pull --ff-only`, then `playwright test --grep … --headed --workers=1`, streaming progress |
| `stop` | stops the running tests |
| `open-report {projectPath}` | `playwright show-report` (opens the HTML report with traces) |

**Safety rules:**
- Only the QA Forge extension can talk to it (`allowed_origins`).
- Commands are fixed and arguments are passed without a shell.
- Closing the side panel stops the run.
- A `BASE_URL` set on your machine is ignored; the project's `.env` / `qa-forge.project.json` decide unless QA Forge sends a target URL.

## Troubleshooting
- Set `QA_FORGE_RUNNER_DEBUG=1` (environment) to print the exact command and Playwright's output to the runner's stderr.
- "Dependencies not installed": run `npm ci && npx playwright install chromium` in the project folder.
- Results sent back exclude embedded screenshots (Chrome limits a message to 1 MB). Use **HTML report & trace (this PC)** for screenshots, videos and traces.
