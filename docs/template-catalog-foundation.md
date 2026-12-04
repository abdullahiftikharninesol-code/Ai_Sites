# Curated catalog foundation

The catalog supports independently versioned templates across twelve primary categories. Existing template keys, category keys, category IDs and owner-scoped project references remain valid. This change does not register categories, publish artifacts, activate versions or migrate user projects on startup.

## Categories

The original keys remain `saas`, `agency`, `portfolio`, `business`, `ecommerce`, `restaurant`, `real-estate`, and `healthcare`. The new definitions are `beauty-wellness` (Beauty & Wellness), `education`, `travel` (Travel & Hospitality), and `events`. Salons, spas and non-clinical wellness templates belong under Beauty & Wellness. Existing category definitions are retained for registration compatibility.

The registration CLI creates missing definitions only when explicitly invoked by an operator. Neither registration nor publication is part of this phase's validation.

## Optional metadata

Old manifests/documents require no backfill. The same optional fields roundtrip through manifests, domain objects, strict Mongo schemas, publication/registration and public DTOs:

```json
{
  "subcategory": { "key": "hair-salon", "name": "Hair Salon" },
  "displayOrder": 10,
  "capabilities": [
    { "key": "booking", "mode": "demo" },
    { "key": "newsletter", "mode": "integration", "integration": "mailchimp" }
  ],
  "designProfile": {
    "typography": "Editorial serif with geometric sans body",
    "palette": ["#181818", "#f4f0e8"],
    "hero": "Full-bleed image",
    "navigation": "Compact horizontal",
    "imagery": "Photography",
    "sections": ["hero", "services", "team", "contact"]
  }
}
```

An integration capability describes a dependency; it does not claim that a user's account is connected. Integration identifiers contain no tokens, URLs or configuration secrets. Design metadata is descriptive and does not itself enforce AI edit fidelity. Existing project source and template provenance are unchanged.

Subcategory keys are scoped through the primary category filter and may be reused across categories. Optional metadata is bounded and rejects unknown nested fields, duplicate capability keys and invalid modes. Display order is an integer from 0 through 1,000,000; omitted values sort after explicitly ordered designs.

## Discovery contract

`GET /api/site-templates` accepts `category`, `subcategory`, `search`, repeated/comma-separated `tags`, `page`, and `limit`. Search is literal, case-insensitive substring matching across name, description, template key, tags and subcategory key/name. Category, subcategory, search and all requested tags combine as filters. Defaults remain page 1 and limit 24; the maximum limit remains 100. The gallery requests twelve designs per page and resets pagination when search or category changes.

Discovery first resolves the highest active version for each template key, consistent with unversioned instantiation. Draft/archived versions do not replace an active version. Filters run after that resolution, so a matching older version cannot reappear. Explicit historical version lookup remains available. Results sort by display order then template key; counts and page contents share one aggregation facet. Catalog cache identities include a schema revision (currently 3) to avoid serving results cached under an older response shape.

The response may include an additive `facets.subcategories` array (`key`, `name`, `count`), computed in the same aggregation over the category/tag/search result set *before* the subcategory filter, ordered by each subcategory's lowest display order. A selected subcategory therefore never hides its siblings. Clients must treat `facets` as optional. The gallery shows subcategory filters only inside a selected category with at least two subcategories.

## Registration and publication

The existing batch service names remain for compatibility. Their optional template-key selection supports arbitrary catalog sizes and positive versions. Without a selection, manifests are discovered from the supplied templates directory. CLIs explicitly discover the selection. The original eight keys remain exported, and their original category associations are protected.

A catalog root may contain an approved lineup file, `catalog.json` (`{"templates":[{"key","name","category"}]}`). When present, the lineup, not directory discovery alone, defines the selection: every package directory must be approved, every approved key must have a package, names must be unique and each manifest must match its approved name and category. Roots without a lineup (the original `templates/`) keep directory discovery.

The register and publish-all CLIs accept `--catalog <dir>` (default `templates`) and `--templates <key,key>` for a staged subset. Both validate the local selection before opening any database, Redis or storage connection. `npm run template:catalog:validate -- --catalog <dir> [--templates ...] [--output <dir>]` is offline: it checks the lineup, manifest contract, source and asset sidecar, deterministic packaging and a ZIP round trip, duplicate names/descriptions/display orders/subcategories, and that each key also present in `templates/` is superseded by a higher version. It writes ZIPs and `catalog-validation.json` only when `--output` is given.

Registration inserts new metadata as drafts, even for an authoring manifest marked active. Matching existing active records remain unchanged. Publication still requires matching registered metadata, source/build/browser QA, create-only artifact storage, safe activation/readback and cache invalidation. Adding a directory does not publish it automatically. Published version artifacts must not be overwritten.

No existing template design, instantiation flow, AI edit pipeline or project ownership boundary is changed by this foundation.
