# Web Automation Document: rules

This folder holds the project's **Web Automation Document** (`<Project>-Web-Automation-Document.pdf` and `.md`). It explains the whole automation project to anyone, new tester or manager: what is automated, how the framework is built, which tools it uses, and every test case.

## How the document stays up to date
- `npm run doc:automation` builds it from the repo itself: `qa-forge.project.json`, `package.json`, `playwright.config.ts`, `suites.json`, `testcases/`, `tests/`, `src/`, `test-data/`, `.github/workflows/` and this file. Nothing in it is typed by hand except the three sections below.
- The GitHub workflow `automation-doc.yml` runs it after every change on the main branch and commits the new version. The document never lags behind the code.
- Never edit the generated `.md` or `.pdf`: the next build replaces them. Change the code, the test cases or this file instead.
- The document never contains secrets. Only the **names** of settings and test data appear, never their values.

## What the document contains (in this order)
1. Title, project, website, date, commit.
2. Project notes (from this file).
3. Tools and technologies (from `package.json`).
4. Framework design: approach, design patterns, principle.
5. Architecture and data flow.
6. Folder structure.
7. Layers: configuration, fixtures, page objects, components (`src/components`), rules library, utilities (helpers, API, data, constants).
8. Playwright built-in features used (only those the code really uses).
9. Test execution settings (`playwright.config.ts`).
10. Environments and suites.
11. Test cases: summary (by page, priority, automation, test-design technique), the AAA check and the full list.
12. Test data (names only).
13. CI/CD workflows, commands and reports (Playwright HTML, Allure HTML and PDF).
14. AI agents.
15. Site tour (from `.qa-forge/tour.json`, when the tester did the tour): areas, page objects, shared parts.
16. Project kit (from `.qa-forge/kit.json`: kit version and the kit files the team changed).
17. Framework rules (from this file).
18. How-to guides (from this file).

A chapter appears only when the project has what it describes (no components → no Components table), so the document fits each project.

You can change the three sections below. Keep the markers (`<!-- … -->`) as they are.

<!-- project-notes:start -->
## Project notes
- **Purpose:** automated regression and sanity checks of the website, run before and after each deployment.
- **In scope:** the pages and features listed in `qa-forge.project.json`.
- **Out of scope:** real orders and payments on production (blocked by the production guard).
- **Owner / contact:** add the QA owner here.
<!-- project-notes:end -->

<!-- framework-rules:start -->
## Framework rules
1. **AAA in every test.** Each test has one Arrange section (open the page, data, sign-in), one Act section (the user actions) and one Assert section (the checks), marked `// Arrange`, `// Act`, `// Assert`, each step inside `visualStep`. No going back and forth between Act and Assert: a check the flow needs before it can go on stays in Act, marked `// guard check`. `npm run aaa` lists tests that don't follow it (part of `npm run verify`); `npm run aaa -- --fix` lays out tests QA Forge generated.
2. **Page Object Model with components.** Parts shown on many pages (header, search box, mini-cart) are components in `src/components`, used by the page objects. Page methods return data or the next page object (`homePage.searchFor()` gives the results page); checks stay in the tests, except `expectLoaded()`.
   **Pages:** One class per page in `src/pages`, extending `BasePage`. Locators are defined once, in the page (readonly fields); tests use the page's locators and methods for their actions and checks, never `page.locator()` directly.
3. **Single responsibility.** Tests describe behaviour, page objects know the page, fixtures do setup and cleanup, the rules library holds reusable checks, utilities hold helpers.
4. **Locators, in this order:** role and accessible name → label → placeholder → visible text → test id → short CSS. Never XPath, never positions like `nth(3)` unless the order itself is tested.
5. **No fixed waits.** Use Playwright's auto-waiting and web-first assertions (`await expect(locator).toBeVisible()`), never `waitForTimeout`.
6. **Fixtures, not before/after hooks, for setup.** Import `test` and `expect` from `src/fixtures/test-base`, never from `@playwright/test`.
7. **One test case, one test.** The test title starts with the test case id (`TC-<PAGE>-<FEATURE>-<NNN> …`) and carries its tags: suites (`@sanity`, `@smoke`, `@regression`), `@<page>`, `@<feature>`, `@<priority>`. `npm run testcases:validate` checks this.
8. **Test data outside the tests.** Fixed values in `test-data/`, settings in `.env` (never committed). No passwords, card numbers or tokens in the repo.
9. **Production safety.** Tests that pay or place orders are tagged `@payment` and never run on production; tests that change real data are tagged `@destructive`. The production guard blocks payment requests on the live site anyway.
10. **Independent tests.** Each test runs on its own, in any order and in parallel. No test depends on another test's result.
11. **Clean code.** `npm run verify` (TypeScript strict, ESLint with the Playwright plugin, test case check) must pass before a change is merged.
12. **Shared values and helpers, not copies.** Timeouts and assertion messages from `src/constants`; combined actions (pick a suggestion, custom drop-down, price as a number, a block that loads late) from `src/utils/ui.ts`; data made on the fly (unique e-mail, person, address) from `src/data/factory.ts`, on test environments only.
13. **Clear failures.** Page objects throw the error kinds in `src/utils/errors.ts` (setup missing, site changed, bad data, production guard), so the report says what kind of problem it is and what to do.
14. **Soft checks for one screen.** Independent checks of the same screen (fields of a form, parts of a card) use `expect.soft`, so one run reports every one that fails.
15. **Data-driven tests.** Rows in `test-data/<name>.csv` or `.json`; `dataRows('<name>')` makes one test per row, all with the same test case id.
16. **Test design.** Each rule gets a positive case, plus negative, boundary, equivalence, state and error cases where they apply; the test case records its `technique`.
17. **API for setup, not for checks the user sees.** The `api` fixture (`src/api/ApiClient.ts`, Playwright's request) prepares or cleans test data on test environments; on production it only reads. What the user sees is still checked in the browser.
18. **Logs in the report.** Page objects and components log with `Logger`; each test's log is attached to its report entry automatically.
19. **Generated tests use the locator and keyword layers.** Tests QA Forge writes from a recording keep a page's locators in `src/pages/locators/<page>.locators.ts` (with recorded backups); tests from an AI plan call the rules library (`src/rules`). Hand-written tests use the page objects and components.
<!-- framework-rules:end -->

<!-- how-to:start -->
## How-to guides
**Run tests**
- All: `npm test` · a suite: `npm run suite -- sanity` · watch the browser: `npm run test:headed` · step by step: `npm run test:ui`.
- Another environment: set `BASE_URL` in `.env` (or choose the site in QA Forge).
- Report: `npm run report` (HTML report with screenshots, video and trace of failures).

**Add a test**
1. Add the test case JSON in `testcases/<page>/` (or record it in QA Forge).
2. Write the test in `tests/<page>/` using the page objects and the AAA layout, with the test case id at the start of the title.
3. Run `npm run verify`, then the test.

**Add a page object**
1. Create `src/pages/<Name>Page.ts` extending `BasePage`, with private locators and public actions.
2. Export it from `src/pages/index.ts` and add a fixture for it in `src/fixtures/test-base.ts`.

**Update this document**
- It updates itself after every change on main. To see it now: `npm run doc:automation`.
<!-- how-to:end -->
