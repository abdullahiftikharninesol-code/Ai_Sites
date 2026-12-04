# GetChatly: approved 24-template draft catalog

All packages are isolated here. Nothing in this directory registers, activates,
publishes or deploys a template. `catalog.json` is the approved name/key/category
inventory. Existing selected keys are retained and their source versions are
incremented; new keys are stable, descriptive category-prefixed identifiers.

The original eight `templates/` packages and both original pilot draft folders
remain unchanged. The legacy `templates/restaurant` key is preserved outside this
approved lineup; Corner has the explicitly new key `restaurant-corner`. Decide
how that legacy listing appears during a later authorized catalog rollout.

## Packages and visual identities

Paths below are relative to this directory. Each includes a React/Vite package,
lockfile, draft `site-template.json`, validated `template-assets.json`, local
fonts, notices, source and functional demonstration flows.

| Category | Template / path | Identity and working interactions |
|---|---|---|
| SaaS | [Northstar](modern-saas/) | Space Grotesk, clear blue grid, split dashboard hero, product sections and pricing FAQ |
| SaaS | [Vector](saas-vector/) | Plex Mono/Sans, ink and lime, left rail, centered node graph, workflow builder and JSON export |
| Agency | [Forma Studio](creative-agency/) | Manrope/Hanken, warm paper and rust, compact masthead, studio collage and case-study rows |
| Agency | [Kinetic](agency-kinetic/) | Syne, vermilion and butter, bottom navigation dock, poster typography, staggered work archive and keyboard gallery |
| Portfolio | [Monograph](personal-portfolio/) | Baskerville/Hanken, paper and oxblood, hairline index navigation, large editorial type and personal project narrative |
| Portfolio | [Lightbox](portfolio-lightbox/) | Oswald/DM Mono, charcoal and citron, floating pill nav, landscape gallery and caption-led masonry |
| Business | [Meridian](corporate-business/) | DM Serif Display/Sans, navy and brass, editorial masthead, offset proposition and architectural context band |
| Business | [Groundwork](business-groundwork/) | Plex Sans/Mono, concrete and yellow, utility masthead, blueprint hero, process accordion and scope estimator |
| Ecommerce | [Atelier](ecommerce-store/) | Bodoni/Manrope, cream and terracotta, centered shop identity, staggered object shelf, per-product routes, finishes and persistent bag |
| Ecommerce | [Pantry](ecommerce-pantry/) | Bricolage/DM Sans, forest and apricot, market navigation, ingredient still life, product search and persistent basket |
| Restaurant | [Maison](restaurant-maison/) | Cormorant/Hanken, noir and champagne, centered split nav, immersive illustrated dish hero, menus and multistep reservation preview |
| Restaurant | [Corner](restaurant-corner/) | Fraunces/Hanken, parchment and ember, dining poster and asymmetrical hearth band, actual meal-tab contents and local reservation form |
| Real estate | [Estate](real-estate/) | Outfit/DM Sans, forest and bronze, architectural panorama, editorial property grid, combined filters, individual property routes and story dialogs |
| Real estate | [Urban Lettings](real-estate-urban-lettings/) | Albert Sans/Space Grotesk, cobalt and white, search-first hero, framed city drawings, rental search and saved shortlist |
| Healthcare | [Brightside Dental](healthcare-brightside-dental/) | Original rounded dental identity, teal/coral, arched interior illustration, treatment tabs, price information and appointment wizard |
| Healthcare | [Care Collective](healthcare-clinic/) | DM Sans/Atkinson, gentle mint and forest, care-finder hub, service pathway ribbon, clinician/service dialogs and local inquiry |
| Beauty & wellness | [Lumen Spa](beauty-wellness-lumen-spa/) | Newsreader/Manrope, sage, quiet centered navigation, botanical triptych, ritual rows and booking preview |
| Beauty & wellness | [Studio Glow](beauty-wellness-studio-glow/) | Syne/Albert Sans, lilac and peach, right rail, oversized type and tilted mirror, offset salon menu and booking preview |
| Education | [Academy](education-academy/) | Sora/Plex Sans, ink and yellow, learning sidebar, course workbench and persistent lesson progress |
| Education | [Ivy School](education-ivy-school/) | Baskerville/Albert Sans, burgundy and parchment, crest masthead, campus panorama, school-life columns and admissions wizard |
| Travel & hospitality | [Wayfarer](travel-wayfarer/) | Fraunces/Albert Sans, terracotta and sand, route-map hero with journal card, alternating travel stories and reorderable itinerary |
| Travel & hospitality | [Harbor House](travel-harbor-house/) | Cormorant/DM Sans, nautical navy/ivory, wide house masthead, coastal panorama, room splits and validated stay estimate |
| Events | [Summit](events-summit/) | Oswald/Space Grotesk, violet and acid green, orbital poster, program timeline, stable saved agenda and ticket preview |
| Events | [Celebrate](events-celebrate/) | Bodoni/Manrope, blush and berry, invitation navigation, framed floral hero, weekend story panels and RSVP wizard |

## Category-pair design review

Eight characteristics were compared: typography, palette, navigation, hero
composition, grids, image treatment, section structure and interactions. These
are design-review observations, not an automated aesthetic score.

| Pair | Characteristics that differ |
|---|---|
| Northstar / Vector | All eight: dashboard/card system versus rail/node-graph workflow system |
| Forma / Kinetic | All eight: restrained studio collage versus docked, oversized campaign poster and archive |
| Monograph / Lightbox | All eight: personal typographic essay versus dark photographic-style illustrated collection |
| Meridian / Groundwork | Typography, palette, hero, grids, imagery, sections, interactions; both retain a practical horizontal desktop masthead |
| Atelier / Pantry | Typography, palette, hero, grids, imagery, sections, interaction emphasis; both use conventional shop navigation |
| Maison / Corner | Typography, palette, hero, grids, imagery, sections, interactions; centered restaurant identity is shared |
| Estate / Urban Lettings | Typography, palette, hero, grids, imagery, sections, interactions; both retain horizontal primary navigation |
| Brightside / Care Collective | Typography, palette, hero, grids, imagery, sections, interactions; both use a clinical information masthead |
| Lumen / Studio Glow | Typography, palette, navigation, hero, grids, imagery, sections; both provide a safe booking preview |
| Academy / Ivy | All eight: practical learning workspace versus family-oriented collegiate presentation |
| Wayfarer / Harbor | Typography, palette, hero, grids, imagery, sections, interactions; horizontal hospitality navigation is shared |
| Summit / Celebrate | Typography, palette, hero, grids, imagery, sections, interactions; both retain accessible event navigation |

## Assets and behavior

New graphics are original, distributable SVG artwork, not stock or AI photography.
The two pilot **copies** replace 39 watermarked placeholder images with original
illustrations; their original folders are unchanged. Local font files retain
their original names and bundled OFL/copyright notices. Every public image/font
is covered by its package's licensing sidecar. Additional acquisition hashes
and source package provenance are in `.validation/font-provenance.json`.

Forms validate and prepare an explicitly local preview. Carts, shortlists,
lesson progress and itineraries store only bounded local IDs/counts. Form names,
email addresses and messages are not persisted. There is no live checkout,
booking inventory, email delivery, accreditation or medical service. Customers
must connect their own approved integrations and replace fictional content.

Authored responsive guards prevent the existing generic edit autofix from
flattening intentional tablet grids on a title-only edit. Original application
editing, snapshots, billing and publication services were not changed.

## Validation and local use

See [VALIDATION.md](VALIDATION.md) for results, limitations, artifacts and exact
commands. Browser scripts, the no-environment-file guard and a local preview
helper are retained in `.validation/`. This hidden directory is excluded from
the existing catalog directory discovery. It is not a template package.

From `D:\Abdullah\Sites`, preview any approved key with:

```powershell
. D:\CodexTemp\tools\Use-GetChatlyStorage.ps1
$env:NODE_OPTIONS='--require=D:\Abdullah\Sites\template-drafts\catalog-24\.validation\block-env.cjs'
node template-drafts/catalog-24/.validation/preview.mjs saas-vector
```

Open the printed local URL. Use Ctrl+C to stop. Builds and browser evidence stay
on D:. No registration, database connection, API generation or deployment is
part of these commands.
