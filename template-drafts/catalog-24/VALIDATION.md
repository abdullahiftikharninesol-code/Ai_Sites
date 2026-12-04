# Local validation, 30 November 2026

The approved lineup contains 24 isolated, unpublished draft packages across 12
categories. Names, paths and reviewed visual differences are listed in
[README.md](README.md). Source inventory is `catalog.json`.

## Results

- 24 production bundles build; all share the same locked dependency graph.
  An isolated offline `npm ci --ignore-scripts --no-audit --no-fund` installed
  React/React DOM 18.3.1, React Router 6.30.1 and Vite 6.4.1. Exact-version
  builds and browser QA use copied package source on D:, not installed modules
  inside the draft packages.
- Chromium: all 123 declared routes at 1440, 768 and 390px, totaling 369
  route/viewport checks. Checks cover one main/H1, labels, named controls,
  horizontal overflow, reduced motion, all rendered images, all declared WOFF2
  font decoding, external requests, browser errors and axe WCAG A/AA rules.
- Desktop and mobile hero screenshots reviewed for all 24; each category pair
  differs across at least six of the eight specified characteristics.
- Separate desktop/mobile interaction coverage exercises all 24 packages:
  navigation, dialogs, local forms and each applicable catalog/search, cart,
  booking, learning, itinerary, agenda or estimation interaction.
- New application-service regression: **26/26**. Real source validation,
  deterministic ZIP packaging/extraction, instantiation, targeted editing,
  provenance, owner checks, version rollback and binary checksums. Inference,
  catalog eligibility, process execution and preview responses are mocked in
  this test. Real build/browser checks are separate.
- Affected backend regressions: **273 passed, 3 skipped** across ten suites.
  The three skipped tests deliberately create `.env` fixtures. The verification
  guard blocks all environment-file access; the skips honor that restriction.
- Frontend Sites regressions: **361/361** across twelve suites. Frontend source
  was not changed.
- Backend TypeScript check, lint for the new regression test, and JavaScript/JSX
  lint across all 24 template source packages pass.
- Original-package integrity: **214 files in ten original packages unchanged**.
  Final ZIP output: 24 archives, 612 entries, 3,647,788 compressed bytes. ZIP
  hashes and individual package records are retained with the archives.

### Accessibility scope

Maison retains its deliberately low-contrast decorative `01`/`02` private-dining
indices, marked `aria-hidden="true"`. The axe invocation excludes only
`.space__index[aria-hidden="true"]`; this is the pure-decoration exception in
WCAG 1.4.3. Other text is checked normally. This follows the existing pilot
accessibility coverage. Automated checks and keyboard interaction tests do not
constitute a full human assistive-technology audit. Lighthouse is not installed;
no packages were installed solely for a performance audit and no Lighthouse
score is claimed. Safari/Firefox and physical-device QA were not performed.

### Fixes made during validation

- At-risk legacy contrast, illustration roles, mobile menu semantics and small
  mobile appointment navigation were repaired in the isolated copies.
- Atelier now has individual product details, finish/quantity controls,
  functional search/filter/sort and a persistent editable bag.
- Estate now combines location/type/price filters, preserves the selected
  property on navigation and shows its correct facts and inquiry context.
- Corner's meal tabs switch actual menu contents, with bounded reservation
  dates and an honest local request preview.
- Summit preserves a session's displayed time when filtering a saved agenda.
- Authored responsive guards preserve intentional template/tablet layouts
  through the existing deterministic edit autofix.
- The QA driver now discovers only the approved keys. An earlier fixture
  discovery run also tried its dependency directory; that directory is not a
  template and is excluded from catalog results.

## Retained local evidence

Everything below is local, with no cloud or database mutation:

- `D:\CodexTemp\catalog24\packages\`: all 24 ZIPs and SHA-256 JSON records.
- `D:\CodexTemp\catalog24\validation-results.json`: consolidated results and
  references to build, screenshot and interaction evidence.
- `D:\CodexTemp\catalog24\regressions.log`, `integration.log`,
  `frontend-regressions.log`, `typecheck.log`, `lint.log`, `template-lint.log`.
- `D:\CodexTemp\catalog24\exact-lock-browser.log`, `npm-builds.log`,
  `interactions.json`, `legacy-interactions.json` and `original-integrity.json`.
- `D:\CodexTemp\catalog24\review-1.png` through `review-6.png`, plus
  `mobile-review-1.png` through `mobile-review-6.png`: visual-review boards.

## Repeat validation

Run from `D:\Abdullah\Sites`. These commands use D: storage, block environment
files and do not register, publish, deploy or call an AI provider.

```powershell
. D:\CodexTemp\tools\Use-GetChatlyStorage.ps1
$env:NODE_OPTIONS='--require=D:\Abdullah\Sites\template-drafts\catalog-24\.validation\block-env.cjs'
$env:CATALOG24_PACKAGE_OUTPUT='D:/CodexTemp/catalog24/packages'
node node_modules/vitest/vitest.mjs run tests/catalog24-validation.test.ts --maxWorkers=1
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js tests/catalog24-validation.test.ts
node node_modules/eslint/bin/eslint.js --config template-drafts/catalog-24/.validation/eslint.config.mjs template-drafts/catalog-24 --no-warn-ignored
```

Prepare new, isolated exact-version fixtures (no existing fixture is deleted):

```powershell
node node_modules/vitest/vitest.mjs run template-drafts/catalog-24/.validation/prepare-exact.test.ts --maxWorkers=1
$catalog24Fixture=Get-Content D:\CodexTemp\catalog24\fixture-root.txt
npm ci --prefix $catalog24Fixture --offline --ignore-scripts --no-audit --no-fund
$env:CATALOG24_FIXTURE_ROOT=$catalog24Fixture
$env:CATALOG24_DEPENDENCY_ROOT=$catalog24Fixture
node template-drafts/catalog-24/.validation/browser-qa.mjs
node template-drafts/catalog-24/.validation/interactions.mjs
node template-drafts/catalog-24/.validation/legacy-interactions.mjs
```

The browser script writes `D:\CodexTemp\catalog24\latest-qa.json`. Interaction
scripts use that full run by default, or accept its run directory explicitly.
The installed Chromium and existing frontend `axe-core`/ESLint plugins are
required; these tools are already present in the supplied workspace.

For manual acceptance, launch `.validation/preview.mjs <approved-key>` as shown
in README, visit each manifest route, resize to the three widths, navigate by
keyboard, try invalid and valid local form flows, and reload persisted demo
state. Test both members of each category side by side.

The new regression has a narrow `.gitignore` exception. No staging was done.
Check inclusion with `git check-ignore --no-index tests/catalog24-validation.test.ts`
and inspect `git status --short`. Preserve unrelated pre-existing work.

## Before an authorized publication

Registration, activation, cloud storage upload, live AI edits and deployment
were intentionally not attempted. Operator approval and the existing
publication workflow remain required. No staging/production connectivity or
live catalog state is claimed. Review the preserved legacy `restaurant` entry
when deciding the eventual visible catalog lineup.

All content represents fictional businesses and illustrative services. Before
customer deployment, replace sample business/clinical claims and contact
details, review the customer-specific content and connect approved delivery,
booking or payment services where needed. There is no remaining known local
build, asset-packaging or tested-interaction blocker for the 24 draft packages.
