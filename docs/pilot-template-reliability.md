# Pilot template reliability and CI

The pilot integration suite uses existing publication **dry-run**, instantiation,
edit, source snapshot, rollback and preview services with in-memory repositories,
catalog eligibility fixtures and deterministic mock model responses. It does not
register/activate templates, connect to databases/cloud storage, configure billing
or call AI providers. Draft packages are hashed before and after each test.

## Context selection

Copy-only requests with clearly resolved module subjects can use exported data
owners as context roots. For example, treatment descriptions and team biographies
resolve without exposing source filenames to the user. All resolved subjects are
kept, and normal dependency expansion and byte/token checks still apply.

This is a conservative grammar, not semantic proof of arbitrary natural language.
An unresolved subject, mixed operation, missing data owner or ambiguous replacement
keeps the general selection behavior. Oversized essential data/dependencies fail
before inference with the budget and advice to split the request by section or
content group. Explicit file selection and edit-scope enforcement remain intact.

## Maison numeral accessibility disposition

Scope: `PrivateDiningPage.jsx`, `/private-dining`, the two
`article.space > span.space__index[aria-hidden="true"]` elements. Styling is in
`src/styles/pages.css` under `.space__index`. This disposition does not apply to
other page numbers, prices, capacities or ordered instructions.

The generated `01` and `02` are ornamental positions in a pair of room cards.
They are not room identifiers, priorities, instructions, navigation targets or
form values. Each card independently presents its room name (The Salon / The
Chef's Counter), capacity, room description and minimum spend. Enquiry choices
use the room names. Removing the numerals changes none of that information or
the ability to choose a room. This conclusion follows the content and behavior;
`aria-hidden` alone is not evidence that text is decorative.

The existing non-focusable spans have `aria-hidden="true"`, contain no controls
and are absent from Chromium's exposed accessibility tree. Integration checks at
1440, 768 and 390px verify equivalent room information and form choices remain
exposed, and that browser-only removal leaves the exposed accessibility names
unchanged. Draft source and approved screenshots are not altered by that check.

Installed axe reports about 1.3:1 contrast at mobile width. **Disposition: pure
decoration, outside the contrast requirement of WCAG 1.4.3.** W3C distinguishes
decorative text conveying no information from meaningful text; large meaningful
text otherwise requires 3:1. See [W3C's explanation of SC 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).
The [W3C ARIA guidance](https://www.w3.org/WAI/ARIA/apg/practices/hiding-semantics/)
also explains that `aria-hidden` hides text from assistive technology, whereas a
presentation role alone does not hide its text.

No palette, typography or layout adjustment is needed for these ornaments.
Automated findings remain in the evidence: the suite does not disable the
contrast rule. Reassess this disposition if numerals gain meaning, references,
focus behavior or interaction, or equivalent room information is removed.
This targeted disposition is not a claim of full-site WCAG conformance.

## Running in CI

The repository has no CI workflow definition. Add the following command to the
appropriate CI job; the existing default `npm test` script enumerates other files
and does not automatically include this separate, expensive pilot suite:

```sh
npm run test:templates:pilots
```

This discovers both pilot tests plus the existing asset-infrastructure regression
suite. A focused run without local builds/browser startup is:

```sh
node node_modules/vitest/vitest.mjs run tests/pilot-template-context.test.ts
```

Prerequisites: the backend checkout including `template-drafts`, required asset
infrastructure modules, tracked publication fixtures, lockfile-installed backend
dependencies and the matching Playwright Chromium binary. Provision dependency
tarballs for both pilot lockfiles in the npm cache before enforcing offline mode.
Use synthetic test environment variables only; do not inject service credentials
or repository `.env` files into this job. Set `npm_config_offline=true` after cache
provisioning if network-free dependency installation is required.

Cache npm data/browser binaries in an available runner storage volume. On this
Windows workspace load `D:\CodexTemp\tools\Use-GetChatlyStorage.ps1` and use D:
for `TEMP`, `TMP`, `PLAYWRIGHT_BROWSERS_PATH` and `SITES_PHASE3C_OUTPUT`. On other
runners set equivalent platform paths. The suite defaults to an isolated folder
under `os.tmpdir()` and no longer assumes a D: drive. Keep evidence as CI artifacts
and allow at least 45 minutes for the job; individual pilot tests allow 20 minutes.

The frontend checkout's installed axe-core is optional. When present it is used
locally, without remote script loading; otherwise browser semantics, asset
decoding and CDP checks still run and the report identifies the missing axe audit.
Full axe coverage in CI therefore requires provisioning that existing dependency.

The `.gitignore` exceptions intentionally name only the two pilot tests, the
asset-infrastructure test and this document. Build output, fixture node_modules,
logs, profiles and generated results remain ignored. Review/include these files
and their existing uncommitted implementation dependencies together before CI.
Nothing is staged by these instructions.
