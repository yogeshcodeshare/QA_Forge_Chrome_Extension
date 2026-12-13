# QA Forge for testers

Record a flow on a website while you explain it, get a step document with screenshots, turn it into test cases (with AI if you like) and Playwright tests saved in your team's GitHub repo, and run them in GitHub or on your PC while you watch. No QA Forge server, no cost.

## What you need
| | Needed for | Get it |
|---|---|---|
| Google Chrome | everything | chrome.google.com |
| A GitHub account with access to your project's test repo | saving test cases, running suites | ask your lead to add you to the repo |
| Node.js 20 or newer (LTS) | running tests on your PC, the healer | nodejs.org (no admin rights needed for the user installer) |
| Git | setting up the project on your PC | git-scm.com |
| An AI key (optional) | "A whole feature" → AI test cases | Gemini or Groq have free keys (QA Forge → Setup explains) |
| Claude Code (optional) | "Heal with Playwright healer" | claude.com/claude-code |

## 1. Install QA Forge (2 minutes)
1. Open the **[latest release](https://github.com/yogeshcodeshare/QA_Forge_Chrome_Extension/releases/latest)** and download `QA-Forge-<version>.zip`.
2. Unzip it into a place that can stay (for example `Documents`): you get a `QA-Forge` folder. Chrome loads QA Forge from that folder; if you move it later, load it again.
3. In Chrome open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked** and choose the `QA-Forge` folder inside it.
4. Pin QA Forge (puzzle icon → pin) and click it: the side panel opens on the right.

## 2. Connect GitHub
The panel explains it step by step: create a **fine-grained token** for **only your project's repo** (one token per project is safest), paste it, and pick the project from the list.

![Connect](for-qas/connect.png)

## 3. Follow the Setup screen
A new project opens on **Set up QA Forge**. Each step turns ✓ when it is done; "What works now" shows what you can already do.

| Step | What you do |
|---|---|
| 1 GitHub and project | done in section 2 |
| 2 QA Forge Runner | open the QA Forge folder and **double-click "Install QA Forge Runner"**, then press **Connect** |
| 3 Project folder | **Set it up for me**: choose where to put it; QA Forge downloads the project and installs it (1–3 minutes). Or **Browse…** to a copy you already have |
| 4 Browser tools | **Install browser tools** (one small download for videos of failed tests) |
| 5 Website access | **Allow website access** (one Chrome prompt) |
| 6 AI key | optional |
| 7 Claude Code | optional |

![Setup](for-qas/setup.png)

You can come back any time: Home shows **Finish setup** while something is missing, and it is in **Settings → Setup checklist**.

## 4. Record
**Record** → *One test case* or *A whole feature* → choose the page and feature → **Start recording**, then use the website. Talk while you click: your words go into the document. **Alt+C** adds a check; **📸 Screenshot** adds the current screen.

![Recording](for-qas/recording.png)

Then: 1 · *Is this right?* (steps, screenshots, what you said, PDF) → 2 · *Test case* → 3 · *Code & save* (or, for a whole feature, the AI proposes test cases to approve).

![Document](for-qas/review-doc.png) ![AI test cases](for-qas/ai-proposal.png)

## 5. Run
**Library** → a page or feature → **▶ Run**, or **Run** → a suite. Choose **☁ GitHub Actions** (on GitHub's servers) or **🖥 On this PC** (a Chrome window opens and you watch each step). Production runs never run payment tests.

![Permission](for-qas/local-consent.png) ![Running](for-qas/local-progress.png)

Results: pass rate, each test's steps and screenshots, **⬇ PDF report**, **↻ Run again**. A failed test can be fixed with **🩹 Heal with Playwright healer** (needs Claude Code); if the website itself is wrong, the healer says so instead of changing the test.

![Results](for-qas/results.png)

## 6. Make it run by itself
- **Your existing checklist:** **Library → ⬆ Import checklist** (Excel or CSV; for Google Sheets, *File → Download*). Match the columns, check the preview, save: every row becomes a test case marked *planned* (or *manual* for OTP / CAPTCHA / payment checks). Home shows how much is automated. On a planned case, **🤖 Automate with Claude Code** writes the test.
- **Tests that need a login:** tag them `@auth`. Add a test account as the GitHub secrets `TEST_USER_EMAIL` and `TEST_USER_PASSWORD` (the Run screen says when they're missing). Test OTPs and test cards come from the site team the same way (`TEST_OTP`, `TEST_CARD_*`).
- **Settings → Schedule:** the nightly run (days, time, suite) and a run **after each deployment**: give the site team the command shown there, or let GitHub **watch the site** for a new version.
- **Settings → Alerts:** a short summary in Slack, Teams, Discord, Telegram or e-mail after each run (by default only when something fails). You paste the channel's webhook into GitHub once; QA Forge never sees it.
- **Home and Run** show every run, including the nightly ones, pull requests and runs started by others.

## When something doesn't work
- In the QA Forge folder, in PowerShell: `node runner\doctor.mjs` checks Node, Git, Chrome, the runner and your project folder, and prints the fix for anything missing.
- "Runner installed for another copy": you moved or re-downloaded the folder. Double-click **Install QA Forge Runner** again.
- Tests fail in 1 second with "Executable doesn't exist": press **Install browser tools** (Setup step 4).
- Updating QA Forge: download the new zip, unzip it into the **same place** so it replaces the `QA-Forge` folder (the extension id, your settings and the runner registration stay), click ↻ on QA Forge in `chrome://extensions`.
