# Papago Vans — Build Configurator

A wizard that lets prospects configure a custom Mercedes-Benz Sprinter camper
conversion, see a running price, and request a Build Sheet.

**Live:** https://build.papagovans.com
**Company:** Papago Vans, camper van conversions, Mesa AZ

> This README is the single source of truth for the project. `AGENTS.md` and
> `CLAUDE.md` both point here so the three cannot drift apart. Any AI assistant
> or developer can be handed this file and get fully up to speed.

---

## Quickstart

```bash
git clone https://github.com/papagovans/build.git
cd build
npm install
vercel env pull .env.local --environment=preview --scope papago
npm run dev          # storefront localhost:3000, admin localhost:3000/admin
```

```bash
npm run build        # production build + typecheck
npm run lint
npm run seed                 # load the catalog into an empty database
npm run backup               # snapshot the database to ./backups
```

**This needs a database now.** The catalog lives in Payload on Neon Postgres,
so `.env.local` must carry a connection string plus `PAYLOAD_SECRET` and
`BLOB_READ_WRITE_TOKEN`.

The Neon variables are **Secret type in Vercel and will not come down over the
CLI**. `vercel env pull` writes `[SENSITIVE]` placeholders for them. Copy the
real block once from Vercel → Storage → `papago-build` → the `.env.local`
snippet. `PAYLOAD_SECRET` and `BLOB_READ_WRITE_TOKEN` do pull normally.

The project is **ESM** (`"type": "module"`). Payload's config uses
`import.meta.url`, and its CLI cannot load the config under CommonJS.

---

## Current status

Phase 1 **mockup**, built so Papago ownership can visualize the system.
Not customer-facing yet.

| Working | Not built yet |
|---|---|
| 5-stage wizard, van length first | Email adapter (writes to console today) |
| Pricing engine | |
| Compatibility rules engine | Real catalog data and pricing |
| **HubSpot lead submission** | |
| 49 product thumbnails + lightbox | |
| 3D layout model, rotatable | Generated DB migrations (dev uses push) |
| Name/email capture + personalization | |
| **Build Sheet PDF** | |
| **Payload admin at `/admin`, catalog in Postgres** | |

### Known placeholders

- **The included list is real; its gaps are marked.** Phase 1 (owner,
  2026-09-28) loaded the El Capitan 170 + 144 pricing sheet through
  `scripts/phase1-catalog.ts`. Brands and models come from that sheet or
  Papago's own site. Where neither names one (solar panels, awning, water
  heater, microwave and others) the field is blank for the shop to fill in
  `/admin`. Do not guess model numbers. 55 of the 56 parts have a photo:
  branded ones from each maker's own site, installed ones (KC lights, Lost
  Saguaro carrier, cabinets, windows) cropped from Papago's own builds, and
  five generic ones (GFCI, tank monitor, grey tank, extinguisher, CO/smoke)
  as representative maker shots until the shop confirms brands
  (`scripts/phase1-photos.ts`, sources in `assets/products/`). The AMP
  PowerStep has none: AMP only photographs pickups.
- **`npm run seed` is now legacy.** It still loads the old placeholder catalog
  (five plans, three trim tiers, 49 products) and would put it back. Use
  `scripts/phase1-catalog.ts` instead.
- **Systems.** What's Included shows 12 systems (Solar & Power, Galley
  Kitchen, Cabinets & Storage and so on) as single cards; a system's drawer
  lists every part with its photo, brand, model and the two short
  descriptions. A system is a product; its parts point at it with **Part of**
  in the admin, so staff can regroup without code. The PDF prints each system
  with its parts under it.
- **Four floor plans:** El Capitan, Zion, Olympus and McKinley (renamed from
  Mammoth; its slug is still `mammoth` so saved links keep working). Rainier
  was deleted as a duplicate. They carry SketchUp Builds 1 to 4 in that order;
  El Capitan is confirmed as Build 1.
- **Van pictures are the makers' own configurator renders.** Sprinter from
  Mercedes (`assets.mbvans.com`), ProMaster from Ram's image server
  (`ramtrucks.com/mediaserver/iris`, 2026_VF, paint PW7 white, body VF2L13 for
  the 136" high roof and VF2L16 for the 159" high roof, pov=fronthero,
  bkgnd=transparent). Each sits on the same 903x576 transparent frame. The
  Transit has none yet: Ford's configurator only serves its high-roof codes
  after a ZIP code is entered. Papago is a dealer for all three.

### Prices come from the master pricing workbook

The single source of truth for every advertised price is
`papago-master-pricing.xlsx` in Dropbox (`Team Papago Dropbox/Jerry Suhrstedt/Papago/van build pricing/`,
owner 2026-10-30): chassis, included options, upgrades, the Sprinter 170
layout pieces (Beds, Living, Kitchen tabs) and the four packages, each at cost
plus markup.

**Base options are products, not parts** (owner, 2026-11-02). The Base
Options tab is what a buyer sees: 35 products in seven categories
(Electricity, Plumbing, Heating/Cooling, Kitchen, Aesthetic, Storage, Misc),
each one photo and two lines, no brand or model number. The Base Parts tab
holds the costed parts with their brands, each tagged with its product, and a
product's cost and retail are the sum of its parts. Support parts nobody
shops for (wiring, pump, fusing) ride inside the product they serve, so the
margin stays honest. An upgrade's **Replaces** names a part, and the buyer
pays the difference over that part alone; the site sees it as replacing the
part's product.

**To change prices:** edit the workbook, then go to
**build.papagovans.com/pricing** (admin login), upload it, read what changes,
and click Publish. The builder and the package pages use the new prices within
30 seconds. No deploy. Every publish is kept, newest live
(`pricing/versions/` in the Blob store, `lib/pricing-store.ts`).

Only retail prices are published. `lib/workbook.ts` reads costs, hours and
markup to work out each retail price, then drops them: the published file is
public, and this repo is public.

`lib/pricing-data.json` is the copy the builder ships with and falls back to
when nothing is published or the store is unreachable. Refresh it with
`npm run import-pricing -- "<path to the workbook>"`; same reader.

The prices reach the code as `catalog.pricing`: `lib/chassis.ts` sets the van
prices and adds each make's extended body (Sprinter 170, Transit 148,
ProMaster 159) borrowing the regular van's picture; the included-options retail
goes in as every floor plan's base price and each long van's price delta, so
`priceBuild()` is unchanged. A Sprinter 144 starts at van + included options.
`scripts/check-pricing.ts` still tests the engine against the old hardcoded
catalog, which is why it keeps printing $237,000.

### Packages

`/packages` offers the two ways in: build from scratch, or start from one of
the four packages (McKinley, Zion, Olympus, El Capitan). Each package has its
own page (`/packages/<slug>`) with two buttons: **Build as Is** opens its
Build Sheet (`/packages/<slug>/build-sheet`), every line priced, and
**Customize** opens the builder with the package in it. A package is just a
build state (van, AWD, upgrades, and a layout code on a Sprinter 170), so
Customize is an ordinary `?b=` link. Contents and prices come from the
workbook's Packages tab and its package columns (`lib/packages.ts`).

Layout choices cost money too (owner, 2026-10-30): a shower, a lift bed over
the dinette, a tall fridge. The workbook's Beds, Living and Kitchen tabs price
each Sprinter 170 piece as what it adds over the standard pick in its slot
(standard = $0, its cost already in the included options). The importer copies
those into `pricing-data.json` (`layout`), each choice in the builder shows
"+$X" or "Included", `priceBuild()` adds the layout to the conversion, and the
Build Sheet shows it as "Layout choices". Package layout codes are built from
the package ticks on those tabs. On the 170 the shower, microwave and cutting
board are layout pieces, so the matching upgrades (PL21, KT21, KT23) are for
vans built from a floor plan.

The builder's Upgrades step lists the workbook's upgrades (`lib/upgrades.ts`),
grouped by category and filtered to the van's make, each at what the buyer pays
on top. Ids are the workbook codes (`EL21`, `VO01` for Sprinter AWD).

The van's own options are on the Your Van step instead (owner, 2026-11-02):
under the chosen length, 2WD or AWD (`VO01`, `VO02`, the `DRIVETRAIN` set in
`Configurator.tsx`), then the maker's factory options, each at the maker's
price from the Chassis tab's Van Options table (`VO03` to `VO10`, Sprinter
only so far). They are still options in `build.selected`, so pricing, `?b=`
and a change of make treat them like any upgrade.

**Phase 1 (owner, 2026-12-14): Sprinter 170 only.** SketchUp drawings exist
only for the 170, so the Your Van step offers the Sprinter 170 and 170
Extended (`PHASE1_VANS` in `Configurator.tsx`) and only 2WD or AWD. AWD shows
its whole step up ($9,670), since it pulls in the High Output engine. The
other vans and factory options stay in the workbook and catalog, so saved
links and the 144 packages still open; they are just not offered.

### The modular build (Sprinter 170)

The Sprinter 170 is built piece by piece instead of from a floor plan
(owner, 2026-10-26). Every piece has a code from the team's system
(`S170-LRSH02` is living room 2 of the two that go with a shower; the full list is in
`lib/modules.ts` and claude.ai/artifact/YX4sDowV5Siyscyhn7sTSS), and a whole
van is one build code: `BD01-BC02-SHY-LRSH02-PI01-PU01+SC01+SS01`, pick-one
pieces joined by `-`, each yes add-on by `+`. That code is the `?b=` link's
sixth field, the Build Code in the header, the Build Sheet's subtitle, and
what HubSpot gets in `papago_floor_plan` for these vans.

The steps: **Bed** (one of five beds with mountain names, always with "The":
BD01 The Pyrenees, BD02 The Andes, BD03 The Kaibab, BD04 The Basecamp, BD05
The Everest; owner, 2026-12-14. Then a bed cap, which only the two fixed beds,
Pyrenees and Andes, have), **Driver Side** (shower `SHY` or no shower `SHN`,
then a living room that goes with it: `LRSH01`/`LRSH02` with a shower,
`LRNSH01`/`LRNSH02` without. SHY takes LRSH, SHN takes LRNSH, and the code
alone says so; no colour tags. A bare `LR01` is reserved for a living room
that fits either), **Passenger Side** (the kitchenette insert and
the uppers, with or without microwave; the kitchenette and fold-out table are
standard), **Extras** (yes-or-no add-ons: reading lights, soft cabinets,
garage slide-out, bed windows `WN01`, stove top, cutting board, the overhead
shelf `OHS1` over the cab seats, and the Pop-Top `PT01`). Floor Plan and
Layout are skipped; the van quietly takes the first floor plan only because
that is where the conversion price lives, and every plan costs the same.
Layout prices come from the workbook's Beds, Living and Kitchen tabs; a code
it does not list yet (the new ones) is $0.

**Each bed offers only the pieces drawn for it** (`beds` on each piece in
`lib/modules.ts`). Some pieces come in a size per bed: the counter is PK01 on
the Pyrenees, PK02 (short) on the Kaibab and PK03 on the other three, and the
inserts and uppers follow their counter. Buyers see the same name; the code
says which size. Changing the bed drops any pick the new bed has no room for.

The models come from one SketchUp master, `Interior Floor Plans Website
Builder (Master File) v4` (in `Team Papago Dropbox/Jerry Suhrstedt/Papago/
Van Builder App/sketchup-drawings/2027 Floor Plans/`): five sheets, one per
bed, each the van and its bed, then rows for the driver side, passenger side
and extras. Hide the **Labels** tag, export the whole file as one .glb into
`floor-plan-exports/` (gitignored: 70 MB), then:

```bash
npm run modular-models -- "floor-plan-exports/<Master File> v4.glb" public/models
npm run check-alignment -- "floor-plan-exports/<Master File> v4.glb"
```

The first writes `public/models/sprinter-170-BD01.glb` to `-BD05.glb`. Each
piece is a SketchUp component whose Definition is named code first
(`PI01-Drawers`; the code is everything before the first dash or space) with
the customer description in its Description.

**SketchUp decides where every piece goes; the code never does** (owner,
2026-12-22). Each sheet marks the van with a reference circle, and each piece
with its own copy of that circle. Lay the piece's circle on the van's and the
piece is installed. The circles sit on the hidden Labels tag, which still
exports their positions. So to move a piece on the site, move it relative to
its circle in SketchUp and re-export. A new piece needs its own circle, level
with the others in its row; circles and pieces pair up left to right, and the
script stops if they do not pair. `check-alignment` then measures the finished
files against the drawing and fails on anything more than 1 mm out (last run:
106 pieces, worst 0.05 mm).

Each piece gets `<code>-in` (drops in from above and settles) and
`<code>-out`, and the viewer runs several at once, so changing one choice only
moves that piece.

**The exterior** (owner, 2026-12-22). The 3D view has three settings:
Exterior, See-Through (the van as a faint shell around the build) and
Interior. Your Van and Your Info open on Exterior, Bed onward on Interior. The
shell is its own file, loaded once and shared by all five beds
(`components/van-shell.ts`), made from the exterior drawing with:

```bash
npm run exterior-model -- "floor-plan-exports/Van Exterior 12-22-2026.glb" public/models/sprinter-170-exterior.glb
```

**Exterior Color** (owner, 2026-12-22) sits on Your Van, under the drivetrain:
the 22 factory paints on Mercedes' US configurator for the 2027 Sprinter Cargo
Van, in its three tiers (`VAN_PAINT` in `lib/catalog.ts`). It is an ordinary
colour group, so it rides in `?b=` and prints on the Build Sheet. All $0 for
now; Mercedes' own upcharges ($776 and $1,231) are in the comment there and
need workbook rows when prices return. The exterior view has its own colour
grade, because the interior's crushed dark paint to black. The bed window
flares always take the van's colour (`paintFlares()`).

**The light** (owner, 2026-12-22) comes from the viewer's upper left and casts
real shadows, inside and out: `addLight()` in `components/van-shell.ts`, with
its brightness in `INSIDE` and `OUTSIDE` above it. It follows the camera, so
the side of the van facing you is always the lit one.

The rack and the wheels float in and out like the interior pieces (`float()`
in `van-shell.ts`), on the same timing.

It is lined up on the wheel wells and the centre line. Its height (`UP` in
`scripts/exterior-model.ts`) is a judgement, because no drawing has the shell
and the interior together. The Safari rack follows upgrade `RF22`; the
all-terrain tires are a preview only, with no upgrade in the workbook.

**Moving parts** (owner, 2026-12-15). The converter also rigs what a buyer
can work: the fold-out table and the board below the counter flip up, the
electrical cabinet door opens (drawn open in SketchUp, rested closed here),
the Andes' storage lids lift, the Everest bed and table come down, and the
Basecamp table drops with two cushions laid over it. Each gets `<id>-open`
and `<id>-close` clips, and its dot's path goes into `lib/model-actions.json`,
which the viewer reads. They are found by shape and material (`rig()` in the
script), so re-export and rerun; nothing is measured by hand.

### Making a 3D model

Export from SketchUp as `.glb` (the SimLab exporter), delete any placeholder
boxes first, then:

```bash
npm run van-model -- "<export>.glb" build.glb
```

Then in `/admin`, open the floor plan and upload `build.glb` as its **3D
model**. The floor plan card and the Layout step pick it up immediately. A
plan with no model shows the shared `public/models/floor-plan.glb`.

The script also maps where a person can stand, for the Layout step's walk
through, and stores that map inside the file: the floor minus anything
standing on it between knee and head height, kept a shoulder's width from
cabinets. The walk starts on the aisle's longest straight run, 40 cm back
from the cab. Because the map travels in the model, swapping the model in the
admin swaps the walk-through with it; nothing is measured by hand. A model
made before the map existed simply shows no Walk inside button.

The raw export renders flat and washed out. The script fixes the exporter's
colour-space mistake, gives each material a real finish from its name (wood
matte, steel metallic), deepens the colours, and compresses about 50 MB down
to under 3 MB. Name materials plainly in SketchUp ("Oak", "Brushed Steel")
and they come out right. It also lays a teal bedspread over any mattress
whose material is named "Bedding". The lighting is `public/models/studio.hdr`, drawn by
`scripts/studio-light.py`.

It also closes the cutaway with a Sprinter interior: an arched headliner that
holds full height to the front seats and then falls away over the cab to the
windscreen header, and the sliding-door side wall with a tinted window band.
The cab drop is a smoothstep, because the real roof leaves the box level,
curves down, and meets the header almost flat again; a straight ramp creases
at both ends. It lands at 1.40 m above the finished floor, the Sprinter's own
header height, since the model carries no cab shell to align to: no pillars,
no windscreen frame, only the seats.

Two roof units hang off the headliner: the fan over the galley and a second
opening over the bed, on the crown and clear of the roof rails the model draws
at z -0.83 and -1.76. They are drawn flush rather than cut through the liner,
which is a sheet, and the frame is a ring rather than a square: drawn as a
square it sat under the lid and hid it, because the lower of two stacked
single-sided panels is the one you see from below. The van is drawn with no roof and that side cut away so it
reads from outside, which is right until somebody walks inside and sees page
background where the roof should be.

Every shell panel is **single sided with its normal pointing into the cabin**,
so both readings work: from outside the camera meets the back face and it is
culled, leaving the cutaway exactly as drawn; from inside the van is enclosed.
Two things follow from that and are easy to undo by accident:

- **`--palette false` is not optional.** The optimize pass merges flat-colour
  materials into one palette texture and the merge does not carry
  `doubleSided` across, which silently turned the van into a closed box in the
  overview. It also renames every material, so the output cannot be inspected.
- **The shell numbers are measured to Build 1**, like the site component's
  `FEATURES` and `WALK`. A different floor plan needs them re-measured.
- **Product photos are retailer/manufacturer images used as mockup placeholders.
  They are not licensed for public launch.** Replace with owned, licensed, or
  supplier-provided imagery before going customer-facing.

  Four of them named one brand and pictured another: both Epoch batteries
  carried Victron photos, the 100A DC-DC carried a 20A Orion-Tr, and the
  Nomadic A2 awning carried a Fiamma F45S. All four are the right part now.
  The batteries and the 100A charger are the real unit tiled to its count,
  since both upgrades buy more of the same thing and Victron makes no single
  100A DC-DC. Thumbnails are 800x600: the option card crops to 4:3 with
  object-cover, so anything wider has to be letterboxed rather than cropped.

  About forty of the fifty-three products name no manufacturer at all
  ("Diesel Air Heater", "On-Demand Water Heater"). Those need Papago's real
  spec sheet. Do not invent model numbers for them.
- **The three van length renders come from Mercedes' own configurator**
  (`assets.mbvans.com`), cropped to a shared frame. Ownership confirmed these
  are cleared for use as a Mercedes-Benz reseller. Render codes are in the
  comment on `VAN_LENGTHS` in `lib/catalog.ts` so the set can be rebuilt or
  extended later.

---

## How the product works

```
Phase 1 (owner, 2026-09-28), streamlined:
  → Your Van          Sprinter 144/170, Transit 148, ProMaster 136/159, all high roof
  → Your Info         name, email, phone
  → Bed              every van, built piece by piece in one 3D view (owner,
  → Driver Side        2026-10-30: no floor plan picker): bed and bed cap; shower or
  → Passenger Side     not, then a living room that fits; kitchenette insert and
  → Extras             uppers; yes-or-no extras. Only the Sprinter 170 is drawn, so
                       the other vans show it in 3D as a stand-in
  → What's Included   every included item by system; a card opens the drawer
                      with brand, model, What it is, Why you need it
  → Upgrades          every Exterior item as an optional add-on, placeholder
                      prices (lib/upgrades.ts; owner, 2026-10-26)
  → Build Sheet       van line + conversion line, itemized PDF
```

No extended bodies on any make, each maker's real wheelbase, and high roof only.
The Transit comes in one length: Ford builds its 130" wheelbase only as a low
roof, so the owner dropped it (2026-09-29). Trim packages,
colours and upgrades are off for now: the admin still has the colour groups,
`StepPackage`, `StepColors` and `StepOptions` are kept unused in the wizard,
and the pricing engine below still supports all of it for when they return.

**The customer-facing term is "trim package," never "package" alone.** Plain
"package" reads as a bolt-on bundle in this industry, and the catalog already
ships products literally named that way (Premium Insulation Package,
All-Terrain Wheels and Tires Package). Code identifiers stay `package` /
`packageId` / `BuildPackage`, which is correct shorthand for the full term.

### Pricing model

Three option types that behave differently. This distinction is the core of the
engine — do not flatten it into a generic list.

| Type | Behavior | Price |
|---|---|---|
| `included` | Ships with the build | `0`, display only |
| `upgrade` | **Replaces** an included item (via `replaces`) | the **delta** |
| `addon` | Purely additive | the **full** amount |

```
total = vanLength.vanPrice          the van: Sprinter $75,000, Transit $57,000, ProMaster $56,000
      + floorPlan.basePrice          the conversion on a short van, $162,000
      + vanLength.priceDelta        0 on a short van, +$8,000 on a long one
      + package.priceDelta           (none in Phase 1)
      + Σ(selected upgrade deltas)   (none in Phase 1)
      + Σ(selected addon prices)     (none in Phase 1)
```

A fourth thing, **colour choices**, lives alongside the options. The Finishes
step carries four colour groups (flooring, walls, cabinets, countertop), each
a required pick-exactly-one swatch set. **All 16 choices are $0 today**, but
every choice keeps a `price` field that already flows through `priceBuild()`,
the Build Sheet, and the `?b=` URL, so a premium finish can carry an upcharge
later with no schema change.

**Phase 1 pricing (owner, 2026-09-28): the van plus the conversion.** Buyers
buy the van from a dealer, so the van is its own line at a typical dealer price
of $75,000 for the Sprinter, $57,000 for the Transit and $56,000 for the
ProMaster (owner, 2026-09-29), the same for both lengths of a make. The conversion is the pricing
sheet's: $162,000 on a short van, $170,000 on a long one, the same on all four
floor plans. So a Sprinter is $237,000 short or $245,000 long, a Transit 148
$227,000, and a ProMaster $218,000 short or $226,000 long.

This replaced the earlier "$180,000, van included" base. **The marketing site
still quotes $180,000 including the van** on stage.papagovans.com; that is the
owner's call to bring into line, not this app's.

Included items can be limited to one van size (`sizes` on a product): the long
van gets 400W solar, hydronic hot water and five overhead cabinets; the short
one 200W solar, a 4-gallon electric water heater and three.

### Compatibility rules

`toggleOption()` in `lib/pricing.ts` enforces all of the following. Changing it
without preserving these will produce invalid, unbuildable configurations:

- `requires` — selecting an option pulls its dependencies in
  (selecting the winch auto-adds the bumper)
- **deselect cascades** — dropping the bumper also drops the winch, so you can
  never own a winch with nothing to mount it to
- `conflictsWith` — mutually exclusive options (indoor vs. exterior shower)
- two upgrades sharing the same `replaces` target are implicitly exclusive
- `availableFor` — per-floor-plan fit rules; switching plans clears selections
  that no longer fit

---

## Architecture

```
app/
  globals.css          brand tokens (Tailwind v4 @theme)
  (frontend)/          the storefront
    layout.tsx         fonts (Prompt), metadata
    page.tsx           loads the catalog, renders <Configurator />
    api/build-sheet/   POST -> the Build Sheet PDF
  (payload)/           the admin, its own root layout
    admin/             Payload UI at /admin
    api/               Payload REST + GraphQL
components/
  Configurator.tsx     the whole wizard: steps, state, lightbox
lib/
  catalog.ts           types, catalog helpers, HARDCODED_CATALOG (seed only)
  cms.ts               loads the live catalog out of Payload
  pricing.ts           pricing + rules engine + URL state + customer type
  build-sheet.tsx      the PDF document
  db-backup.ts         logical dump and restore for the Neon database
payload.config.ts      7 collections, fit-rule guards, storage adapter
scripts/seed.ts        loads HARDCODED_CATALOG into an empty database
scripts/backup.ts      snapshots the database to a gzipped JSON file
scripts/restore.ts     loads a snapshot back, replacing everything
public/                original art, now also the seed's image source
```

**There is deliberately no `app/layout.tsx`.** Route groups cannot escape a
root layout, so the admin can only own its own `<html>` if none exists above
it. Both groups carry their own root layout. Do not add one.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 ·
Payload 3 · Neon Postgres · Vercel Blob · deployed on Vercel.

### Decisions worth not re-litigating

**No database for build state.** A buyer's configuration encodes into the `?b=`
URL parameter, so builds stay shareable and resumable with no persistence. A
fully loaded 16-option build is ~318 characters. The catalog moving to Postgres
did not change this and must not. Add a table for build state only when
abandoned-build analytics are actually needed.

**Customer PII stays out of the URL.** Name and email live in `localStorage`
only. The `?b=` param is designed to be shared, so PII must never ride along.

**Slugs are the ids, everywhere.** Every catalog row carries a `slug` holding
the id the hardcoded catalog used (`elec-solar-600`, `el-capitan`). Payload's
numeric primary keys never leave `lib/cms.ts`. Two reasons: `?b=` links encode
those ids and would all break, and the seed matches on slug, which is what
makes it re-runnable instead of duplicating the catalog.

**Products are one shared library.** Trim packages point at products; they do
not own them. The same inverter appears in several packages across five plans
as a single row, so a price change lands everywhere at once. Never let the
admin create a product *inside* a package: that is how fifteen copies of one
inverter end up with four different prices.

**The catalog is read through Payload's Local API, not REST.** `lib/cms.ts`
runs in-process, so there is no HTTP hop and the catalog collections stay
closed to anonymous reads. `media` is the single exception, because a browser
fetches those files directly.

**Payload chosen over Sanity.** The catalog is relational: products reference
other products through `requires`, `conflictsWith` and `replaces`. Payload
gives real foreign keys and an admin generated from the schema, and it runs
inside this same Next app, so a schema change and an app change ship in one
commit. The tradeoff accepted was adding a database.

**Six categories, shaped like systems.** There were nine, and they were shaped
like places in the van: Kitchen, Storage, Seating, Miscellaneous. A buyer then
has to guess which drawer a thing lives in, and the guesses were bad. A blackout
blind was Miscellaneous. A roof fan was Heating/Cooling. Papago's live site
still files winches and light bars under *Electricity*.

The six are systems instead, which is how the shop quotes and how an owner
thinks once they are living in it. Interior is the largest at 18 products,
because it absorbed Kitchen, Storage, Seating and Miscellaneous. Split it again
only if buyers say that step feels long, not because 18 looks like a big number.

Finishes survives as a category because the four colour groups hang off it.
Chassis is not one: van length is step one of the wizard, ahead of all of this.

---

## Administering the catalog

Staff sign in at **`/admin`** and work down one level at a time. Nothing here
needs code.

```
Vans             make, wheelbase, van price, what a long van adds to the
                 conversion, picture, order
Floor Plans      name, tagline, conversion price, 3D model, gallery views,
                 spec lines (sleeps, shower, bed)
Products         every included item: name, category, photo, manufacturer,
                 model, What it is, Why you need it, van sizes, Part of
Categories       the five systems sections of What's Included, and their order
Media            every uploaded image
3D Models        the .glb files the floor plans show
Trim Packages    not used in Phase 1
Colour Groups    not used in Phase 1
```

**Common jobs, Phase 1:**

- **Change a price.** The van: Vans → the van → Van price. The conversion:
  Floor Plans → Base price (short van); Vans → Price delta for what a long van
  adds.
- **Add or fix an item.** Products → Create new, or open one. Fill in the
  photo, manufacturer, model and the two drawer paragraphs. Leave Van sizes
  empty unless it only comes on the short or the long van.
- **Put an item in a system,** or move it: set **Part of** to the system.
  Clear it to make the item its own card. A system is just a product that
  others point at; create a new one the same way.
- Everything shows on build.papagovans.com the moment it is saved.

**Selectable** is the tickbox that decides whether a buyer is asked about a
product at all. Untick it and the product vanishes from its category step while
staying entirely real: it still prices, still reaches the Build Sheet, and still
appears in the what-is-included list of any trim package carrying it.

It exists because a buyer has no opinion about a 50A versus a 100A DC-DC
charger, and being asked is worse than not being asked. Those belong to the trim
package. Electrical went from three questions to one: the only thing left to
decide there is 400W or 600W of solar.

It is not a soft delete. An unticked product a package carries is as real as any
other, worth $8,180 on the Summit build today.

**Availability is ticked, not typed.** Two relationships decide what a buyer
is offered, and both render as checkbox lists rather than Payload's default
type-ahead select:

```
Floor Plans   → Van lengths    which chassis this plan is built on
Trim Packages → Floor plans    which plans this package is offered on
```

Leaving every box unticked means *all of them*, including any added later.
That is the safe default: a plan quietly missing from a chassis is a worse
failure than one offered too widely, and the shop sees the miss immediately.

Both use `components/admin/RelationshipCheckboxes.tsx`, one component
configured twice through `clientProps`. The stored value is an ordinary
relationship array, so nothing downstream knows the control is custom.

**Fit rules** are plain-English pickers on a product: requires these first,
cannot be combined with, replaces this included item, only fits these floor
plans. Payload refuses to save a contradiction: nothing may require, conflict
with or replace itself, only an upgrade may replace, and an included item must
be priced at 0.

**Images** are resized on upload to a 400px thumbnail and an 800px lightbox
copy, so a phone photo straight from the shop is fine.

Edits appear on the storefront immediately. The page renders per request
(`export const dynamic = "force-dynamic"`), which is a handful of small
queries against Neon in the same region. If that ever costs anything, cache it
under a tag and revalidate from a Payload `afterChange` hook rather than going
back to build-time data.

### Reseeding

`npm run seed` is safe to re-run: it matches on slug, so it updates
in place and re-uploads nothing. Run it after editing `HARDCODED_CATALOG` in
`lib/catalog.ts`, or to fill a fresh database.

It runs under `tsx` rather than `payload run`, because that runner exits
without awaiting the script and the seed silently does nothing.

---

## Backing up the catalog

Two layers, because they fail differently.

**Layer 1: Neon's point-in-time restore.** Free, automatic, nothing to run.
It rewinds the database to any moment inside the retention window, which is
the right tool for "someone deleted a floor plan an hour ago." Check the
window in the Neon console under the project's **Settings → Storage →
History retention**, and raise it to whatever the plan allows before the shop
starts entering real data. It does not survive the Neon project itself being
deleted or the Vercel integration being removed, which is why there is a
layer 2.

**Layer 0: mirror everything to Dropbox.**

```bash
npm run backup:all
git clone "<vault>/papagovans-van-builder.git" papagovans-van-builder   # to restore
```

`scripts/backup-all.sh` mirrors all three Papago repos and snapshots the
database into `Team Papago Dropbox/Jerry Suhrstedt/Papago/repo-backups/`. A mirror is
a full bare clone, every branch and every commit, not a copy of the working
tree, so any of them restores with a plain `git clone`.

It refuses to run rather than half-finish if the 4TB drive is not mounted, and
it resolves the sibling repos from its own location rather than a hardcoded
path, so it survives `~/projects` being renamed.

**Two things it does not carry.** Uploaded media lives in Vercel Blob, so the
snapshot records filenames and URLs but not the files; restoring into a wiped
Blob store gives a catalog with dead image links. And `.env.local` is
deliberately excluded, because it holds the Neon string and the Blob token,
and Vercel is their real home.

**Layer 2: a file you hold.**

```bash
npm run backup                              # -> ./backups (gitignored)
BACKUP_DIR="/path/in/Dropbox" npm run backup
npm run restore -- backups/papago-catalog-<stamp>.json.gz
```

`npm run backup` only reads, so it is safe any time. It writes a gzipped
JSON snapshot of every table in the `public` schema, primary keys included;
the whole catalog is about 11 KB. **Set `BACKUP_DIR`** or the backup sits on
the same disk as everything else and protects against nothing.

`npm run restore` **replaces the entire database**. It prints which database
it is pointing at and how many rows it is about to destroy, then waits for
you to type `restore`. Pass `--yes` to skip that in a script. The whole thing
runs in one transaction, so a failure leaves the database exactly as it was.

Snapshots carry real pricing and the admin account's password hash, and this
repo is public, so `/backups` is gitignored. Keep them somewhere private.

**What a snapshot does not contain.** Product images live in Vercel Blob, not
Postgres; the snapshot records their filenames and URLs, so restoring into a
database whose Blob store was also wiped gives you a catalog with dead image
links. The `neon_auth` schema is skipped too: the Vercel integration creates
it, and this app does not use it, since Payload has its own `users`.

Live sessions, document locks and admin UI preferences are deliberately not
restored. Everyone signs in again after a restore.

### Verifying a backup

A snapshot nobody has restored is not a backup. The round trip has been run
against the dev database and is worth repeating after any schema change:

```bash
npm run backup
npm run restore -- backups/<the file you just wrote> --yes
```

Then check the row counts match, `/admin` and the storefront both load, and
a product image still returns 200 anonymously. Two things that specifically
broke during development and are now handled: `products.replaces_id` points
at another product, so those columns go in as null and are filled once every
row exists; and rows arrive with their original ids, so every identity
sequence is walked forward afterwards or the next admin save collides.

---

## Conventions

**Brand tokens** live in `app/globals.css` and follow the rebuilt website's
Hybrid direction, so the two read as one product rather than two that share a
logo:

| Token | Hex | |
|---|---|---|
| paper | `#FCFAF3` | the page |
| offwhite | `#F2EDE1` | surfaces |
| line | `#E6E0D2` | borders, warm not grey |
| navy | `#303C47` | headings, primary |
| gold | `#F4D969` | selection, primary action |
| steel | `#53687B` | secondary text |

**Inter for running text, Prompt for headings.** Prompt is a display face and
reads tight in paragraphs; Inter was drawn for them. Headlines are uppercase
via `.brand-heading`, which also applies Prompt.

`public/topo.webp` is the topographic contour wash, the same asset the website
carries, painted on `body::before` at about three percent contrast so it reads
as texture rather than pattern. It is `position: fixed` rather than
`background-attachment: fixed`, which iOS Safari has never handled well, and
`body` is transparent so the wash is not hidden behind it.

**Colors** (owner, 2026-12-21) is section 07, after Extras: Cabinetry,
Flooring, Countertops and Wall & Ceiling as round swatches. The colours are
placeholders in `COLOR_GROUPS` (`lib/catalog.ts`), all $0, loaded from code
rather than the admin until Papago settles the real set. Picks ride in `?b=`
and print on the Build Sheet. The 3D repaints by material name
(`COLOR_MATERIALS` in `Configurator.tsx`: `PV Cabinet Paint`, `PV Floor Wood`
and `flexx-wood-105`, `Natural Bamboo`); a wood keeps the model's grain, a
solid colour replaces it. The models have no walls or ceiling yet, so that
group reaches the Build Sheet only.

**One screen, the designer** (owner, 2026-12-21). Every step is a numbered
section of one sidebar beside the 3D van (`StepDesigner`): Your Van, Your
Info (the details form), Bed, Driver Side, Passenger Side, Extras, Equipment
and the Build Sheet (figures and the PDF download). The open section is the
wizard's step, so the camera, `?b=` and the gating work off `step` as before.
On a phone held upright the sidebar is a sheet along the bottom with a handle
to pull it up; turned on its side the phone gets the desktop layout, made
compact by the `short:` variant in `app/globals.css` (landscape, 520 px tall
or less). The old full pages for these steps are gone; `StepFloorPlan` and
`StepGallery` remain, unreached, for when floor plans return.

**Wizard steps** are constants at the top of `components/Configurator.tsx`.

They used to be partly computed: each category had its own step, so the length
of the wizard depended on how many categories existed. That meant six Next
clicks through screens most buyers did not care about. Categories are sections
on a single Options page now, with a jump nav, so a buyer sees the whole shape
of the decision and goes straight to the parts they have an opinion about.

Inserting a step means updating the constants and the Stepper's `labels` array
together. Never scatter magic numbers.

**Images:** optimize anything new to max 800px, webp. The full set of 49 product
images is under 1 MB. Always *look at* a sourced image before committing it —
two were rejected during sourcing, one carrying a competitor's logo and one a
mid-construction DIY shot.

---

## Deploying

Auto-deploys from `main`. To deploy manually:

```bash
vercel --prod --scope papago
```

**Two gotchas:**

1. The Vercel project is on the **personal `papago` scope**, not the SumoLab
   team. Vercel MCP tooling is scoped to SumoLab and will return 403 here. Use
   the CLI.
2. GitHub auto-deploy **has silently failed to fire at least once**. After
   pushing, confirm a new deployment appeared with `vercel ls --scope papago`
   and deploy manually if it did not.

---

## Services and accounts

Everything an operator needs access to:

| Service | Detail |
|---|---|
| **GitHub** | `github.com/papagovans/build` (repo is currently public) |
| **Vercel** | project `build`, personal scope `papago` |
| **Database** | Neon Postgres via the Vercel integration, store `papago-build`, region `us-east-1` to match the project's `iad1` |
| **Media** | Vercel Blob store `papago-build-media`, public access |
| **Admin** | Payload at `/admin`. Accounts are created in the app; the first-user screen is open until one exists, so never deploy an empty database |
| **DNS** | Cloudflare, zone `papagovans.com`, `build` CNAME → `cname.vercel-dns.com`, **DNS only / gray cloud** (proxy on breaks SSL) |
| **CRM** | HubSpot portal `43782575` (not yet wired to this app) |
| **Source art** | Original van renders in Dropbox: `SumoLab/Clients/Papago Vans/app build/` |

Sibling project: **`github.com/papagovans/web`** → `go.papagovans.com`, the
Astro landing page with Google Ads and Meta conversion tracking.

---

## Roadmap

**Phase 2, mostly done** — Build Sheet PDF, the Payload admin, and HubSpot
lead submission all ship. Remaining: an email adapter, generated migrations to
replace Drizzle push, and admin polish (drag-to-reorder, a preview link).

### Lead submission

Every Build Sheet request posts to a HubSpot **form**, not to the CRM API.
That keeps a private app token out of this repo, and it lets whoever owns the
form change its fields, notifications and follow-up without a deploy.

```bash
vercel env add HUBSPOT_PORTAL_ID --scope papago            # 43782575
vercel env add HUBSPOT_BUILD_STARTED_FORM_ID --scope papago
vercel env add HUBSPOT_BUILD_SHEET_FORM_ID --scope papago
```

**Two submissions, two forms.** One fires when a buyer hands over their
details at the start, before configuring anything; the other when they ask for
the Build Sheet. HubSpot matches on email, so the second updates the same
contact rather than creating a duplicate.

| | HubSpot form |
|---|---|
| Details submitted | `Van Builder Started` |
| Build Sheet requested | `Van Builder Completed` |

There is no lead source field. The form a contact arrived through already says
which it was, and the portal's own `lead_source` holds Meta campaign names on
thousands of contacts, so this app must never write it.

Started with no matching Completed is the signal worth chasing: someone who
began a van and walked away. That distinction is the whole reason it is two
forms rather than one submitted twice.

The early capture is deliberate and it has a cost: the pipeline fills with
half-built vans. The form they arrived through is what lets a salesperson tell a browser
from a buyer instead of working them all the same.

**No PDF is attached.** The completed submission carries `papago_build_link`
instead, which opens the live build in the configurator. Whoever picks up the
phone can change it and re-price on the call; a PDF is a photograph of a
decision. Attaching a real file would also need a private app token, which is
exactly what submitting to a form avoids.

Until both are set, `submitBuildSheetLead()` returns `"skipped"` and the Build
Sheet works exactly as before. It never throws: a customer who asked for their
Build Sheet gets it whether or not HubSpot is reachable.

Alongside the contact fields it sends the floor plan, the trim package, the
total, the option count, and **a link back to the exact build**, so whoever
picks up the phone can open what the customer configured rather than reading
it off a PDF. Those are contact properties in a "Van Builder" group, with these exact
internal names, or HubSpot drops them silently: `papago_van_length`,
`papago_floor_plan`, `papago_trim_package`, `papago_build_total` (number),
`papago_option_count` (number), `papago_build_link`.

```bash
npx tsx scripts/check-hubspot.ts    # asserts it skips cleanly and never throws
```

**Phase 3** — Additional chassis (Transit, Promaster), a financing
calculator, book-a-call handoff, sales-rep view of submitted builds.
