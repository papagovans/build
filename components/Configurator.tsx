"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import Script from "next/script";
import { Permanent_Marker } from "next/font/google";
import {
  type Layout,
  type Piece,
  SLOTS,
  type Slot,
  extrasFor,
  fullCode,
  isModular,
  layoutCode,
  layoutLines,
  lineupModelFor,
  hasOwnLineup,
  livingRoomsFor,
  parseLayout,
  pick,
  piecePrice,
  piecesFor,
  slot,
  standardFor,
  toggleExtra,
} from "@/lib/modules";
import { UPGRADES_CATEGORY_ID } from "@/lib/upgrades";
import modelActions from "@/lib/model-actions.json";
import {
  getFloorPlan,
  fitsVan,
  baseItemsFor,
  anchorOf,
  getOption,
  getPackages,
  optionsFor,
  selectableOptionsFor,
  colorGroupsFor,
  type Catalog,
  type Category,
  getVanLength,
  planFitsLength,
  type ColorChoice,
  type ColorGroup,
  type FloorPlan,
  type Option,
  type VanLength,
  VAN_MAKES,
  VAN_NOTE,
  vanLabel,
} from "@/lib/catalog";
import {
  EMPTY_CUSTOMER,
  applyPackage,
  decodeBuild,
  emptyBuild,
  encodeBuild,
  formatPrice,
  isSuperseded,
  priceBuild,
  setColor,
  setFloorPlan,
  setVanLength,
  isValidCustomer,
  toggleOption,
  type BuildState,
  type Customer,
} from "@/lib/pricing";

/**
 * Every step index is fixed now. It used to be that the categories each got
 * their own step, so the total depended on how many the shop had published and
 * the summary index had to be computed. They are all sections on one Options
 * page instead, which makes the wizard a known length.
 *
 * The van comes first and the name comes second, deliberately. Asking a
 * stranger for their details before showing them anything is the highest
 * abandonment point in a configurator; asking after they have chosen a van
 * asks someone who has already committed to something. The chassis also
 * narrows which floor plans are offered, so it has to precede the plan either
 * way.
 */
const LENGTH_STEP = 0;
const INTRO_STEP = 1;
/* The modular steps (owner, 2026-10-26): bed, driver side, passenger side,
 * add-ons, built up piece by piece in 3D. Only for a van with a lineup model
 * (lib/modules.ts), today the Sprinter 170, which skips the floor plans
 * instead. Every other van steps over these four; see stepFrom(). */
const BED_STEP = 2;
const DRIVER_STEP = 3;
const PASSENGER_STEP = 4;
const EXTRAS_STEP = 5;
const MODULAR_STEPS = [BED_STEP, DRIVER_STEP, PASSENGER_STEP, EXTRAS_STEP];
const PLAN_STEP = 6;
const GALLERY_STEP = 7;
/* Phase 1 of the streamlined builder (owner, 2026-09-28): one included list,
 * no trim tiers, colours or upgrades. StepPackage, StepColors and StepOptions
 * below are kept, unused, for when upgrades come back. */
const INCLUDED_STEP = 8;
/* Placeholder add-ons for now (owner, 2026-10-26; lib/upgrades.ts). */
const UPGRADES_STEP = 9;
const SUMMARY_STEP = 10;

/* The category that owns the colour swatches. It gets its own step; every
 * other category is a section on the single Options page. */
const COLOR_CATEGORY = "finishes";

/* Both live in localStorage, so a buyer who comes back tomorrow on the same
 * browser picks up where they left off instead of starting over. Device only:
 * neither ever rides in the URL, and a shared ?b= link beats the saved build. */
const CUSTOMER_KEY = "pv_customer";
/* Set once a buyer has made their first move, so the Start Here hint stays gone. */
const HINT_KEY = "pv_hint_van";
/* How far each step's hint sequence has got, e.g. {"bed":1} once a bed is clicked. */
const STEP_HINTS_KEY = "pv_hints";
const WELCOME_KEY = "pv_welcome";
const marker = Permanent_Marker({ weight: "400", subsets: ["latin"] });
const BUILD_KEY = "pv_build";

/* The marketing site the header logo returns to. Env so it can be pointed at
 * the rebuilt site the day that launches, without a code change. */
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://papagovans.com";

/* Each floor plan's own model is uploaded in the admin. This shared one is
 * the fallback for a plan that has none yet. */
const FLOOR_PLAN_MODEL = "/models/floor-plan.glb";

/* A procedural studio light map: one key light from the side, a softer fill,
 * a dim floor. The viewer's built-in "neutral" light is even from every
 * direction, which is what made the model look flat and washed out. */
const STUDIO_LIGHT = "/models/studio.hdr";

/* Walking the aisle in first person. Where a person can stand is mapped by
 * `npm run van-model` and stored inside each model, so it follows the model:
 * upload a different floor plan in the admin and the walk-through follows. */
const WALK = {
  /* Degrees from straight up; 90 is level. A little below level is how
   * people look round a room, and it keeps counters and floor in frame. */
  gaze: 78,
  step: 0.1,
  turnDeg: 5,
};

/* The walk map as the model carries it: a grid of 5 cm cells over the floor,
 * one bit each, set where a person can stand. Metres, model coordinates. */
type WalkMap = {
  x0: number; z0: number; cell: number; cols: number; rows: number;
  eye: number; start: [number, number]; heading: number;
  open: (x: number, z: number) => boolean;
};

/* Reads the map out of the .glb's JSON chunk. The browser already fetched the
 * file for the viewer, so this is normally a cache hit. Null means the model
 * predates the map, and the Walk inside button stays hidden. */
async function loadWalkMap(url: string): Promise<WalkMap | null> {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const view = new DataView(buf);
    const json = new TextDecoder().decode(new Uint8Array(buf, 20, view.getUint32(12, true)));
    const w = JSON.parse(json).scenes?.[0]?.extras?.papagoWalk;
    if (!w) return null;
    const bits = Uint8Array.from(atob(w.cells), (c) => c.charCodeAt(0));
    return {
      ...w,
      open: (x: number, z: number) => {
        const q = Math.floor((x - w.x0) / w.cell), r = Math.floor((z - w.z0) / w.cell);
        if (q < 0 || r < 0 || q >= w.cols || r >= w.rows) return false;
        const k = r * w.cols + q;
        return Boolean((bits[k >> 3] >> (k & 7)) & 1);
      },
    };
  } catch {
    return null;
  }
}

/* The slice of model-viewer's element API the walk mode drives. */
type ModelViewerElement = HTMLElement & {
  cameraTarget: string;
  cameraOrbit: string;
  getCameraOrbit(): { theta: number; phi: number; radius: number };
  getCameraTarget(): { x: number; y: number; z: number };
};


/* Google's viewer ships as a web component. Loaded as its own file rather
 * than bundled, so three.js stays out of the wizard bundle for the steps
 * without it. Served from public/vendor, copied unchanged from npm (owner,
 * 2026-12-17): a buyer whose network blocks the CDN saw an empty 3D box. */
const MODEL_VIEWER_SRC = "/vendor/model-viewer@4.1.0/model-viewer-module.min.js";
/* Soft shadow in corners and under cabinets (ambient occlusion), worked out
 * live so it is right for whatever the buyer picks (owner, 2026-12-14). It
 * loads after the van shows, and stays off on low-powered devices. Both
 * scripts take three.js from the import map in the storefront layout.
 * ponytail: pinned to viewer 4.1.0 and three 0.172, the newest the add-on
 * (1.5.0) runs on; it imports LuminanceFormat, which three 0.176 removed.
 * Move all three together when the add-on catches up. */
const EFFECTS_SRC = "/vendor/model-viewer-effects@1.5.0/model-viewer-effects.min.js";
const canShade = () => {
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 8) > 4 && (n.deviceMemory ?? 8) >= 4;
};

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": React.HTMLAttributes<HTMLElement> & Record<string, unknown>;
      "effect-composer": React.HTMLAttributes<HTMLElement> & Record<string, unknown>;
      "ssao-effect": React.HTMLAttributes<HTMLElement> & Record<string, unknown>;
      "color-grade-effect": React.HTMLAttributes<HTMLElement> & Record<string, unknown>;
    }
  }
}

/**
 * The loaded catalog, shared with the whole wizard. Eight components read it;
 * threading it through every one of them as a prop would be all noise.
 */
const CatalogContext = createContext<Catalog | null>(null);

function useCatalog(): Catalog {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error("useCatalog must be used inside the wizard");
  return catalog;
}

export default function Configurator({ catalog }: { catalog: Catalog }) {
  const [build, setBuild] = useState<BuildState>(() => emptyBuild(catalog));
  const [customer, setCustomer] = useState<Customer>(EMPTY_CUSTOMER);
  const [step, setStep] = useState(LENGTH_STEP);
  /* One lead per visit. Stepping back to the details and forward again is
   * navigation, not a second person, and HubSpot would happily log both. */
  const leadSent = useRef(false);
  /* A package's Get Build Sheet link (?sheet=1) goes to the Build Sheet; a
   * buyer with no details yet gives them first, then lands there. */
  const sheetAfterDetails = useRef(false);

  // Restore a shared build from the URL, else the last build on this device,
  // and the customer from this device.
  // Customer details deliberately stay out of the URL so shared links carry no PII.
  useEffect(() => {
    let savedBuild: string | null = null;
    let known = EMPTY_CUSTOMER;
    try {
      savedBuild = localStorage.getItem(BUILD_KEY);
      const saved = localStorage.getItem(CUSTOMER_KEY);
      // Merged onto the empty customer so a session saved before a field
      // existed restores as "" rather than undefined.
      if (saved) known = { ...EMPTY_CUSTOMER, ...JSON.parse(saved) };
      setCustomer(known);
    } catch {
      // Private mode or blocked storage. Non-fatal.
    }
    const restored = decodeBuild(
      catalog,
      new URLSearchParams(window.location.search).get("b") ?? savedBuild,
    );
    /* A returning buyer always reopens on the floor plans, with everything
       they picked still in place, rather than deep in the options where they
       left off. Floor plans are the decision the rest hangs on, and the one
       worth seeing again. Someone we have no details for gets the details
       form first, the same gate the Van Length step applies. */
    if (restored.floorPlanId || restored.vanLengthId) {
      setBuild(restored);
      const wantsSheet = new URLSearchParams(window.location.search).get("sheet") === "1";
      sheetAfterDetails.current = wantsSheet;
      setStep(
        !isValidCustomer(known) ? INTRO_STEP : wantsSheet ? SUMMARY_STEP : isModular(restored.vanLengthId) ? BED_STEP : PLAN_STEP,
      );
    }
  }, [catalog]);

  useEffect(() => {
    try {
      if (customer.firstName || customer.email) {
        localStorage.setItem(CUSTOMER_KEY, JSON.stringify(customer));
      }
    } catch {
      // Non-fatal.
    }
  }, [customer]);

  // Keep the URL in sync so any build is shareable and resumable. No database.
  useEffect(() => {
    const encoded = encodeBuild(build);
    const url = new URL(window.location.href);
    if (encoded) url.searchParams.set("b", encoded);
    else url.searchParams.delete("b");
    window.history.replaceState(null, "", url);
    try {
      if (encoded) localStorage.setItem(BUILD_KEY, encoded);
    } catch {
      // Non-fatal.
    }
  }, [build]);

  /* Clears the build, here and in this browser, and goes back to the van
   * (owner, 2026-10-30). The buyer's name and email stay: they are who is
   * building, not what. Asks first, since a whole van is a lot to lose. */
  function startOver() {
    if (!window.confirm("Clear your whole build and start from scratch?")) return;
    try {
      localStorage.removeItem(BUILD_KEY);
    } catch {
      // Non-fatal.
    }
    setBuild(emptyBuild(catalog));
    setStep(LENGTH_STEP);
    window.scrollTo({ top: 0 });
  }

  const plan = build.floorPlanId
    ? getFloorPlan(catalog, build.floorPlanId)
    : undefined;
  const breakdown = useMemo(() => priceBuild(catalog, build), [catalog, build]);
  const van = build.vanLengthId ? getVanLength(catalog, build.vanLengthId) : undefined;

  const modular = isModular(build.vanLengthId);
  const layout = useMemo(() => parseLayout(build.layout), [build.layout]);
  // An updater, not a value, so two quick clicks each build on the other.
  const updateLayout = (change: (l: Layout) => Layout) =>
    setBuild((b) => ({ ...b, layout: layoutCode(change(parseLayout(b.layout))) }));
  /* A modular van skips the floor plans; every other van skips the modular steps. */
  /* Upgrades now share the Equipment page with the included items (owner,
   * 2026-12-14), so its own step is always skipped. */
  const skips = (i: number) =>
    i === UPGRADES_STEP || (modular ? i === PLAN_STEP || i === GALLERY_STEP : MODULAR_STEPS.includes(i));
  const stepFrom = (from: number, dir: 1 | -1) => {
    let next = from + dir;
    while (skips(next)) next += dir;
    return next;
  };
  const afterDetails = modular ? BED_STEP : PLAN_STEP;

  /** Whether each step's own choices are made. */
  const done = (i: number) =>
    i === LENGTH_STEP
      ? Boolean(build.vanLengthId)
      : i === INTRO_STEP
        ? isValidCustomer(customer)
        : i === BED_STEP
          ? Boolean(layout.picks.BC || !piecesFor("BC", layout).length)
          : i === DRIVER_STEP
            ? Boolean(layout.picks.SH && layout.picks.LR)
            : i === PASSENGER_STEP
              ? Boolean(layout.picks.PI && layout.picks.PU)
              : i === EXTRAS_STEP
                ? true
                : Boolean(build.floorPlanId);
  const canAdvance = done(step);
  /** A step can be jumped to once every step before it that is not skipped is done. */
  const canReach = (i: number) => {
    for (let j = LENGTH_STEP; j < i; j++) if (!skips(j) && !done(j)) return false;
    return !skips(i);
  };

  /** Last name drives the personalized headlines, with a neutral fallback. */
  const surname = customer.lastName.trim();
  const possessive = surname ? `The ${surname} Build` : "Your Build";

  const goTo = useCallback((next: number) => {
    setStep(Math.max(0, Math.min(SUMMARY_STEP, next)));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  /* Back and Next. On the modular steps they sit side by side beside the
   * title (owner, 2026-10-27): under a tall viewer they fell below the fold. */
  const onModularStep = modular && MODULAR_STEPS.includes(step);
  const stepNav = (
    <div className={`flex items-center ${onModularStep ? "gap-2" : "justify-between"}`}>
      <button
        onClick={() => goTo(stepFrom(step, -1))}
        className="px-6 py-3 text-sm font-medium text-steel hover:text-navy transition-colors"
      >
        ← Back
      </button>
      {step < SUMMARY_STEP && (
        <button
          onClick={() => goTo(stepFrom(step, 1))}
          disabled={!canAdvance}
          className="px-8 py-3 rounded-full bg-gold text-navy text-sm font-semibold hover:bg-gold-deep transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {step === GALLERY_STEP
            ? "Next: Equipment"
            : step === INCLUDED_STEP
              ? "Next: Build Sheet"
              : "Next"}{" "}
          →
        </button>
      )}
      </div>
  );

  return (
    <CatalogContext.Provider value={catalog}>
    <div className="flex flex-col min-h-screen pb-28">
      <Header />
      <WelcomeDialog />
      {/* The introduction belongs to the first screen. Repeated on every step
          it pushed the 3D views below the fold on a laptop. */}
      {step === LENGTH_STEP && <Hero />}

      {/* Van context and step nav travel together so neither scrolls away. */}
      {/* The stepper shows from the very first screen, because "step 1 of 8" is
          most useful to someone deciding whether to start at all. The van bar
          above it waits until there is a van to name. */}
      <div className="sticky top-0 z-30 shadow-sm">
        {step > LENGTH_STEP && (
          <VanContextBar
            planName={modular ? undefined : plan?.name}
            buildCode={modular ? fullCode(build.layout, catalog.pricing.vans[build.vanLengthId ?? ""]?.code) : undefined}
            surname={surname}
            van={van}
          />
        )}
        <Stepper
          step={step}
          onJump={goTo}
          canReach={canReach}
          skips={skips}
          onStartOver={build.vanLengthId ? startOver : undefined}
        />
        {/* Part of the pinned header, so it stays on screen the whole way down
            the long included list instead of scrolling away under the bar. */}
        {step === INCLUDED_STEP && build.floorPlanId && (
          <IncludedNav floorPlanId={build.floorPlanId} vanLengthId={build.vanLengthId} />
        )}
      </div>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-6 pb-10">
        {step === INTRO_STEP && (
          <StepIntro
            customer={customer}
            vanLengthName={van ? vanLabel(van) : undefined}
            onChange={setCustomer}
            onContinue={() => {
              /* Deliberately not awaited. The buyer moves to the next screen
               * immediately; whether the CRM answers is our problem, not
               * theirs. keepalive so it survives the navigation. */
              if (!leadSent.current && isValidCustomer(customer)) {
                leadSent.current = true;
                fetch("/api/lead", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  keepalive: true,
                  body: JSON.stringify({
                    ...customer,
                    vanLength: van ? vanLabel(van) : undefined,
                  }),
                }).catch(() => {});
              }
              goTo(sheetAfterDetails.current ? SUMMARY_STEP : afterDetails);
              sheetAfterDetails.current = false;
            }}
          />
        )}

        {step === LENGTH_STEP && (
          <StepVanLength
            selectedId={build.vanLengthId}
            selected={build.selected}
            possessive={possessive}
            onToggle={(id) => setBuild((b) => toggleOption(catalog, b, id))}
            onChoose={(id) =>
              setBuild((b) => {
                const next = setVanLength(catalog, b, id);
                /* A modular van has no floor plan step, but the conversion
                 * price still lives on a plan, and every plan costs the same
                 * (owner, 2026-09-28). So it quietly takes the first that fits. */
                if (!isModular(id) || next.floorPlanId) return next;
                const plan = catalog.floorPlans.find((p) => planFitsLength(catalog, p.id, id));
                return plan ? setFloorPlan(next, plan.id) : next;
              })
            }
            /* Details already on file: going back to change the van is not
               a reason to fill the form in again. */
            onContinue={() => goTo(isValidCustomer(customer) ? afterDetails : INTRO_STEP)}
          />
        )}

        {modular && MODULAR_STEPS.includes(step) && (
          <StepModular
            step={step}
            vanId={build.vanLengthId}
            layout={layout}
            possessive={possessive}
            onChange={updateLayout}
            nav={stepNav}
          />
        )}

        {step === PLAN_STEP && (
          <StepFloorPlan
            selectedId={build.floorPlanId}
            vanLengthId={build.vanLengthId}
            possessive={possessive}
            /* No auto-advance: picking a plan unlocks its 3D model on this
               page, and the buyer moves on with Next once they have looked. */
            onSelect={(id) => setBuild((b) => setFloorPlan(b, id))}
          />
        )}

        {step === GALLERY_STEP && plan && (
          <StepGallery plan={plan} onContinue={() => goTo(INCLUDED_STEP)} />
        )}

        {step === INCLUDED_STEP && build.floorPlanId && (
          <StepIncluded
            vanLengthId={build.vanLengthId}
            selected={build.selected}
            onToggle={(id) => setBuild((b) => toggleOption(catalog, b, id))}
          />
        )}

        {step === SUMMARY_STEP && plan && (
          <StepSummary
            build={build}
            breakdown={breakdown}
            customer={customer}
            possessive={possessive}
            firstName={customer.firstName.trim()}
          />
        )}

        {step > LENGTH_STEP && !onModularStep && <div className="mt-12">{stepNav}</div>}
      </main>

      <SummaryBar
        breakdown={breakdown}
        planName={(modular ? undefined : plan?.name) ?? (van ? vanLabel(van) : undefined)}
        onGetBuildSheet={() => goTo(SUMMARY_STEP)}
        canFinish={canReach(SUMMARY_STEP)}
        atSummary={step === SUMMARY_STEP}
        vanLengthId={build.vanLengthId}
      />
    </div>
    </CatalogContext.Provider>
  );
}

// ---------------------------------------------------------------------------

export function Header() {
  return (
    <header className="bg-white border-b border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
        {/* New tab rather than same tab: a half-configured van lives in the
            ?b= URL and in this page's state, and sending someone back to the
            marketing site in place would quietly throw it away. */}
        <a
          href={SITE_URL}
          target="_blank"
          rel="noopener"
          aria-label="Papago Vans home page, opens in a new tab"
          className="inline-block rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        >
          {/* Served from this app. The old WordPress logo URL died with the
              site's move to Vercel on 2026-10-01 and left a broken image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/papago-wordmark.svg"
            alt="Papago Vans"
            width={174}
            height={27}
            className="h-6 w-auto transition-opacity hover:opacity-70"
          />
        </a>
        {/* The app's name, and Beta until stakeholders sign off (owner, 2026-12-15). */}
        <p className="mr-auto ml-3 pl-3 border-l border-line flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm font-semibold text-navy leading-tight">
          Camper Van Designer
          <span className="rounded-full bg-gold px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-navy">Beta</span>
        </p>
        <a href="tel:+14807617175" className="text-right leading-tight">
          <span className="hidden sm:block text-xs text-steel">Questions? Call us</span>
          <span className="block whitespace-nowrap text-sm sm:text-base font-semibold text-navy">(480) 761-7175</span>
        </a>
      </div>
    </header>
  );
}

/**
 * Compact, information-dense header. The Sprinter itself lives in the sticky
 * context bar, so this space explains what the buyer is actually getting
 * rather than repeating the photo.
 */
const BUILD_FACTS: { value: string; label: string; detail: string }[] = [
  {
    value: "Mercedes Sprinter",
    label: "170\" wheelbase, high roof",
    detail: "You buy the van direct through our dealers, to keep costs down",
  },
  {
    value: "RVIA Certified",
    label: "Veteran-owned",
    detail: "Meets the standard insurers and campgrounds look for",
  },
  {
    value: "Built to Order",
    label: "Mesa, Arizona",
    detail: "Every van built in-house, start to finish",
  },
  {
    value: "Financing",
    label: "Available",
    detail: "For the van and the build together",
  },
];

function Hero() {
  /* Title on the left, the four facts on the right, so the builder starts
   * higher on the page (owner, 2026-10-30). Stacks on a phone. */
  return (
    <section className="bg-white">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center">
        <div>
          <h1 className="brand-heading text-4xl sm:text-5xl leading-none">
            Build Your Van
          </h1>
          <p className="mt-3 text-steel max-w-md">
            A Mercedes-Benz Sprinter 170, with everything that comes in the
            build listed item by item. Your estimated total updates as you go.
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-5 lg:border-t-0 lg:pt-0 lg:border-l lg:pl-8">
          {BUILD_FACTS.map((f) => (
            <div key={f.value}>
              <dt className="text-sm font-semibold text-navy leading-tight">{f.value}</dt>
              <dd className="text-sm text-steel mt-0.5">{f.label}</dd>
              <dd className="text-xs text-steel/80 mt-1 leading-snug">{f.detail}</dd>
            </div>
          ))}
        </dl>
      </div>
      {/* The two ways in (owner, 2026-10-30), with some presence: a big gold 2
          on navy, then the two choices side by side. */}
      <div className="bg-navy text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid gap-5 md:grid-cols-[auto_1fr] md:items-center">
          <div className="flex items-center gap-4">
            <span aria-hidden="true" className="brand-heading text-gold! text-[88px] sm:text-[104px] leading-[0.8]">2</span>
            <p className="brand-heading text-white! text-2xl sm:text-3xl leading-[0.95]">
              Ways
              <br />
              to Start
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border-2 border-gold bg-white/5 px-4 py-3">
              <p className="text-[11px] font-bold uppercase tracking-widest text-gold">You&rsquo;re here</p>
              <p className="brand-heading text-white! text-lg leading-tight mt-0.5">Build From Scratch</p>
              <p className="text-sm text-white/75 mt-1">Pick the van, then every piece: bed, shower, living room, kitchen and upgrades.</p>
            </div>
            <Link
              href="/packages"
              className="group rounded-lg border-2 border-white/20 bg-white/5 px-4 py-3 hover:border-gold hover:bg-white/10 transition-colors"
            >
              <p className="text-[11px] font-bold uppercase tracking-widest text-sky">Or</p>
              <p className="brand-heading text-white! text-lg leading-tight mt-0.5">
                Start From a Package <span className="text-gold transition-transform inline-block group-hover:translate-x-1">→</span>
              </p>
              <p className="text-sm text-white/75 mt-1">Four pre-priced builds. Keep one as it is, or change anything you like.</p>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Persistent context strip. Keeps three facts on screen at all times: whose
 * build this is, which van it is on, and which layout.
 */
function VanContextBar({
  planName,
  buildCode,
  surname,
  van,
}: {
  planName?: string;
  /** A modular van's code, the line the team quotes on a call. */
  buildCode?: string;
  surname: string;
  van?: VanLength;
}) {
  return (
    <div className="bg-white border-b border-line">
      {/*
        The van overhangs a navy shelf that belongs to this bar rather than to
        the hero above it. Flush under the hero it reads as one header, and the
        overlap survives the bar going sticky instead of clipping at the
        viewport edge.
      */}
      <div className="bg-white h-[29px] sm:h-[37px]" />
      {/* On a phone a long build code takes its own line under the van, rather
          than squeezing the build's name to nothing (owner, 2026-10-27). */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-3 min-w-0">
          {/*
            Twice the old render. The box holds the lower two thirds and the
            image, bottom-anchored, spills its top third onto the shelf.
          */}
          {/* The exact van the buyer picked, the same render as the van step. */}
          <div className="relative w-[132px] sm:w-[168px] h-[59px] sm:h-[75px] shrink-0">
            <Image
              key={van?.id ?? "default"}
              src={van?.image || "/sprinter.webp"}
              alt={van ? vanLabel(van) : "Mercedes-Benz Sprinter"}
              width={168}
              height={107}
              sizes="168px"
              className="absolute bottom-0 left-0 w-full h-auto"
              priority
            />
          </div>
          <div className="min-w-0">
            <p className="brand-heading text-lg sm:text-2xl leading-tight truncate">
              {surname ? `${surname} Build` : "Your Build"}
            </p>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-steel">
              Building on
            </p>
            <p className="text-sm sm:text-base font-bold text-navy leading-tight truncate">
              {van ? vanLabel(van) : "Mercedes-Benz Sprinter"}
            </p>
          </div>
        </div>

        <div className="flex gap-6 min-w-0 w-full sm:w-auto sm:shrink-0">
          {buildCode && (
            <div className="sm:text-right min-w-0 sm:max-w-[45vw]">
              <p className="text-[10px] font-bold uppercase tracking-widest text-steel">Build Code</p>
              <p className="font-mono text-xs sm:text-sm text-navy leading-tight break-all">{buildCode}</p>
            </div>
          )}
          {planName && (
            <div className="text-right min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-steel">
                Floor Plan
              </p>
              <p className="brand-heading text-base sm:text-xl leading-tight truncate">
                {planName}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const AUTOCOMPLETE: Record<keyof Customer, string> = {
  firstName: "given-name",
  lastName: "family-name",
  email: "email",
  phone: "tel",
};

/**
 * The details form, which sits after the van choice rather than before it.
 *
 * It names the van they just picked. The point of asking second is that the
 * reader has already committed to something, and the copy only collects on
 * that if it says so out loud.
 */
function StepIntro({
  customer,
  vanLengthName,
  onChange,
  onContinue,
}: {
  customer: Customer;
  vanLengthName?: string;
  onChange: (c: Customer) => void;
  onContinue: () => void;
}) {
  const ready = isValidCustomer(customer);

  const field = (
    key: keyof Customer,
    label: string,
    type = "text",
    placeholder = "",
  ) => (
    <div>
      <label
        htmlFor={key}
        className="block text-xs font-bold uppercase tracking-widest text-steel mb-1"
      >
        {label}
      </label>
      <input
        id={key}
        type={type}
        value={customer[key]}
        placeholder={placeholder}
        autoComplete={AUTOCOMPLETE[key]}
        onChange={(e) => onChange({ ...customer, [key]: e.target.value })}
        className="w-full rounded-md border border-black/15 bg-white px-4 py-3 text-charcoal outline-none focus:border-sky focus:ring-2 focus:ring-sky/30"
      />
    </div>
  );

  return (
    <section className="max-w-xl mx-auto">
      <div className="text-center mb-8">
        <p className="text-xs font-bold uppercase tracking-widest text-sky">
          {vanLengthName ? `${vanLengthName} · Reserved for you` : "Let\u2019s get started"}
        </p>
        <h2 className="brand-heading text-3xl mt-1">Who Are We Building For?</h2>
        <p className="mt-2 text-steel">
          Your van is picked. Tell us who it is for and we will keep your Build
          Sheet as you go, so nothing is lost if you come back to it later.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onContinue();
        }}
        className="bg-white rounded-lg p-6 sm:p-8 space-y-5"
      >
        <div className="grid sm:grid-cols-2 gap-5">
          {field("firstName", "First Name")}
          {field("lastName", "Last Name")}
        </div>
        {field("email", "Email", "email", "where should we send your build sheet?")}
        {field("phone", "Phone", "tel", "(480) 555-0134")}

        <button
          type="submit"
          disabled={!ready}
          className="w-full px-8 py-4 rounded-full bg-gold text-navy text-sm font-semibold hover:bg-gold-deep transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Start My Build →
        </button>

      </form>
    </section>
  );
}

function Stepper({
  step,
  onJump,
  canReach,
  skips,
  onStartOver,
}: {
  step: number;
  onJump: (n: number) => void;
  canReach: (i: number) => boolean;
  skips: (i: number) => boolean;
  onStartOver?: () => void;
}) {
  const labels = [
    "Your Van",
    "Your Info",
    "Bed",
    "Driver Side",
    "Passenger Side",
    "Extras",
    "Floor Plan",
    "Layout",
    "Equipment",
    "Upgrades",
    "Build Sheet",
  ];

  /* A progress count beats a row of pills on its own: a buyer scanning a
   * configurator wants to know how much is left, not what the stages are
   * called. The nudges start where the finish is genuinely in sight, which is
   * also where people abandon. Nothing before step 6 gets one, because
   * cheerleading at step 2 is a lie about how far along you are. */
  // Steps this van skips are neither counted nor shown.
  const shown = labels.map((label, i) => ({ label, i })).filter(({ i }) => !skips(i));
  const total = shown.length;
  const position = shown.findIndex(({ i }) => i === step) + 1;
  const nudge: Record<number, string> = {
    [INCLUDED_STEP]: "almost there",
    [SUMMARY_STEP]: "that\u2019s the whole van",
  };

  return (
    <nav
      aria-label="Build steps"
      className="bg-white border-b border-line"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center gap-5">
        <p className="shrink-0 py-3 leading-tight">
          <span className="brand-heading block text-base sm:text-lg text-navy whitespace-nowrap">
            Step {position} of {total}
          </span>
          {nudge[step] && (
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-steel">
              {nudge[step]}
            </span>
          )}
        </p>
        <ol className="flex gap-1 overflow-x-auto py-3 text-xs">
          {shown.map(({ label, i }) => {
            const isCurrent = i === step;
            const reachable = i <= INTRO_STEP || canReach(i);
            return (
              <li key={label} className="shrink-0">
                <button
                  onClick={() => reachable && onJump(i)}
                  disabled={!reachable}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`px-3 py-1.5 rounded-full whitespace-nowrap font-medium transition-colors ${
                    isCurrent
                      ? "bg-navy text-white"
                      : reachable
                        ? "text-steel hover:bg-offwhite"
                        : "text-black/25 cursor-not-allowed"
                  }`}
                >
                  {label}
                </button>
              </li>
            );
          })}
        </ol>
        {onStartOver && (
          <button
            onClick={onStartOver}
            className="ml-auto shrink-0 py-1.5 text-xs font-medium text-steel underline underline-offset-2 hover:text-navy"
          >
            Start over
          </button>
        )}
      </div>
    </nav>
  );
}

/**
 * Step one: which van. The render on the left; on the right the three makes,
 * and the chosen make opens to its lengths, each with its van price (owner,
 * 2026-10-30). Opening a make picks nothing: the buyer picks the length.
 *
 * Choosing sets the van; Continue advances. Those are deliberately separate,
 * so a buyer can click between vans and watch the render change.
 */
function StepVanLength({
  selectedId,
  selected,
  possessive,
  onChoose,
  onToggle,
  onContinue,
}: {
  selectedId: string | null;
  selected: string[];
  possessive: string;
  onChoose: (id: string) => void;
  onToggle: (id: string) => void;
  onContinue: () => void;
}) {
  const catalog = useCatalog();
  const vanLengths = catalog.vanLengths.filter((v) => PHASE1_VANS.includes(v.id));
  const active = getVanLength(catalog, selectedId ?? "") ?? vanLengths[0];
  const chosenMake = selectedId ? getVanLength(catalog, selectedId)?.make : undefined;
  const [openMake, setOpenMake] = useState(chosenMake ?? vanLengths[0]?.make);
  /* Testers found the wizard hard to start (owner, 2026-12-16): a hand-drawn
   * note points at the van card until the buyer's first click in it. */
  const [hint, setHint] = useState(false);
  useEffect(() => setHint(!localStorage.getItem(HINT_KEY)), []);
  const firstMove = () => {
    if (!hint) return;
    setHint(false);
    localStorage.setItem(HINT_KEY, "1");
  };

  return (
    <section>
      <StepHeading
        eyebrow={possessive}
        title="Choose Your Van"
        blurb="We build on the Mercedes-Benz Sprinter 170, high roof. Pick the length, then 2WD or AWD."
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        {/* One stage, the chosen van's render. Makes without renders yet show
            their name instead of borrowing another maker's van. */}
        <div className="relative w-full aspect-[903/576] bg-offwhite rounded-lg overflow-hidden lg:sticky lg:top-44">
          {vanLengths.filter((v) => v.image).map((v) => (
            <Image
              key={v.id}
              src={v.image}
              alt={vanLabel(v)}
              fill
              priority={v.id === active?.id}
              sizes="(max-width: 1024px) 100vw, 680px"
              /* Inline rather than a Tailwind opacity utility: next/image writes
               * its own style attribute for `fill`, and that inline style wins
               * over the class, so the wrong van stayed visible. */
              style={{ opacity: v.id === active?.id ? 1 : 0 }}
              className="object-contain transition-opacity duration-500"
            />
          ))}
          {active && !active.image && (
            <div className="absolute inset-0 grid place-items-center text-center px-6">
              <p className="brand-heading text-2xl sm:text-3xl text-navy">{vanLabel(active)}</p>
            </div>
          )}
        </div>

        <div className="relative space-y-3" onClickCapture={firstMove}>
          {hint && <MarkerHint floating lines={["Start here!", "Select your van."]} />}
          {VAN_MAKES.map((make) => {
            const vans = vanLengths.filter((v) => v.make === make.id);
            if (vans.length === 0) return null;
            const open = (openMake ?? chosenMake) === make.id;
            const from = Math.min(...vans.map((v) => v.vanPrice));
            return (
              <div
                key={make.id}
                className={`bg-white rounded-lg border-2 transition-colors ${open ? "border-gold shadow-lg" : "border-black/10 hover:border-sky/40"}`}
              >
                <button
                  onClick={() => setOpenMake(make.id)}
                  aria-expanded={open}
                  className="w-full text-left px-5 py-4 flex items-baseline justify-between gap-3"
                >
                  <span className="brand-heading text-lg text-navy">{make.name}</span>
                  <span className="text-sm text-steel whitespace-nowrap">from {formatPrice(from)}</span>
                </button>
                {open && (
                  <div role="radiogroup" aria-label={`${make.name} lengths`} className="grid gap-2 px-3 pb-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    {vans.map((v) => {
                      const isSelected = v.id === selectedId;
                      return (
                        <button
                          key={v.id}
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => onChoose(v.id)}
                          className={`text-left rounded-md p-3 border transition-colors ${
                            isSelected ? "border-navy bg-offwhite" : "border-line hover:border-steel/50"
                          }`}
                        >
                          <p className="text-lg font-extrabold text-navy leading-none">
                            {v.wheelbase}&quot;
                            <span className="ml-1.5 text-[10px] font-bold uppercase tracking-widest text-steel">
                              {v.extended ? "extended" : "wheelbase"}
                            </span>
                          </p>
                          <p className="brand-heading text-sm mt-1.5">{v.name}</p>
                          <p className="mt-0.5 text-xs text-steel leading-snug">{v.tagline}</p>
                          <p className="mt-2 text-sm font-semibold text-navy">{formatPrice(v.vanPrice)}</p>
                        </button>
                      );
                    })}
                  </div>
                )}
                {open && chosenMake === make.id && (
                  <FactoryOptions van={getVanLength(catalog, selectedId ?? "")} selected={selected} onToggle={onToggle} />
                )}
              </div>
            );
          })}

          <p className="pt-1 text-xs text-steel">{VAN_NOTE}</p>

          <div className="flex justify-end">
            <button
              onClick={onContinue}
              disabled={!selectedId}
              className="px-8 py-3 rounded-full bg-gold text-navy text-sm font-semibold hover:bg-gold-deep transition-colors disabled:opacity-40"
            >
              Continue →
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Hand holding (owner, 2026-12-16): each step points at its first choice,
 * then, once that is clicked, at the next. Remembered, so a returning buyer
 * is not walked through it twice. Nothing shows until the memory is read.
 */
function useStepHints() {
  const [hints, setHints] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    try {
      setHints(JSON.parse(localStorage.getItem(STEP_HINTS_KEY) ?? "{}"));
    } catch {
      setHints({});
    }
  }, []);
  const hintAt = (seq: string, i: number) => !!hints && (hints[seq] ?? 0) === i;
  const passed = (seq: string, i: number) =>
    setHints((h) => {
      const next = { ...h, [seq]: Math.max(h?.[seq] ?? 0, i + 1) };
      localStorage.setItem(STEP_HINTS_KEY, JSON.stringify(next));
      return next;
    });
  return { hintAt, passed };
}

/**
 * A hand-drawn note in marker with a squiggly arrow down to what it means
 * (owner, 2026-12-16: testers found the wizard hard to start). The
 * displacement filter roughens the stroke like a felt tip; the throb stops for
 * anyone who asked their device for less motion. Decorative: each step's own
 * heading already says what to do, so screen readers skip it. Floating sits
 * above its parent's top edge; otherwise it takes its own room above the list.
 */
function MarkerHint({ lines, floating = false, follow = false }: { lines: string[]; floating?: boolean; follow?: boolean }) {
  /* A follow-up hint appears after a click and may be below the fold: bring
   * it and the choices under it into view, gently. */
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!follow) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const r = ref.current?.getBoundingClientRect();
    if (r && (r.top < 180 || r.bottom > window.innerHeight - 120)) ref.current!.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  }, [follow]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={`start-hint pointer-events-none flex flex-col items-end ${floating ? "absolute right-2 -top-36 z-10 sm:-top-40" : "mb-1"}`}
    >
      <p className={`${marker.className} -rotate-3 text-right text-xl leading-tight text-navy sm:text-2xl`}>
        {lines.map((l, i) => (
          <span key={i} className="block">{l}</span>
        ))}
      </p>
      <svg width="120" height={floating ? 92 : 64} viewBox={floating ? "0 0 120 92" : "0 0 120 64"} fill="none" className="mr-16 -mt-1 overflow-visible">
        <defs>
          <filter id="marker-rough" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" />
            <feDisplacementMap in="SourceGraphic" scale="3" />
          </filter>
        </defs>
        <g filter="url(#marker-rough)" stroke="#e8b90f" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
          {floating ? (
            <>
              <path d="M100 6 C 86 14, 96 30, 80 34 S 58 26, 60 42 S 74 58, 54 66 C 42 71, 34 76, 24 84" />
              <path d="M22 66 L 22 86 L 42 84" />
            </>
          ) : (
            <>
              <path d="M100 4 C 88 12, 96 24, 80 28 S 60 22, 60 36 C 58 46, 40 50, 26 58" />
              <path d="M24 42 L 24 60 L 42 58" />
            </>
          )}
        </g>
      </svg>
    </div>
  );
}

/* Phase 1 (owner, 2026-12-14): only the Sprinter 170 is drawn in SketchUp, so
 * the van step offers only it. The other vans stay in the catalog, so a saved
 * link or a 144 package still opens; they are just not offered. */
const PHASE1_VANS = ["sprinter-170"];

/* The factory's own drive choice: picking it is the AWD, not picking it 2WD. */
const DRIVETRAIN = new Set(["VO01", "VO02"]);

/**
 * The maker's options under the chosen van (owner, 2026-11-02): 2WD or AWD.
 * Phase 1 (owner, 2026-12-14) offers only that; the factory extras stay on
 * the Chassis tab for later.
 * They are the workbook's van options, so selecting one is toggleOption()
 * like any upgrade and a change of make drops them.
 */
function FactoryOptions({ van, selected, onToggle }: { van?: VanLength; selected: string[]; onToggle: (id: string) => void }) {
  const catalog = useCatalog();
  const awd = catalog.options.find((o) => DRIVETRAIN.has(o.id) && fitsVan(o, van));
  if (!van || !awd) return null;
  /* AWD pulls in what Mercedes sells it with (the High Output engine), so
   * the price shown is the whole step up. */
  const awdPrice = awd.price + (awd.requires ?? []).reduce((sum, id) => sum + (getOption(catalog, id)?.price ?? 0), 0);
  const pill = (on: boolean) =>
    `flex items-baseline justify-between gap-3 rounded-md px-3 py-2 border text-left text-sm transition-colors ${
      on ? "border-navy bg-offwhite" : "border-line hover:border-steel/50"
    }`;
  return (
    <div className="px-3 pb-4">
      <p className="text-[10px] font-bold uppercase tracking-widest text-steel mb-1.5">Drivetrain</p>
      <div role="radiogroup" aria-label="Drivetrain" className="grid grid-cols-2 gap-2">
        {[false, true].map((on) => {
          const checked = selected.includes(awd.id) === on;
          return (
            <button key={String(on)} role="radio" aria-checked={checked} onClick={() => !checked && onToggle(awd.id)} className={pill(checked)}>
              <span className="font-semibold text-navy">{on ? "AWD" : "2WD"}</span>
              <span className="text-steel">{on ? `+${formatPrice(awdPrice)}` : "+$0"}</span>
            </button>
          );
        })}
      </div>
      {(awd.requires?.length ?? 0) > 0 && (
        <p className="mt-1.5 text-xs text-steel">AWD includes the High Output engine Mercedes requires with it.</p>
      )}
    </div>
  );
}

/* The slice of model-viewer's element API the modular steps drive. */
type LineupViewerElement = HTMLElement & {
  appendAnimation(name: string, options?: { repetitions?: number; timeScale?: number }): void;
  detachAnimation(name: string, options?: { fade?: boolean }): void;
  updateHotspot(config: { name: string; position: string; normal?: string }): void;
  getCameraOrbit(): { theta: number; phi: number; radius: number };
  getCameraTarget(): { x: number; y: number; z: number };
  cameraOrbit: string;
  cameraTarget: string;
  jumpCameraToGoal(): void;
  getBoundingBoxCenter(): { x: number; y: number; z: number };
  queryHotspot(name: string): { position: { x: number; y: number; z: number } } | null;
  positionAndNormalFromPoint(x: number, y: number): { position: { x: number; y: number; z: number } } | null;
};

/* Clicking a dot (owner, 2026-12-17): the camera backs out to the whole van,
 * turns to the side that part is seen from, slides over to it, closes in,
 * and only then works it. Angles are model-viewer's theta and phi in degrees:
 * theta 0 looks from the open passenger side, -90 from the back doors. */
const FOCUS = { radius: 3.4, out: 650, turn: 800, slide: 550, in: 750 };
function viewFor(id: string): [number, number, number] {
  if (id.startsWith("tray-")) return [-90, 62, 4]; // the garage, from the back
  if (id.endsWith("-door")) return [0, 78, FOCUS.radius]; // driver-side upper cabinet
  if (id.endsWith("-board")) return [15, 50, FOCUS.radius]; // under the counter
  if (id.startsWith("FT01")) return [25, 58, FOCUS.radius]; // the fold-out table
  return [-30, 55, 5]; // the bed's own parts (lids, lift bed, Basecamp table) want the whole bed in frame
}

/* Parts that move at a click (owner, 2026-12-15): fold-out table, the board
 * under the counter, the electrical cabinet door, the Andes' lids, the
 * Everest bed, the Basecamp table. scripts/modular-models.ts writes, per bed,
 * each one's clips ("<id>-open", "<id>-close"), the piece it belongs to (none
 * for the bed's own) and its dot's path through the motion. */
type ModelAction = { id: string; piece: string | null; labels: string[]; seconds: number; path: number[][]; normals: number[][] };
const MODEL_ACTIONS = modelActions as Record<string, ModelAction[]>;
const metres = (v: number[]) => v.map((x) => `${x}m`).join(" ");
/** The dot's place a fraction f of the way through opening. */
function along(path: number[][], f: number) {
  const i = Math.min(path.length - 2, Math.floor(f * (path.length - 1)));
  const t = f * (path.length - 1) - i;
  return path[i].map((x, k) => x + (path[i + 1][k] - x) * t);
}

/* The garage slide-out's two trays, each opened by its own dot (owner,
 * 2026-10-27). Positions are the model's, printed by modular-models: each
 * tray's rear edge and top, and how far "SS01-<n>-open" slides it. */
const TRAYS = [
  { n: 1, z: -1.637 },
  { n: 2, z: -1.129 },
];
const TRAY_DOT = { x: 0.13, y: 0.21, slide: 1.084, seconds: 2.4 };
const trayDot = (z: number, out: number) => `${TRAY_DOT.x - TRAY_DOT.slide * out}m ${TRAY_DOT.y}m ${z}m`;

/**
 * The van, built up piece by piece. Every piece has a "<code>-in" and a
 * "<code>-out" animation baked into the model (scripts/modular-models.ts),
 * and model-viewer runs several at once, so this only compares what should be
 * in the van with what is and plays the difference. A finished clip holds its
 * piece in place; the other clip is stopped before one starts, so the two
 * never blend. The camera turns to face the side the step is about.
 */
function LineupStage({
  vanId,
  bed,
  codes,
  orbit,
  big = false,
  fill = false,
  onToggleBig,
}: {
  vanId: string | null;
  bed?: string;
  codes: string[];
  orbit: string;
  big?: boolean;
  /** Fill the parent edge to edge, as full screen does (the /preview layout). */
  fill?: boolean;
  onToggleBig: () => void;
}) {
  const viewer = useRef<LineupViewerElement>(null);
  const [loaded, setLoaded] = useState(false);
  const shown = useRef(new Set<string>());
  const placed = useRef(false);
  const key = codes.join(",");
  const [open, setOpen] = useState<number[]>([]);
  const garage = loaded && codes.includes("SS01");
  const [acted, setActed] = useState<string[]>([]);
  const actions = loaded && bed ? (MODEL_ACTIONS[bed] ?? []).filter((a) => !a.piece || codes.includes(a.piece)) : [];
  const [shade, setShade] = useState(false);
  const flight = useRef(0);
  /* What the camera is closed in on (null at the whole-van view), and how far
   * out that view sits, so backing out returns to it. */
  const zoomed = useRef<string | null>(null);
  const home = useRef(0);
  /* A new step (or panel tab) turns the camera to its side: let go of any
   * part the view had closed in on. */
  useEffect(() => {
    flight.current++;
    zoomed.current = null;
    if (viewer.current && loaded) viewer.current.cameraTarget = "auto auto auto";
  }, [orbit, loaded]);

  /* A dot with something solid between it and the camera (a wall, the
   * Pop-Top) is hidden: model-viewer only hides a dot facing away. A ray
   * through the dot's spot on screen that stops well short of it is blocked. */
  useEffect(() => {
    const el = viewer.current;
    if (!el || !loaded) return;
    let queued = 0;
    const check = () => {
      queued = 0;
      const t = el.getCameraTarget();
      const { theta, phi, radius } = el.getCameraOrbit();
      const cam = [t.x + radius * Math.sin(phi) * Math.sin(theta), t.y + radius * Math.cos(phi), t.z + radius * Math.sin(phi) * Math.cos(theta)];
      const far = (p: { x: number; y: number; z: number }) => Math.hypot(p.x - cam[0], p.y - cam[1], p.z - cam[2]);
      el.querySelectorAll<HTMLElement>('[slot^="hotspot-"]').forEach((b) => {
        const dot = el.queryHotspot(b.slot)?.position;
        const r = b.getBoundingClientRect();
        if (!dot || !r.width) return;
        const hit = el.positionAndNormalFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        b.style.visibility = hit && far(hit.position) < far(dot) - 0.12 ? "hidden" : "";
      });
    };
    const later = () => {
      if (!queued) queued = window.setTimeout(check, 120);
    };
    el.addEventListener("camera-change", later);
    const tick = window.setInterval(check, 600); // parts move without the camera moving
    later();
    return () => {
      el.removeEventListener("camera-change", later);
      window.clearInterval(tick);
      window.clearTimeout(queued);
    };
  }, [loaded, key]);

  /**
   * Backs out to the whole van (if closed in), turns to the side `id` is
   * seen from, slides over to `pos`, closes in, then runs `then`. Clicking the
   * part already in close-up just runs `then`.
   */
  async function focusOn(id: string, pos: number[], then: () => void) {
    const el = viewer.current;
    if (!el) return then();
    if (zoomed.current === id) return then();
    const run = ++flight.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    const turn = (d: number) => Math.atan2(Math.sin(d), Math.cos(d)); // the short way round
    /** One leg: target x y z, theta, phi, radius. False if a newer click took over. */
    const leg = (to: number[], ms: number) =>
      new Promise<boolean>((done) => {
        const t0 = el.getCameraTarget();
        const o0 = el.getCameraOrbit();
        const from = [t0.x, t0.y, t0.z, o0.theta, o0.phi, o0.radius];
        to = [...to.slice(0, 3), from[3] + turn(to[3] - from[3]), to[4], to[5]];
        if (reduce || from.every((v, k) => Math.abs(v - to[k]) < 0.02)) ms = 0;
        const start = performance.now();
        const frame = (now: number) => {
          if (run !== flight.current) return done(false);
          const t = ms ? Math.min(1, (now - start) / ms) : 1;
          const [x, y, z, th, ph, r] = from.map((v, k) => v + (to[k] - v) * ease(t));
          el.cameraTarget = `${x}m ${y}m ${z}m`;
          el.cameraOrbit = `${th}rad ${ph}rad ${r}m`;
          if (t < 1) return void requestAnimationFrame(frame);
          el.jumpCameraToGoal();
          done(true);
        };
        requestAnimationFrame(frame);
      });
    const o = el.getCameraOrbit();
    if (!zoomed.current) home.current = o.radius;
    zoomed.current = null;
    const c = el.getBoundingBoxCenter();
    const mid = [c.x, c.y, c.z];
    const [tDeg, pDeg, near] = viewFor(id);
    const [th, ph] = [tDeg, pDeg].map((d) => (d * Math.PI) / 180);
    const R = home.current;
    if (!(await leg([...mid, o.theta, o.phi, R], FOCUS.out))) return; // back out
    if (!(await leg([...mid, th, ph, R], FOCUS.turn))) return; // turn to its side
    if (!(await leg([...pos, th, ph, R], FOCUS.slide))) return; // over to it
    if (!(await leg([...pos, th, ph, Math.min(R, near)], FOCUS.in))) return; // close in
    zoomed.current = id;
    then();
  }
  /* No grey flash on load (owner, 2026-12-14): the effects load alongside the
   * model and the view stays hidden until they are in, then fades up. Devices
   * that skip the effects (and a failed load) show the plain view at once. */
  const [fx, setFx] = useState<"wait" | "on" | "off">("wait");
  useEffect(() => setFx(canShade() ? "on" : "off"), []);
  /* Never wait on the effects for long: a slow connection that neither loads
   * nor fails them would keep the van hidden. After 4 s the plain view shows,
   * and the effects still fade in if they arrive. */
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), 4000);
    return () => window.clearTimeout(t);
  }, []);
  const showView = fx === "off" || shade || late;
  useEffect(() => {
    const el = viewer.current;
    if (!el) return;
    const onLoad = () => setLoaded(true);
    el.addEventListener("load", onLoad);
    return () => el.removeEventListener("load", onLoad);
  }, []);

  useEffect(() => {
    const el = viewer.current;
    if (!el || !loaded) return;
    // Whatever was chosen before the model loaded (a shared link, a return
    // visit) is simply there; so is everything for anyone who asked their
    // device for less motion.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timeScale = !placed.current || reduce ? 40 : 1;
    placed.current = true;
    const want = new Set(key ? key.split(",") : []);
    for (const c of want)
      if (!shown.current.has(c)) {
        el.detachAnimation(`${c}-out`, { fade: false });
        el.appendAnimation(`${c}-in`, { repetitions: 1, timeScale });
      }
    for (const c of shown.current)
      if (!want.has(c)) {
        el.detachAnimation(`${c}-in`, { fade: false });
        el.appendAnimation(`${c}-out`, { repetitions: 1, timeScale });
      }
    shown.current = want;
    // A part that leaves the van goes home shut, like the slide-out below.
    setActed((o) =>
      o.filter((id) => {
        const a = MODEL_ACTIONS[bed ?? ""]?.find((x) => x.id === id);
        if (!a?.piece || want.has(a.piece)) return true;
        el.detachAnimation(`${id}-open`, { fade: false });
        el.appendAnimation(`${id}-close`, { repetitions: 1, timeScale: 40 });
        return false;
      }),
    );
    // A slide-out that leaves the van goes home with it, so it comes back shut.
    if (!want.has("SS01"))
      setOpen((o) => {
        for (const n of o) {
          el.detachAnimation(`SS01-${n}-open`, { fade: false });
          el.appendAnimation(`SS01-${n}-close`, { repetitions: 1, timeScale: 40 });
        }
        return [];
      });
  }, [key, loaded]);

  /** Slides one tray out or back, and walks its dot along with it. */
  function toggleTray(n: number, z: number) {
    const el = viewer.current;
    if (!el) return;
    const [x, y] = [TRAY_DOT.x - TRAY_DOT.slide / 2, TRAY_DOT.y];
    focusOn(`tray-${n}`, [x, y, z], () => slideTray(el, n, z));
  }
  function slideTray(el: LineupViewerElement, n: number, z: number) {
    const opening = !open.includes(n);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.detachAnimation(`SS01-${n}-${opening ? "close" : "open"}`, { fade: false });
    el.appendAnimation(`SS01-${n}-${opening ? "open" : "close"}`, { repetitions: 1, timeScale: reduce ? 40 : 1 });
    setOpen((o) => (opening ? [...o, n] : o.filter((x) => x !== n)));
    const start = performance.now();
    const ms = reduce ? 0 : TRAY_DOT.seconds * 1000;
    const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2); // the clip's own curve
    const step = (now: number) => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1;
      const out = opening ? ease(t) : 1 - ease(t);
      el.updateHotspot({ name: `hotspot-tray-${n}`, position: trayDot(z, out) });
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Opens or shuts one moving part, and carries its dot along. */
  function toggleAction(a: ModelAction) {
    const el = viewer.current;
    if (!el) return;
    focusOn(a.id, along(a.path, 0.5), () => runAction(el, a));
  }
  function runAction(el: LineupViewerElement, a: ModelAction) {
    const opening = !acted.includes(a.id);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.detachAnimation(`${a.id}-${opening ? "close" : "open"}`, { fade: false });
    el.appendAnimation(`${a.id}-${opening ? "open" : "close"}`, { repetitions: 1, timeScale: reduce ? 40 : 1 });
    setActed((o) => (opening ? [...o, a.id] : o.filter((x) => x !== a.id)));
    const start = performance.now();
    const ms = reduce ? 0 : a.seconds * 1000;
    const step = (now: number) => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1;
      const f = opening ? t : 1 - t;
      el.updateHotspot({ name: `hotspot-${a.id}`, position: metres(along(a.path, f)), normal: metres(along(a.normals, f)) });
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  return (
    /* Square for the most room to look around (owner, 2026-10-27), but never
     * taller than the screen leaves under the header and the price bar. */
    <div
      className={
        big || fill
          ? "relative h-full w-full bg-offwhite"
          : "relative aspect-square max-h-[calc(100svh-15rem)] w-full rounded-2xl overflow-hidden bg-offwhite"
      }
    >
      <button
        type="button"
        onClick={onToggleBig}
        aria-label={big ? "Exit full screen" : "View full screen"}
        title={big ? "Exit full screen (Esc)" : "Full screen"}
        className="absolute right-3 top-3 z-10 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-navy shadow ring-1 ring-line hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {big ? (
            <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" />
          ) : (
            <path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6" />
          )}
        </svg>
      </button>
      <Script type="module" src={MODEL_VIEWER_SRC} strategy="afterInteractive" />
      {fx === "on" && (
        <Script
          type="module"
          src={EFFECTS_SRC}
          strategy="afterInteractive"
          onReady={() => setShade(true)}
          onError={() => setFx("off")}
        />
      )}
      <model-viewer
        ref={viewer}
        src={lineupModelFor(vanId, bed)}
        alt="Your van, built up as you choose"
        camera-orbit={orbit}
        /* The scroll wheel zooms (owner, 2026-10-12). The viewer's default
           closest distance is this framing itself, which would block zooming
           in, so allow down to 1.5 m. */
        min-camera-orbit="auto auto 1.5m"
        max-camera-orbit="auto 88deg 16m"
        camera-controls=""
        touch-action="pan-y"
        interaction-prompt="none"
        shadow-intensity="2.2"
        shadow-softness="0.6"
        exposure="1.05"
        environment-image={STUDIO_LIGHT}
        style={{ width: "100%", height: "100%", opacity: showView ? 1 : 0, transition: "opacity 300ms ease-out" }}
      >
        {shade && (
          <effect-composer render-mode="quality" msaa={4}>
            {/* The add-on's default reach (0.05) is sized for small props and
                barely shows on a van; 0.25 darkens under the uppers, inside
                the fridge and along the counter lip without dirtying walls. */}
            {/* Owner, 2026-12-14: the studio light left a grey wash, so the
                grade lifts contrast and saturation until the finishes pop. */}
            <color-grade-effect tonemapping="ACES_FILMIC" contrast={0.32} saturation={0.5} brightness={0.02} />
            <ssao-effect
              strength={4}
              ref={(el: HTMLElement | null) => {
                type Fx = { luminanceInfluence: number; samples: number; rings: number; ssaoMaterial: { radius: number; bias: number } };
                const fx = (el as unknown as { effects?: Fx[] })?.effects?.[0];
                if (fx) {
                  // A short reach keeps shadow in real corners. Bias 0.3 ignores gentle
                  // bends, so a mattress's rounded edge no longer shades its own top and
                  // reads hollow, while 90-degree corners keep their shadow. 32 samples
                  // stop the speckle on flat walls (owner, 2026-12-14).
                  fx.samples = 32;
                  fx.rings = 7;
                  fx.ssaoMaterial.radius = 0.1;
                  fx.ssaoMaterial.bias = 0.3;
                  fx.luminanceInfluence = 0.3; // default 0.7 lightens shadow on pale cabinets
                }
              }}
            />
          </effect-composer>
        )}
        {garage &&
          TRAYS.map(({ n, z }) => (
            <button
              key={n}
              type="button"
              slot={`hotspot-tray-${n}`}
              data-position={trayDot(z, open.includes(n) ? 1 : 0)}
              data-normal="0m 1m 0m"
              aria-label={`${open.includes(n) ? "Slide in" : "Slide out"} garage tray ${n}`}
              aria-pressed={open.includes(n)}
              onClick={() => toggleTray(n, z)}
              className="relative grid place-items-center h-7 w-7 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy rounded-full"
            >
              <span aria-hidden="true" className="absolute h-4 w-4 rounded-full bg-gold opacity-75 motion-safe:animate-ping" />
              <span aria-hidden="true" className="relative h-3.5 w-3.5 rounded-full bg-gold ring-2 ring-white shadow" />
            </button>
          ))}
        {actions.map((a) => {
          const on = acted.includes(a.id);
          return (
            <button
              key={a.id}
              type="button"
              slot={`hotspot-${a.id}`}
              data-position={metres(on ? a.path[a.path.length - 1] : a.path[0])}
              data-normal={metres(on ? a.normals[a.normals.length - 1] : a.normals[0])}
              aria-label={a.labels[on ? 1 : 0]}
              title={a.labels[on ? 1 : 0]}
              aria-pressed={on}
              onClick={() => toggleAction(a)}
              className="relative grid place-items-center h-7 w-7 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy rounded-full"
            >
              <span aria-hidden="true" className="absolute h-4 w-4 rounded-full bg-gold opacity-75 motion-safe:animate-ping" />
              <span aria-hidden="true" className="relative h-3.5 w-3.5 rounded-full bg-gold ring-2 ring-white shadow" />
            </button>
          );
        })}
      </model-viewer>
      {/* The page's hints sit under the stage, out of sight in full screen. */}
      {(big || fill) && (
        <div className={`pointer-events-none absolute inset-x-0 bottom-4 justify-center px-4 ${fill && !big ? "hidden sm:flex" : "flex"}`}>
          <ViewerLegend className="rounded-full bg-white/90 px-5 py-2 shadow ring-1 ring-line" />
        </div>
      )}
    </div>
  );
}

/* A first visit opens on a short welcome (owner, 2026-12-17): what the
 * designer is, what a buyer can do in it, what they leave with, and how to
 * drive the 3D view. Once closed, by any route, it stays closed on this
 * browser. A native <dialog> gives the focus trap, Esc and backdrop. */
function WelcomeDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem(WELCOME_KEY)) return;
    } catch {
      return; // storage blocked: skip it rather than show it on every visit
    }
    ref.current?.showModal();
  }, []);
  const seen = () => {
    try {
      localStorage.setItem(WELCOME_KEY, "1");
    } catch {
      // Non-fatal.
    }
  };
  const tick = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 shrink-0 text-navy">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
  const list = (items: string[]) => (
    <ul className="mt-2 space-y-1.5 text-sm text-steel">
      {items.map((t) => (
        <li key={t} className="flex gap-2">
          {tick}
          {t}
        </li>
      ))}
    </ul>
  );
  return (
    <dialog
      ref={ref}
      aria-labelledby="welcome-title"
      onClose={seen}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-auto w-[min(40rem,calc(100%-2rem))] max-h-[calc(100svh-2rem)] overflow-y-auto rounded-2xl bg-paper p-0 text-navy shadow-2xl backdrop:bg-navy/60 backdrop:backdrop-blur-sm"
    >
      <div className="relative p-6 sm:p-8">
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="Close"
          className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full text-steel hover:bg-offwhite hover:text-navy focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        <p className="text-xs font-semibold uppercase tracking-widest text-steel">Welcome</p>
        <h2 id="welcome-title" className="brand-heading mt-1 text-2xl sm:text-3xl">
          Design Your Camper Van
        </h2>
        <p className="mt-3 text-steel">
          Build your Papago Sprinter piece by piece, watch it come together in 3D, and leave with a priced Build
          Sheet for the van you actually want.
        </p>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <section>
            <h3 className="font-semibold">What you can do</h3>
            {list([
              "Pick your bed, shower or closet, living room and kitchen",
              "Add extras and upgrades, priced as you go",
              "Click or tap a yellow dot to open a cabinet, fold the table or lower the bed",
              "Go full screen and keep building on the big view",
            ])}
          </section>
          <section>
            <h3 className="font-semibold">What you get</h3>
            {list([
              "A van laid out around how you travel",
              "Your dream van in 3D before a single cut is made",
              "A full Build Sheet with every option priced",
            ])}
          </section>
        </div>
        <section className="mt-6 flex items-center gap-4 rounded-xl bg-offwhite px-4 py-3">
          <div className="flex-1">
            <h3 className="text-center text-sm font-semibold">Getting around the 3D view</h3>
            <ViewerLegend className="mt-2" />
          </div>
          <MouseDemo />
        </section>
        <button
          type="button"
          onClick={() => ref.current?.close()}
          className="mt-6 w-full rounded-full bg-gold px-6 py-3 font-semibold text-navy hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy"
        >
          Start Designing &rarr;
        </button>
      </div>
    </dialog>
  );
}

/* A mouse that shows its three moves in turn (owner, 2026-12-17): the left
 * button lights and the mouse sways (turn), the wheel lights and rolls (zoom),
 * the right button lights and the mouse slides (move). Timing lives in
 * globals.css (.mouse-demo). Hidden on touch screens, which have no mouse. */
function MouseDemo() {
  const tips = ["Left-click + drag: turn", "Scroll: zoom", "Right-click + drag: move"];
  return (
    <div className="mouse-demo hidden w-32 shrink-0 flex-col items-center [@media(pointer:fine)]:flex" aria-hidden="true">
      <svg viewBox="0 0 80 120" className="h-32 w-auto overflow-visible">
        <g className="mouse-body">
          <rect x="4" y="4" width="72" height="112" rx="36" fill="white" stroke="currentColor" strokeWidth="3" className="text-navy" />
          <path className="mouse-l" d="M40 5.5C20 5.5 5.5 20 5.5 40V52H40Z" fill="#F4D969" />
          <path className="mouse-r" d="M40 5.5C60 5.5 74.5 20 74.5 40V52H40Z" fill="#F4D969" />
          <path d="M40 4V52M4 52H76" stroke="currentColor" strokeWidth="3" className="text-navy" />
          <rect x="34" y="16" width="12" height="24" rx="6" fill="white" stroke="currentColor" strokeWidth="3" className="text-navy" />
          <rect className="mouse-w" x="35.5" y="17.5" width="9" height="21" rx="4.5" fill="#F4D969" />
          <rect className="mouse-w-tick" x="38.5" y="20" width="3" height="6" rx="1.5" fill="#303C47" />
        </g>
      </svg>
      <div className="relative mt-2 h-8 w-full text-center text-xs font-medium leading-tight text-navy">
        {tips.map((t, i) => (
          <span key={t} className={`mouse-tip mouse-tip-${i} absolute inset-0`}>
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

/* How to drive the 3D view, under it. Mouse wording by default; a touch
 * screen gets the finger gestures, since it has no wheel or right button. */
function ViewerLegend({ className = "mt-3" }: { className?: string }) {
  const touch = useSyncExternalStore(
    (change) => {
      const q = window.matchMedia("(pointer: coarse)");
      q.addEventListener("change", change);
      return () => q.removeEventListener("change", change);
    },
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false, // server render: mouse wording, corrected on the client
  );
  const items = touch
    ? [
        { icon: "drag", text: "Drag to turn" },
        { icon: "zoom", text: "Pinch to zoom" },
        { icon: "move", text: "Two fingers to move" },
      ]
    : [
        { icon: "drag", text: "Click and drag to turn" },
        { icon: "zoom", text: "Scroll wheel to zoom" },
        { icon: "move", text: "Right-click and drag to move" },
      ];
  return (
    <ul aria-label="How to use the 3D view" className={`${className} flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-steel`}>
      {items.map((it) => (
        <li key={it.icon} className="flex items-center gap-2">
          <LegendIcon kind={it.icon} />
          {it.text}
        </li>
      ))}
    </ul>
  );
}

function LegendIcon({ kind }: { kind: string }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (kind === "zoom")
    return (
      <svg {...common}>
        <rect x="7" y="3" width="10" height="17" rx="5" />
        <path d="M12 6.5v3" strokeWidth={2.2} />
      </svg>
    );
  if (kind === "move")
    return (
      <svg {...common}>
        <path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v4.5h-4.5" />
    </svg>
  );
}

/* Where the camera sits for each modular step: behind for the bed, across
 * the aisle for the driver side, and from the cab for the passenger side,
 * where looking across the aisle the driver-side cabinets would block it. */
const STAGE_ORBIT: Record<number, string> = {
  [BED_STEP]: "-40deg 64deg 70%",
  [DRIVER_STEP]: "-20deg 52deg 75%",
  [PASSENGER_STEP]: "115deg 55deg 60%",
  [EXTRAS_STEP]: "-40deg 55deg 75%",
};

/**
 * Upgrades: yes-or-no extras with their prices. Picking one that needs
 * another (the winch needs the bumper) adds both, and dropping the base drops
 * what hangs off it; toggleOption() does that, so this only lists and asks.
 */
/** The workbook's upgrades that fit this van, minus the van's own options. */
function upgradesFor(catalog: Catalog, vanLengthId: string | null) {
  const van = getVanLength(catalog, vanLengthId ?? "");
  return catalog.options.filter((o) => o.categoryId === UPGRADES_CATEGORY_ID && o.group !== "Van" && fitsVan(o, van));
}
/* One Equipment page (owner, 2026-12-14): each upgrade sits in the same
 * section as the base items it relates to; groups with no base items
 * (Roof, Seating and so on) get their own section after them. */
const UPGRADE_HOME: Record<string, string> = {
  Power: "Electricity", Climate: "Heating/Cooling", Bathroom: "Plumbing", Water: "Plumbing",
  Kitchen: "Kitchen", "Sleeping and Storage": "Storage",
};
const sectionOf = (o: Option) => { const g = o.group ?? "Upgrades"; return UPGRADE_HOME[g] ?? g; };
const SECTION_LABEL: Record<string, string> = { Electricity: "Electrical" };
function equipmentSections(catalog: Catalog, vanLengthId: string | null) {
  const base = baseItemsFor(catalog, vanLengthId).map((b) => b.category);
  return [...new Set([...base, ...upgradesFor(catalog, vanLengthId).map(sectionOf)])];
}

/** Which wizard phase each piece belongs to, for the Show toggles. */
const PHASES = ["Bed", "Driver Side", "Passenger Side", "Extras"];
const phaseOf = (code: string) =>
  /^BC/.test(code) ? "Bed" : /^(SH|LR)/.test(code) ? "Driver Side" : /^(PK|FT|PI|PU)/.test(code) ? "Passenger Side" : "Extras";

/** The pieces in the van at a step: the choices so far, plus the standard
 * kitchen once the passenger side is the subject or has been chosen (so a
 * restored link never shows uppers floating over nothing). Every bed is
 * part of its own model's chassis, so the bed itself is never a piece. */
function stageCodes(layout: Layout, step: number) {
  const picked = SLOTS.map((s) => layout.picks[s.id]).filter((c): c is string => !!c && !c.startsWith("BD"));
  const kitchen = step >= PASSENGER_STEP || layout.picks.PI || layout.picks.PU;
  return [...picked, ...(kitchen ? standardFor(layout).map((p) => p.code) : []), ...layout.extras];
}

const PANEL_TABS = [
  { step: BED_STEP, label: "Bed" },
  { step: DRIVER_STEP, label: "Driver" },
  { step: PASSENGER_STEP, label: "Passenger" },
  { step: EXTRAS_STEP, label: "Extras" },
];

/**
 * The build's choices floating over the full-screen 3D view (owner,
 * 2026-12-16). Drag it by its title bar anywhere on screen, close it with
 * the X, and bring it back with Edit build. Compact on purpose: a name, a
 * price and a dot; the full descriptions stay on the page.
 */
function BuildPanel({
  tab,
  onTab,
  groups,
  onDone,
}: {
  tab: number;
  onTab: (step: number) => void;
  groups: Record<number, { label: string; pieces: Piece[]; selected: string[]; multi?: boolean; onPick: (code: string) => void }[]>;
  onDone: () => void;
}) {
  const catalog = useCatalog();
  const [open, setOpen] = useState(true);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  // A new screen size (a phone turned, a window resized) puts it back home.
  useEffect(() => {
    const home = () => setAt({ x: 0, y: 0 });
    window.addEventListener("resize", home);
    return () => window.removeEventListener("resize", home);
  }, []);

  function startDrag(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { px: e.clientX, py: e.clientY, x: at.x, y: at.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function moveDrag(e: React.PointerEvent) {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    // Keep at least the title bar on screen.
    const x = d.x + e.clientX - d.px;
    const y = d.y + e.clientY - d.py;
    const left = r.left - at.x + x;
    const top = r.top - at.y + y;
    setAt({
      x: x - Math.min(0, left + r.width - 80) - Math.max(0, left - window.innerWidth + 80),
      y: y - Math.min(0, top) - Math.max(0, top - window.innerHeight + 48),
    });
  }

  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          setAt({ x: 0, y: 0 });
          setOpen(true);
        }}
        className="absolute right-16 top-3 z-10 flex h-10 items-center gap-2 rounded-full bg-gold px-4 text-sm font-semibold text-navy shadow ring-1 ring-black/10 hover:bg-gold-deep"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h10" />
        </svg>
        Edit build
      </button>
    );

  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Edit your build"
      style={{ transform: `translate(${at.x}px, ${at.y}px)` }}
      className="absolute inset-x-3 bottom-3 z-10 flex max-h-[45%] flex-col sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-16 sm:w-80 sm:max-h-[calc(100%-5rem)] overflow-hidden rounded-xl bg-white/95 shadow-2xl ring-1 ring-black/10 backdrop-blur"
    >
      <div
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={() => (drag.current = null)}
        className="flex cursor-grab touch-none select-none items-center gap-2 bg-navy px-3 py-2 text-white active:cursor-grabbing"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="opacity-60" aria-hidden="true">
          <circle cx="8" cy="6" r="1.6" /><circle cx="16" cy="6" r="1.6" /><circle cx="8" cy="12" r="1.6" /><circle cx="16" cy="12" r="1.6" /><circle cx="8" cy="18" r="1.6" /><circle cx="16" cy="18" r="1.6" />
        </svg>
        <p className="flex-1 text-sm font-semibold">Edit your build</p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close the build panel"
          title="Close"
          className="grid h-7 w-7 place-items-center rounded-full hover:bg-white/15"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div role="tablist" aria-label="Build steps" className="grid grid-cols-4 gap-1 border-b border-line p-1.5">
        {PANEL_TABS.map((t) => (
          <button
            key={t.step}
            type="button"
            role="tab"
            aria-selected={tab === t.step}
            onClick={() => onTab(t.step)}
            className={`rounded-md px-1 py-1.5 text-xs font-semibold transition-colors ${tab === t.step ? "bg-navy text-white" : "text-steel hover:bg-offwhite"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {(groups[tab] ?? []).map((g) =>
          g.pieces.length ? (
            <div key={g.label}>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-steel">{g.label}</p>
              <ul role={g.multi ? undefined : "radiogroup"} aria-label={g.label} className="space-y-1">
                {g.pieces.map((p) => {
                  const on = g.selected.includes(p.code);
                  const price = piecePrice(catalog.pricing.layout, p.code);
                  return (
                    <li key={p.code}>
                      <button
                        type="button"
                        role={g.multi ? "checkbox" : "radio"}
                        aria-checked={on}
                        onClick={() => g.onPick(p.code)}
                        className={`flex w-full items-center gap-2.5 rounded-md border px-2.5 py-2 text-left text-sm transition-colors ${on ? "border-gold bg-gold/15" : "border-line hover:border-steel/50"}`}
                      >
                        <span aria-hidden="true" className={`h-3 w-3 shrink-0 border ${g.multi ? "rounded" : "rounded-full"} ${on ? "border-gold bg-gold" : "border-steel/40"}`} />
                        <span className="flex-1 font-medium text-navy leading-tight">{p.name}</span>
                        <span className="text-xs text-steel">{price > 0 ? `+${formatPrice(price)}` : "+$0"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <p key={g.label} className="text-xs text-steel">Choose shower or no shower to see the living rooms that fit.</p>
          ),
        )}
      </div>
      <div className="border-t border-line p-2">
        <button type="button" onClick={onDone} className="w-full rounded-full bg-gold py-2 text-sm font-semibold text-navy hover:bg-gold-deep">
          Done, back to the page
        </button>
      </div>
    </div>
  );
}

/**
 * The four modular steps (owner, 2026-10-26): bed, driver side, passenger
 * side, add-ons. One component for all four so the 3D view stays mounted
 * between them and the van keeps building rather than reloading each step.
 */
function StepModular({
  step,
  vanId,
  layout,
  possessive,
  onChange,
  nav,
}: {
  step: number;
  vanId: string | null;
  layout: Layout;
  possessive: string;
  onChange: (change: (l: Layout) => Layout) => void;
  nav: React.ReactNode;
}) {
  const catalog = useCatalog();
  const choose = (id: Slot["id"]) => (code: string) => onChange((l) => pick(l, id, code));
  const { hintAt, passed } = useStepHints();
  const heading = {
    [BED_STEP]: {
      title: "Choose Your Bed",
      blurb: "The bed sets the shape of the van, and what fits around it.",
    },
    [DRIVER_STEP]: {
      title: "Choose Your Driver Side",
      blurb: "Shower or no shower first. It decides which living rooms fit beside it.",
    },
    [PASSENGER_STEP]: {
      title: "Choose Your Passenger Side",
      blurb: "The kitchenette and its fold-out table come on every van. Pick what goes under the counter and above it.",
    },
    [EXTRAS_STEP]: {
      title: "Add the Extras",
      blurb: "Each one is a simple yes or no. Leave them all off if you like.",
    },
  }[step]!;
  const living = livingRoomsFor(layout);
  /* Phases switched off in the 3D view, so a buyer can look at one part of
   * the van on its own (owner, 2026-10-26). View only: the build keeps them. */
  const [hidden, setHidden] = useState<string[]>([]);
  const [detail, setDetail] = useState<Option | null>(null);
  const details = (piece: Piece) => setDetail(pieceOption(piece, catalog));

  /* Full screen (owner, 2026-12-14). The browser's own full screen where it
   * has one; iPhone Safari has none for a page element, so there the frame
   * just covers the page. Esc or the button brings it back either way. The
   * frame holds the 3D view and the build panel together, so picking a new
   * bed (which remounts the view) does not drop out of full screen. */
  const frame = useRef<HTMLDivElement>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    const sync = () => setBig(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!big) return;
    // The sticky column around the frame is its own stacking context, so the
    // header and price bar would sit on top; lift the column while it is open.
    const column = frame.current?.parentElement;
    if (column) column.style.zIndex = "100";
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setBig(false);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      if (column) column.style.zIndex = "";
    };
  }, [big]);
  function toggleBig() {
    if (document.fullscreenElement) return void document.exitFullscreen();
    if (big) return setBig(false);
    if (frame.current?.requestFullscreen) frame.current.requestFullscreen().catch(() => setBig(true));
    else setBig(true);
  }
  /* The panel's tab, and the steps it stands for. The van shows everything up
   * to the furthest of the two, and the camera turns to the tab's side. */
  const [tab, setTab] = useState(step);
  useEffect(() => setTab(step), [step]);
  const shownStep = big ? Math.max(step, tab) : step;
  const codes = stageCodes(layout, shownStep).filter((c) => !hidden.includes(phaseOf(c)));

  /* Every choice on every modular step, for the full-screen panel (owner,
   * 2026-12-16: testers wanted to change the build without leaving it). */
  type Group = { label: string; pieces: Piece[]; selected: string[]; multi?: boolean; onPick: (code: string) => void };
  const groups: Record<number, Group[]> = {
    [BED_STEP]: [
      { label: "Bed", pieces: slot("BD").pieces, selected: [layout.picks.BD ?? ""], onPick: (c) => { choose("BD")(c); passed("bed", 0); } },
      ...(piecesFor("BC", layout).length
        ? [{ label: "Bed Cap", pieces: piecesFor("BC", layout), selected: [layout.picks.BC ?? ""], onPick: (c: string) => { choose("BC")(c); passed("bed", 1); } }]
        : []),
    ],
    [DRIVER_STEP]: [
      { label: "Shower", pieces: slot("SH").pieces, selected: [layout.picks.SH ?? ""], onPick: (c) => { choose("SH")(c); passed("driver", 0); } },
      { label: "Living Room", pieces: living, selected: [layout.picks.LR ?? ""], onPick: (c) => { choose("LR")(c); passed("driver", 1); } },
    ],
    [PASSENGER_STEP]: [
      { label: "Kitchenette Insert", pieces: piecesFor("PI", layout), selected: [layout.picks.PI ?? ""], onPick: (c) => { choose("PI")(c); passed("passenger", 0); } },
      { label: "Kitchen Uppers", pieces: piecesFor("PU", layout), selected: [layout.picks.PU ?? ""], onPick: (c) => { choose("PU")(c); passed("passenger", 1); } },
    ],
    [EXTRAS_STEP]: [
      { label: "Extras", pieces: extrasFor(layout), selected: layout.extras, multi: true, onPick: (c) => { onChange((l) => toggleExtra(l, c)); passed("extras", 0); } },
    ],
  };

  return (
    <section>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <StepHeading eyebrow={possessive} title={heading.title} blurb={heading.blurb} className="" />
        <div className="shrink-0 lg:pt-4">{nav}</div>
      </div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start">
        <div className="lg:sticky lg:top-44">
          <div role="group" aria-label="Show in the 3D view" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-steel mr-1">Show:</span>
            {PHASES.map((phase) => {
              const on = !hidden.includes(phase);
              return (
                <button
                  key={phase}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setHidden((h) => (on ? [...h, phase] : h.filter((x) => x !== phase)))}
                  className={`px-3 py-1 rounded-full border font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                    on ? "bg-navy border-navy text-white" : "border-steel/30 text-steel hover:border-steel"
                  }`}
                >
                  {phase}
                </button>
              );
            })}
          </div>
          {/* A new bed is a new model: remount so nothing carries over from the last one. */}
          <div ref={frame} className={big ? "fixed inset-0 z-[100] bg-offwhite" : undefined}>
            <LineupStage
              key={layout.picks.BD}
              vanId={vanId}
              bed={layout.picks.BD}
              codes={codes}
              orbit={STAGE_ORBIT[big ? tab : step]}
              big={big}
              onToggleBig={toggleBig}
            />
            {big && <BuildPanel tab={tab} onTab={setTab} groups={groups} onDone={toggleBig} />}
          </div>
          {!hasOwnLineup(vanId) && (
            <p className="mt-2 text-xs text-steel">
              The 3D view shows a Sprinter 170 until this van is drawn. Your pieces and price are for the van you chose.
            </p>
          )}
          <ViewerLegend />
        </div>

        <div className="space-y-8">
          {step === BED_STEP && (
            <>
              <div>
                {hintAt("bed", 0) && <MarkerHint lines={["Choose your", "bed configuration."]} />}
                <Choices onDetails={details} label="Bed" pieces={slot("BD").pieces} selected={layout.picks.BD} onSelect={(c) => { choose("BD")(c); passed("bed", 0); }} />
              </div>
              {piecesFor("BC", layout).length > 0 && (
                <div>
                  {hintAt("bed", 1) && <MarkerHint follow lines={["Now choose", "your bed cap."]} />}
                  <Choices onDetails={details} label="Bed Cap" pieces={piecesFor("BC", layout)} selected={layout.picks.BC} onSelect={(c) => { choose("BC")(c); passed("bed", 1); }} />
                </div>
              )}
            </>
          )}
          {step === DRIVER_STEP && (
            <>
              <div>
                {hintAt("driver", 0) && <MarkerHint lines={["Choose a shower", "or a large closet."]} />}
                <Choices onDetails={details} label="Shower" pieces={slot("SH").pieces} selected={layout.picks.SH} onSelect={(c) => { choose("SH")(c); passed("driver", 0); }} />
              </div>
              {living.length ? (
                <div>
                  {hintAt("driver", 1) && <MarkerHint follow lines={["Choose your living", "room configuration."]} />}
                  <Choices onDetails={details} label="Living Room" pieces={living} selected={layout.picks.LR} onSelect={(c) => { choose("LR")(c); passed("driver", 1); }} />
                </div>
              ) : (
                <p className="text-sm text-steel">Choose shower or no shower to see the living rooms that fit.</p>
              )}
            </>
          )}
          {step === PASSENGER_STEP && (
            <>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-widest text-steel mb-2">Comes Standard</h3>
                <ul aria-label="Comes standard" className="divide-y divide-line border-y border-line">
                  {standardFor(layout).map((piece) => (
                    <li key={piece.code} className="px-3 py-4 bg-white">
                      <span className="flex items-baseline justify-between gap-3">
                        <button type="button" onClick={() => details(piece)} className="brand-heading text-lg leading-tight text-left underline decoration-gold decoration-2 underline-offset-4 hover:text-steel">
                          {piece.name}
                        </button>
                        <span className="font-mono text-[11px] text-steel">{piece.code}</span>
                      </span>
                      <span className="block mt-1 text-sm text-charcoal">{catalog.pricing.layoutInfo?.[piece.code]?.whatItIs ?? piece.note}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                {hintAt("passenger", 0) && <MarkerHint lines={["Choose your", "kitchenette insert."]} />}
                <Choices onDetails={details} label="Kitchenette Insert" pieces={piecesFor("PI", layout)} selected={layout.picks.PI} onSelect={(c) => { choose("PI")(c); passed("passenger", 0); }} />
              </div>
              <div>
                {hintAt("passenger", 1) && <MarkerHint follow lines={["Choose kitchen uppers,", "with or without microwave."]} />}
                <Choices onDetails={details} label="Kitchen Uppers" pieces={piecesFor("PU", layout)} selected={layout.picks.PU} onSelect={(c) => { choose("PU")(c); passed("passenger", 1); }} />
              </div>
            </>
          )}
          {step === EXTRAS_STEP && (
            <div>
            {hintAt("extras", 0) && <MarkerHint lines={["Now you can add", "some goodies!"]} />}
            <ul aria-label="Extras" className="divide-y divide-line border-y border-line">
              {extrasFor(layout).map((piece) => {
                const on = layout.extras.includes(piece.code);
                return (
                  <li key={piece.code}>
                    <ChoiceRow piece={piece} on={on} role="checkbox" onDetails={details} onClick={() => { onChange((l) => toggleExtra(l, piece.code)); passed("extras", 0); }} />
                  </li>
                );
              })}
            </ul>
            </div>
          )}
        </div>
      </div>
      {detail && <Lightbox option={detail} onClose={() => setDetail(null)} />}
    </section>
  );
}

/** A floor plan piece as the details drawer shows it, from the workbook's Beds, Living and Kitchen tabs. */
function pieceOption(piece: Piece, catalog: Catalog): Option {
  const info = catalog.pricing.layoutInfo?.[piece.code];
  return {
    id: piece.code,
    categoryId: "",
    name: piece.name,
    type: "addon",
    price: piecePrice(catalog.pricing.layout, piece.code),
    whatItIs: info?.whatItIs ?? piece.note,
    whyYouNeedIt: info?.whyYouNeedIt,
  };
}

/** A pick-one list under a small heading. */
function Choices({
  label,
  pieces,
  selected,
  onSelect,
  onDetails,
}: {
  label: string;
  pieces: Piece[];
  selected?: string;
  onSelect: (code: string) => void;
  onDetails: (piece: Piece) => void;
}) {
  return (
    <div>
      <h3 className="text-xs font-bold uppercase tracking-widest text-steel mb-2">{label}</h3>
      <ul role="radiogroup" aria-label={label} className="divide-y divide-line border-y border-line">
        {pieces.map((piece) => (
          <li key={piece.code}>
            <ChoiceRow piece={piece} on={piece.code === selected} role="radio" onDetails={onDetails} onClick={() => onSelect(piece.code)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChoiceRow({
  piece,
  on,
  role,
  onClick,
  onDetails,
}: {
  piece: Piece;
  on: boolean;
  role: "radio" | "checkbox";
  onClick: () => void;
  onDetails: (piece: Piece) => void;
}) {
  const catalog = useCatalog();
  // Details sits beside the choice, not inside it: a button cannot hold a button.
  return (
    <div className="relative">
    <button
      type="button"
      role={role}
      aria-checked={on}
      onClick={onClick}
      className={`group w-full text-left flex gap-4 px-3 py-4 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
        on ? "bg-white" : "hover:bg-white/60"
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-1.5 h-3.5 w-3.5 shrink-0 border transition-colors ${role === "radio" ? "rounded-full" : "rounded"} ${
          on ? "border-gold bg-gold" : "border-steel/40 group-hover:border-steel"
        }`}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="brand-heading text-lg leading-tight">{piece.name}</span>
          <span className="shrink-0 text-right">
            <span className="block text-sm font-semibold text-navy">
              {piecePrice(catalog.pricing.layout, piece.code) > 0 ? `+${formatPrice(piecePrice(catalog.pricing.layout, piece.code))}` : "+$0"}
            </span>
            <span className="block font-mono text-[11px] text-steel">{piece.code}</span>
          </span>
        </span>
        <span className="block mt-1 pr-20 text-sm text-charcoal">{catalog.pricing.layoutInfo?.[piece.code]?.whatItIs ?? piece.note}</span>
      </span>
    </button>
    <button
      type="button"
      onClick={() => onDetails(piece)}
      aria-label={`Details: ${piece.name}`}
      className="absolute right-3 bottom-4 text-sm font-semibold text-navy underline decoration-gold decoration-2 underline-offset-4 hover:text-steel focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
    >
      Details
    </button>
    </div>
  );
}

function StepFloorPlan({
  selectedId,
  vanLengthId,
  possessive,
  onSelect,
}: {
  selectedId: string | null;
  vanLengthId: string | null;
  possessive: string;
  onSelect: (id: string) => void;
}) {
  const catalog = useCatalog();
  /* Only the plans the shop builds on this chassis. A plan with no lengths set
   * fits all of them, so an unconfigured catalog shows everything rather than
   * nothing. */
  const plans = vanLengthId
    ? catalog.floorPlans.filter((p) => planFitsLength(catalog, p.id, vanLengthId))
    : catalog.floorPlans;
  const chosenVan = vanLengthId ? getVanLength(catalog, vanLengthId) : undefined;
  /* The conversion on this van plus the van itself, so the card matches the
     total the buyer sees from here on. */
  const lengthDelta = (chosenVan?.priceDelta ?? 0) + (chosenVan?.vanPrice ?? 0);
  return (
    <section>
      <Script type="module" src={MODEL_VIEWER_SRC} strategy="afterInteractive" />
      <StepHeading
        eyebrow={possessive}
        title="Choose Your Floor Plan"
        blurb="Four layouts, each built to order on the van you picked. Pick the one that fits how you travel."
      />
      {/* Two by two: four plans, each big enough to read the 3D model. */}
      <div className="grid gap-6 sm:grid-cols-2">
        {plans.map((plan) => {
          const isSelected = plan.id === selectedId;
          return (
            <div
              key={plan.id}
              className={`group bg-white rounded-lg overflow-hidden border-2 transition-all hover:shadow-lg ${
                isSelected
                  ? "border-gold shadow-lg"
                  : "border-transparent hover:border-sky/40"
              }`}
            >
              {/* Static until chosen, then the buyer can turn it. The card is
                  not one big <button> because a draggable viewer inside a
                  button is invalid and every drag would also fire a click. */}
              <div className="relative aspect-[16/10] bg-offwhite">
                <model-viewer
                  src={plan.model ?? FLOOR_PLAN_MODEL}
                  alt={`${plan.name} 3D layout`}
                  camera-orbit="35deg 65deg 70%"
                  max-camera-orbit="auto 88deg auto"
                  camera-controls={isSelected ? "" : undefined}
                  interaction-prompt={isSelected ? "auto" : "none"}
                  disable-zoom=""
                  touch-action="pan-y"
                  shadow-intensity="1.5"
                  shadow-softness="0.4"
                  exposure="0.9"
                  environment-image={STUDIO_LIGHT}
                  style={{ width: "100%", height: "100%" }}
                />
                {!isSelected && (
                  <button
                    onClick={() => onSelect(plan.id)}
                    aria-label={`Choose ${plan.name}`}
                    className="absolute inset-0 cursor-pointer"
                  />
                )}
              </div>
              <button
                onClick={() => onSelect(plan.id)}
                aria-pressed={isSelected}
                className="block w-full text-left p-5"
              >
                <h3 className="brand-heading text-xl">{plan.name}</h3>
                <p className="mt-1 text-sm text-steel min-h-10">{plan.tagline}</p>
                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-steel">
                  {plan.specs.map((s) => (
                    <span key={s.label}>
                      <strong className="text-charcoal">{s.value}</strong> {s.label}
                    </span>
                  ))}
                </div>
                <p className="mt-4 text-sm font-bold text-navy">
                  {formatPrice(plan.basePrice + lengthDelta)}
                </p>
                <p className="text-xs text-steel">Van and conversion</p>
              </button>
            </div>
          );
        })}
      </div>

      <p className="mt-6 text-sm text-steel max-w-3xl">{VAN_NOTE}</p>
    </section>
  );
}

/* On-screen arrows, for phones and tablets with no keyboard. Hold to keep
 * walking: one step every 60ms while the pointer is down. */
function WalkPad({ onStep }: { onStep: (forward: number, turn: number) => void }) {
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const hold = (forward: number, turn: number, label: string, glyph: string, cls: string) => (
    <button
      type="button"
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault();
        stop();
        onStep(forward, turn);
        timer.current = setInterval(() => onStep(forward, turn), 60);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      className={`${cls} grid place-content-center w-10 h-10 rounded-md bg-navy/85 text-white text-lg select-none touch-none hover:bg-navy`}
    >
      {glyph}
    </button>
  );
  return (
    <div className="absolute right-4 bottom-4 grid grid-cols-3 grid-rows-2 gap-1">
      {hold(1, 0, "Walk forward", "\u2191", "col-start-2")}
      {hold(0, 1, "Turn left", "\u2190", "col-start-1 row-start-2")}
      {hold(-1, 0, "Walk back", "\u2193", "col-start-2 row-start-2")}
      {hold(0, -1, "Turn right", "\u2192", "col-start-3 row-start-2")}
    </div>
  );
}

function StepGallery({
  plan,
  onContinue,
}: {
  plan: FloorPlan;
  onContinue: () => void;
}) {
  const viewer = useRef<ModelViewerElement>(null);
  const [walking, setWalking] = useState(false);
  /* Where the walker is heading, kept here rather than read off the viewer:
   * the viewer glides toward each new pose, so reading it mid-glide loses
   * part of every step when a key is held. Radians. */
  const pose = useRef({ x: 0, z: 0, heading: 0, phi: Math.PI / 2 });
  const model = plan.model ?? FLOOR_PLAN_MODEL;
  const [map, setMap] = useState<WalkMap | null>(null);
  useEffect(() => {
    let live = true;
    loadWalkMap(model).then((m) => { if (live) setMap(m); });
    return () => { live = false; };
  }, [model]);

  /* The camera sits a centimetre behind its target, so orbiting the target
   * is turning your head, and moving the target is walking. */
  const place = useCallback(() => {
    const el = viewer.current;
    if (!el || !map) return;
    const { x, z, heading, phi } = pose.current;
    el.cameraTarget = `${x}m ${map.eye}m ${z}m`;
    el.cameraOrbit = `${heading}rad ${phi}rad 0.01m`;
  }, [map]);

  const walk = useCallback((forward: number, turn: number) => {
    const p = pose.current;
    if (!map) return;
    p.heading += (turn * WALK.turnDeg * Math.PI) / 180;
    // The camera looks from its orbit position toward the target, so
    // "forward" points away from where the orbit angle puts the camera.
    const dx = -Math.sin(p.heading) * forward * WALK.step;
    const dz = -Math.cos(p.heading) * forward * WALK.step;
    // Blocked head-on, slide along whatever is in the way rather than stop dead.
    if (map.open(p.x + dx, p.z + dz)) { p.x += dx; p.z += dz; }
    else if (map.open(p.x + dx, p.z)) p.x += dx;
    else if (map.open(p.x, p.z + dz)) p.z += dz;
    place();
  }, [place, map]);

  /* Dragging to look around changes the heading; pick it up so the next
   * step goes where the buyer is now facing. */
  useEffect(() => {
    const el = viewer.current;
    if (!el || !walking) return;
    const onChange = (e: Event) => {
      if ((e as CustomEvent<{ source: string }>).detail.source !== "user-interaction") return;
      const { theta, phi } = el.getCameraOrbit();
      pose.current.heading = theta;
      pose.current.phi = phi;
    };
    el.addEventListener("camera-change", onChange);
    return () => el.removeEventListener("camera-change", onChange);
  }, [walking]);

  const enterWalk = () => {
    if (!map) return;
    const [x, z] = map.start;
    pose.current = { x, z, heading: (map.heading * Math.PI) / 180, phi: (WALK.gaze * Math.PI) / 180 };
    setWalking(true);
  };
  // After the render that loosens the orbit limits, or the viewer clamps
  // the starting pose to the orbit view's limits.
  useEffect(() => {
    if (walking) place();
  }, [walking, place]);

  const exitWalk = useCallback(() => {
    const el = viewer.current;
    if (el) {
      el.cameraTarget = "auto auto auto";
      el.cameraOrbit = "35deg 65deg 70%";
    }
    setWalking(false);
  }, []);

  /* Capture phase, so the arrows reach us before the viewer's own orbit
   * keys and before the page scrolls. Only while walking. */
  useEffect(() => {
    if (!walking) return;
    const keys: Record<string, [number, number]> = {
      ArrowUp: [1, 0], w: [1, 0], ArrowDown: [-1, 0], s: [-1, 0],
      ArrowLeft: [0, 1], a: [0, 1], ArrowRight: [0, -1], d: [0, -1],
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return exitWalk();
      const k = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!k) return;
      e.preventDefault();
      e.stopPropagation();
      walk(...k);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [walking, walk, exitWalk]);

  return (
    <section>
      <Script type="module" src={MODEL_VIEWER_SRC} strategy="afterInteractive" />
      <StepHeading
        eyebrow="Layout"
        title={`Explore the ${plan.name}`}
        blurb="Take a closer look at the layout from every angle, then see everything that comes in it."
      />

      {/* One model the buyer turns, in place of the eight fixed views. The
          gallery stays in the catalog, unused by the storefront, until the
          shop decides it is not needed. */}
      <div className="relative aspect-[2/1] bg-offwhite rounded-lg overflow-hidden">
        <model-viewer
          ref={viewer}
          src={model}
          alt={`${plan.name} 3D layout`}
          camera-orbit="35deg 65deg 70%"
          /* Walking: head turns all the way round and tilts up and down, the
             distance is pinned at a centimetre, and scroll-zoom is off so it
             cannot pull the camera out of your head. */
          min-camera-orbit={walking ? "-Infinity 35deg 0.01m" : "auto auto auto"}
          max-camera-orbit={walking ? "Infinity 145deg 0.01m" : "auto 88deg auto"}
          field-of-view={walking ? "70deg" : "auto"}
          disable-zoom={walking ? "" : undefined}
          camera-controls=""
          touch-action="pan-y"
          shadow-intensity="1.5"
          shadow-softness="0.4"
          exposure="0.9"
          environment-image={STUDIO_LIGHT}
          style={{ width: "100%", height: "100%" }}
        />
        <span className="pointer-events-none absolute left-4 bottom-4 px-3 py-1 rounded-full bg-navy/85 text-white text-xs font-bold uppercase tracking-widest">
          {walking ? (
            <>Drag to look<span className="hidden sm:inline"> · Arrows to walk · Esc to exit</span></>
          ) : (
            "Drag to rotate · Scroll to zoom"
          )}
        </span>
        {map && <button
          type="button"
          onClick={walking ? exitWalk : enterWalk}
          className="absolute right-4 top-4 px-4 py-2 rounded-full bg-gold text-navy text-xs font-bold uppercase tracking-widest shadow hover:bg-gold-deep transition-colors"
        >
          {walking ? "Exit walk-through" : "Walk inside"}
        </button>}
        {walking && <WalkPad onStep={walk} />}
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {plan.specs.map((s) => (
          <div key={s.label} className="bg-white rounded-lg p-5 text-center">
            <p className="text-2xl font-extrabold text-navy">{s.value}</p>
            <p className="text-xs uppercase tracking-widest text-steel mt-1">
              {s.label}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-8 flex justify-center">
        <button
          onClick={onContinue}
          className="px-10 py-4 rounded-full bg-gold text-navy text-sm font-semibold hover:bg-gold-deep transition-colors"
        >
          See the Equipment →
        </button>
      </div>
    </section>
  );
}

/**
 * One glyph per category, drawn inline so the package comparison needs no
 * icon dependency. 24x24 stroke paths, sized by the caller.
 */
const CATEGORY_ICON_PATHS: Record<string, string> = {
  electricity: "M13 2 4 14h6l-1 8 9-12h-6l1-8Z",
  plumbing: "M12 2.7s5.5 5.6 5.5 10a5.5 5.5 0 0 1-11 0c0-4.4 5.5-10 5.5-10Z",
  climate:
    "M10 14.8V5a2 2 0 1 1 4 0v9.8a4 4 0 1 1-4 0Z M12 17.5v.01",
  kitchen: "M6 2v9a2 2 0 0 0 2 2v9 M6 6h4 M10 2v9 M18 2c-1.5 2-2 4-2 6s.5 3 2 3v11",
  aesthetic:
    "M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.6-.2-1-.6-1.4-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h1.6A4.5 4.5 0 0 0 21 9.8C21 6 16.9 3 12 3Z",
  storage: "M3 7h18v13H3z M3 7l2-4h14l2 4 M9 12h6",
  sleeping: "M3 18v-6h18v6 M3 12V7 M21 18v2 M3 18v2 M7 12V9h4v3",
  exterior: "M2 19h20 M4 19 10 7l3.5 6.5L16 10l4 9",
  misc: "M6 12h.01 M12 12h.01 M18 12h.01",
};

function CategoryIcon({
  categoryId,
  className = "",
}: {
  categoryId: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {CATEGORY_ICON_PATHS[categoryId]
        ?.split(" M")
        .map((seg, i) => (
          <path key={i} d={i === 0 ? seg : `M${seg}`} />
        ))}
    </svg>
  );
}

/** Which categories a package actually touches, for the at-a-glance comparison. */
function categoriesUpgradedBy(catalog: Catalog, defaults: string[]): Set<string> {
  const ids = new Set<string>();
  for (const optionId of defaults) {
    const option = getOption(catalog, optionId);
    if (option) ids.add(option.categoryId);
  }
  return ids;
}

function PackageIconRow({ defaults }: { defaults: string[] }) {
  const catalog = useCatalog();
  const upgraded = categoriesUpgradedBy(catalog, defaults);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-1.5">
        {catalog.categories.map((c) => {
          const active = upgraded.has(c.id);
          return (
            <span
              key={c.id}
              title={
                active ? `${c.name}: upgraded` : `${c.name}: standard build`
              }
              className={`grid place-items-center w-8 h-8 rounded-md border transition-colors ${
                active
                  ? "bg-navy border-navy text-gold"
                  : "bg-transparent border-black/10 text-black/20"
              }`}
            >
              <CategoryIcon categoryId={c.id} className="w-4 h-4" />
              <span className="sr-only">
                {c.name}: {active ? "upgraded" : "standard"}
              </span>
            </span>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-steel">
        {upgraded.size === 0
          ? "Standard build across all 9 categories"
          : `Upgrades in ${upgraded.size} of ${catalog.categories.length} categories`}
      </p>
    </div>
  );
}

function StepPackage({
  floorPlanId,
  selectedId,
  onSelect,
}: {
  floorPlanId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const catalog = useCatalog();
  const packages = getPackages(catalog, floorPlanId);
  const plan = getFloorPlan(catalog, floorPlanId);

  return (
    <section>
      <StepHeading
        eyebrow={plan?.name ?? "Your Build"}
        title="Choose Your Trim Package"
        blurb={`Every trim package below is pre-configured to fit the ${plan?.name}. You can change any individual option afterward.`}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        {packages.map((pkg) => {
          const isSelected = pkg.id === selectedId;
          return (
            <button
              key={pkg.id}
              onClick={() => onSelect(pkg.id)}
              aria-pressed={isSelected}
              className={`text-left bg-white rounded-lg p-6 border-2 transition-all hover:shadow-lg flex flex-col ${
                isSelected ? "border-gold shadow-lg" : "border-transparent hover:border-sky/40"
              }`}
            >
              <h3 className="brand-heading text-xl">{pkg.name}</h3>
              <p className="mt-1 text-sm text-steel">{pkg.tagline}</p>
              <p className="mt-4 text-2xl font-extrabold text-navy">
                {pkg.priceDelta === 0 ? "+$0" : `+${formatPrice(pkg.priceDelta)}`}
              </p>

              <PackageIconRow defaults={pkg.defaults} />

              {/* Package-only components lead the list. They are unselectable,
                  so this card is the one place in the whole wizard a buyer
                  ever sees them; letting the "+N more" swallow them would make
                  a real part of the build invisible. */}
              <ul className="mt-5 space-y-1.5 text-sm flex-1 border-t border-black/5 pt-4">
                {pkg.defaults.length === 0 && (
                  <li className="text-steel">The core build, nothing added.</li>
                )}
                {[...pkg.defaults]
                  .sort((a, b) => {
                    const rank = (id: string) =>
                      getOption(catalog, id)?.selectable === false ? 0 : 1;
                    return rank(a) - rank(b);
                  })
                  .slice(0, 6)
                  .map((id) => {
                    const option = getOption(catalog, id);
                    const packageOnly = option?.selectable === false;
                    return (
                      <li key={id} className="flex gap-2 text-charcoal">
                        <span className="text-gold font-bold">✓</span>
                        <span>
                          {option?.name}
                          {packageOnly && (
                            <span className="text-steel"> · in this package</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                {pkg.defaults.length > 6 && (
                  <li className="text-steel pl-5">
                    + {pkg.defaults.length - 6} more
                  </li>
                )}
              </ul>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ColorSwatch({
  choice,
  active,
  onSelect,
}: {
  choice: ColorChoice;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className="group text-left w-[104px] shrink-0"
    >
      <span
        className={`block h-16 w-full rounded-md border-2 transition-all ${
          active
            ? "border-gold ring-2 ring-gold/30"
            : "border-black/10 group-hover:border-sky"
        }`}
        style={
          choice.hex2
            ? {
                backgroundImage: `repeating-linear-gradient(115deg, ${choice.hex} 0 7px, ${choice.hex2} 7px 13px)`,
              }
            : { backgroundColor: choice.hex }
        }
      />
      <span className="mt-1.5 block text-xs font-semibold text-charcoal leading-tight">
        {choice.name}
      </span>
      <span className="block text-[11px] text-steel">
        {choice.price === 0 ? "+$0" : `+${formatPrice(choice.price)}`}
      </span>
    </button>
  );
}

function ColorGroupPicker({
  group,
  activeChoiceId,
  onSelect,
}: {
  group: ColorGroup;
  activeChoiceId?: string;
  onSelect: (choiceId: string) => void;
}) {
  return (
    <div className="bg-white rounded-lg p-5">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <div>
          <h4 className="font-bold text-charcoal">{group.name}</h4>
          <p className="text-xs text-steel">{group.blurb}</p>
        </div>
        <p className="text-xs text-steel shrink-0">Choose one</p>
      </div>
      <div
        role="radiogroup"
        aria-label={group.name}
        className="flex gap-3 overflow-x-auto pb-1"
      >
        {group.choices.map((c) => (
          <ColorSwatch
            key={c.id}
            choice={c}
            active={c.id === activeChoiceId}
            onSelect={() => onSelect(c.id)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * One category rendered as a section, not a step.
 *
 * Six category steps meant six Next clicks through screens a buyer mostly did
 * not care about. They are sections on a single scrolling page now, which is
 * how every configurator worth copying does it: the buyer sees the whole shape
 * of the decision and jumps to the parts they have an opinion about.
 */
function CategorySection({
  category,
  floorPlanId,
  selected,
  onToggle,
  onExpand,
}: {
  category: Category;
  floorPlanId: string;
  selected: string[];
  onToggle: (id: string) => void;
  onExpand: (o: Option) => void;
}) {
  const catalog = useCatalog();
  const options = selectableOptionsFor(catalog, category.id, floorPlanId);
  if (options.length === 0) return null;

  const included = options.filter((o) => o.type === "included");
  const upgrades = options.filter((o) => o.type === "upgrade");
  const addons = options.filter((o) => o.type === "addon");

  return (
    <section id={category.id} className="scroll-mt-28 pt-10 first:pt-0">
      <div className="border-b border-black/10 pb-3 mb-6">
        <h2 className="brand-heading text-2xl">{category.name}</h2>
        <p className="mt-1 text-sm text-steel">{category.blurb}</p>
      </div>

      {included.length > 0 && (
        <OptionGroup title="In your build">
          {included.map((o) => (
            <OptionCard
              key={o.id}
              option={o}
              state={isSuperseded(catalog, o.id, selected) ? "superseded" : "included"}
              selected={selected}
              onToggle={onToggle}
              onExpand={onExpand}
            />
          ))}
        </OptionGroup>
      )}

      {upgrades.length > 0 && (
        <OptionGroup title="Upgrade options">
          {upgrades.map((o) => (
            <OptionCard
              key={o.id}
              option={o}
              state="choosable"
              selected={selected}
              onToggle={onToggle}
              onExpand={onExpand}
            />
          ))}
        </OptionGroup>
      )}

      {addons.length > 0 && (
        <OptionGroup title="Add-ons">
          {addons.map((o) => (
            <OptionCard
              key={o.id}
              option={o}
              state="choosable"
              selected={selected}
              onToggle={onToggle}
              onExpand={onExpand}
            />
          ))}
        </OptionGroup>
      )}
    </section>
  );
}

/** Colours get their own step, the way the reference configurator does it. */
function StepColors({
  floorPlanId,
  selected,
  colors,
  onToggle,
  onColor,
}: {
  floorPlanId: string;
  selected: string[];
  colors: Record<string, string>;
  onToggle: (id: string) => void;
  onColor: (groupId: string, choiceId: string) => void;
}) {
  const catalog = useCatalog();
  const groups = colorGroupsFor(catalog, COLOR_CATEGORY);
  const category = catalog.categories.find((c) => c.id === COLOR_CATEGORY);
  const [expanded, setExpanded] = useState<Option | null>(null);

  return (
    <section>
      <StepHeading
        eyebrow="Colors"
        title="Choose Your Finishes"
        blurb={category?.blurb ?? "Cabinetry, flooring, walls and countertops."}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <ColorGroupPicker
            key={g.id}
            group={g}
            activeChoiceId={colors[g.id]}
            onSelect={(choiceId) => onColor(g.id, choiceId)}
          />
        ))}
      </div>

      {/* Finish products, the ones that are a yes or no rather than a swatch. */}
      {category && (
        <div className="mt-10">
          <CategorySection
            category={{ ...category, name: "Finish Upgrades", blurb: "" }}
            floorPlanId={floorPlanId}
            selected={selected}
            onToggle={onToggle}
            onExpand={setExpanded}
          />
        </div>
      )}

      {expanded && <Lightbox option={expanded} onClose={() => setExpanded(null)} />}
    </section>
  );
}

/** Every remaining category, on one page, with a jump nav. */
function StepOptions({
  floorPlanId,
  selected,
  onToggle,
}: {
  floorPlanId: string;
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const catalog = useCatalog();
  const [expanded, setExpanded] = useState<Option | null>(null);
  const sections = catalog.categories.filter(
    (c) =>
      c.id !== COLOR_CATEGORY &&
      selectableOptionsFor(catalog, c.id, floorPlanId).length > 0,
  );

  return (
    <section>
      <StepHeading
        eyebrow="Options"
        title="Customize Your Build"
        blurb="Everything is on this page. Jump to what you care about and skip the rest; your trim package has already made a sensible choice everywhere."
      />

      {/* Jump nav rather than six separate steps. Sticky under the stepper so
          it stays reachable on a long page. */}
      <nav
        aria-label="Option categories"
        className="sticky top-[104px] z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2 bg-white/95 backdrop-blur border-b border-black/10"
      >
        <ul className="flex gap-1 overflow-x-auto text-xs">
          {sections.map((c) => (
            <li key={c.id} className="shrink-0">
              <a
                href={`#${c.id}`}
                className="block px-3 py-1.5 rounded-full whitespace-nowrap font-semibold uppercase tracking-wide text-steel hover:bg-offwhite"
              >
                {c.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {sections.map((c) => (
        <CategorySection
          key={c.id}
          category={c}
          floorPlanId={floorPlanId}
          selected={selected}
          onToggle={onToggle}
          onExpand={setExpanded}
        />
      ))}

      {expanded && <Lightbox option={expanded} onClose={() => setExpanded(null)} />}
    </section>
  );
}

/**
 * Everything that ships in the build, grouped by system, one card each. Phase
 * 1 has no upgrades, so this is the whole van: a card opens the drawer with
 * the brand, model, what it is and why it is there.
 */
function IncludedNav({ vanLengthId }: { floorPlanId: string; vanLengthId: string | null }) {
  const catalog = useCatalog();
  return (
    <nav aria-label="Categories" className="bg-white/95 backdrop-blur border-b border-black/10">
      <ul className="max-w-6xl mx-auto px-4 sm:px-6 py-2 flex gap-1 overflow-x-auto text-xs">
        {equipmentSections(catalog, vanLengthId).map((c) => (
          <li key={c} className="shrink-0">
            <a
              href={`#${anchorOf(c)}`}
              className="block px-3 py-1.5 rounded-full whitespace-nowrap font-semibold uppercase tracking-wide text-steel hover:bg-offwhite"
            >
              {SECTION_LABEL[c] ?? c}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * The base options, from the master pricing workbook (owner, 2026-10-30): the
 * same list in every van, grouped the way the workbook groups it, with the
 * lines for this van's size.
 */
// ponytail: the list is typed here, not in the workbook; move it there if it changes often.
const ELECTRICAL_PACKAGE: Option = {
  id: "electrical-package",
  categoryId: "Electricity",
  name: "Electrical Package",
  type: "included",
  price: 0,
  thumb: "/products/elec-solar-600.webp",
  whatItIs: "Everything that makes and stores power, installed and wired as one system:",
  list: [
    "2 x 400W rooftop solar panels",
    "460Ah Epoch lithium (LiFePO4) battery with battery monitor",
    "MPPT solar charge controller",
    "DC-DC charger, so driving charges the batteries",
    "3000W pure sine wave inverter/charger",
    "3 x 110V outlets with USB-A and USB-C",
    "30A shore power inlet and 25' cord",
    "Fusing, breakers, main disconnect and all wiring",
  ],
  whyYouNeedIt: "Run the fridge, fan, lights, cooktop and laptops for days off the grid, refilled by the sun, by driving, or by plugging in.",
  video: "https://youtu.be/9rOxgPO8khE",
};

function StepIncluded({
  vanLengthId,
  selected,
  onToggle,
}: {
  vanLengthId: string | null;
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const catalog = useCatalog();
  const [expanded, setExpanded] = useState<Option | null>(null);
  const items: Option[] = baseItemsFor(catalog, vanLengthId).map((b) => ({
    id: b.code,
    categoryId: b.category,
    name: `${b.qty > 1 ? `${b.qty}x ` : ""}${b.name}`,
    type: "included",
    price: 0,
    thumb: b.photo,
    manufacturer: b.manufacturer || undefined,
    model: b.model || undefined,
    whatItIs: b.whatItIs,
    whyYouNeedIt: b.whyYouNeedIt,
  }));
  /* Electrical is one package, not six parts a buyer has no opinion on
   * (owner, 2026-12-14). It takes the place of the first electrical item. */
  const elec = items.findIndex((o) => o.categoryId === "Electricity");
  if (elec >= 0) {
    items.splice(elec, 0, ELECTRICAL_PACKAGE);
    for (let i = items.length - 1; i > elec; i--) if (items[i].categoryId === "Electricity") items.splice(i, 1);
  }
  const van = getVanLength(catalog, vanLengthId ?? "");
  const total = catalog.pricing.base[van?.size === "short" ? "short" : "long"];
  const upgrades = upgradesFor(catalog, vanLengthId);
  const sections = equipmentSections(catalog, vanLengthId);
  const { hintAt, passed } = useStepHints();

  return (
    <section>
      <StepHeading
        eyebrow="Equipment"
        title="Equipment"
        blurb={`Each section starts with what comes in every Papago van at +$0 (${formatPrice(total)} of the price in all), then the upgrades you can add. Tap a photo for the details; the total updates as you go. Where an upgrade replaces something, the price is the difference.`}
      />
      {hintAt("equipment", 0) && (
        <div className="-mb-10 mt-2">
          <MarkerHint lines={["Choose any upgrades.", "Many items are included", "in your standard build."]} />
        </div>
      )}
      {sections.map((c) => (
        <section key={c} id={anchorOf(c)} className="scroll-mt-[260px] pt-6">
          <h2 className="brand-heading text-xl text-navy border-b border-black/10 pb-2 mb-4">{SECTION_LABEL[c] ?? c}</h2>
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.filter((o) => o.categoryId === c).map((o) => (
              <OptionCard key={o.id} option={o} state="included" selected={[]} onToggle={() => {}} onExpand={setExpanded} />
            ))}
            {upgrades.filter((o) => sectionOf(o) === c).map((o) => (
              <OptionCard key={o.id} option={o} state="choosable" selected={selected} onToggle={(id) => { onToggle(id); passed("equipment", 0); }} onExpand={setExpanded} />
            ))}
          </div>
        </section>
      ))}
      {expanded && <Lightbox option={expanded} onClose={() => setExpanded(null)} />}
    </section>
  );
}

function StepSummary({
  build,
  breakdown,
  customer,
  possessive,
  firstName,
}: {
  build: BuildState;
  breakdown: ReturnType<typeof priceBuild>;
  customer: Customer;
  possessive: string;
  firstName: string;
}) {
  const catalog = useCatalog();
  const plan = getFloorPlan(catalog, build.floorPlanId!);
  /* A modular van has no floor plan of its own; the plan behind it only
   * carries the conversion price. */
  const planName = build.layout ? "Custom Layout" : plan?.name;
  const van = build.vanLengthId ? getVanLength(catalog, build.vanLengthId) : undefined;
  // Base options still in force: an upgrade that replaces one takes its place.
  const replaced = new Set(build.selected.map((id) => getOption(catalog, id)?.replaces).filter(Boolean));
  const base = baseItemsFor(catalog, build.vanLengthId).filter((b) => !replaced.has(b.code));
  const [pdfState, setPdfState] = useState<"idle" | "working" | "error">("idle");
  const { hintAt, passed } = useStepHints();

  async function downloadBuildSheet() {
    setPdfState("working");
    try {
      const response = await fetch("/api/build-sheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ b: encodeBuild(build), ...customer }),
      });
      if (!response.ok) throw new Error(await response.text());

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        response.headers
          .get("Content-Disposition")
          ?.match(/filename="(.+)"/)?.[1] ?? "Papago-Build-Sheet.pdf";
      link.click();
      URL.revokeObjectURL(url);
      setPdfState("idle");
    } catch {
      setPdfState("error");
    }
  }

  return (
    <section>
      <StepHeading
        eyebrow={firstName ? `Almost done, ${firstName}` : "Almost done"}
        title={`${possessive} Sheet`}
        blurb="Review your van below. The total is the full conversion plus an average price for the van."
      />

      <div className="bg-white rounded-lg p-6 sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-black/10">
          <div>
            <h3 className="brand-heading text-2xl">{planName}</h3>
            <p className="text-sm text-steel">
              {van ? vanLabel(van) : ""}
              {build.layout ? <span className="font-mono"> · {fullCode(build.layout, catalog.pricing.vans[build.vanLengthId ?? ""]?.code)}</span> : null}
            </p>
          </div>
        </div>

        {build.layout && (
          <SummaryGroup title="Your Layout">
            {layoutLines(build.layout).map(({ label, piece }) => (
              <div key={piece.code} className="flex justify-between gap-4 py-1.5 text-sm">
                <span>
                  {label}: <span className="font-semibold">{piece.name}</span>
                </span>
                <span className="text-xs text-steel whitespace-nowrap">
                  {piecePrice(catalog.pricing.layout, piece.code) > 0 ? `+${formatPrice(piecePrice(catalog.pricing.layout, piece.code))}` : "+$0"}
                  <span className="ml-2 font-mono">{piece.code}</span>
                </span>
              </div>
            ))}
          </SummaryGroup>
        )}

        <LineItem label={van ? `${vanLabel(van)} (average price)` : "Van"} price={breakdown.vanPrice} />
        <LineItem label={`${planName} conversion`} price={breakdown.base + breakdown.lengthDelta} />
        {breakdown.layout > 0 && <LineItem label="Layout choices" price={breakdown.layout} />}

        {breakdown.upgrades.length > 0 && (
          <SummaryGroup title="Upgrades">
            {breakdown.upgrades.map(({ option, price }) => (
              <LineItem key={option.id} label={option.name} price={price} />
            ))}
          </SummaryGroup>
        )}

        {breakdown.colors.length > 0 && (
          <SummaryGroup title="Finishes">
            {breakdown.colors.map((c) => (
              <LineItem
                key={c.group}
                label={`${c.group}: ${c.choice}`}
                price={c.price}
              />
            ))}
          </SummaryGroup>
        )}

        {breakdown.addons.length > 0 && (
          <SummaryGroup title="Add-ons">
            {breakdown.addons.map(({ option, price }) => (
              <LineItem key={option.id} label={option.name} price={price} />
            ))}
          </SummaryGroup>
        )}

        <div className="mt-6 pt-4 border-t-2 border-navy flex items-baseline justify-between">
          <span className="brand-heading text-lg">Estimated Build Total</span>
          <span className="text-3xl font-extrabold text-navy">
            {formatPrice(breakdown.total)}
          </span>
        </div>
        <p className="mt-2 text-xs text-steel">
          {VAN_NOTE} Final pricing is confirmed after a build consultation.
        </p>

        {hintAt("sheet", 0) && (
          <div className="mt-6 -mb-6">
            <MarkerHint lines={["Confirm all of your selections,", "then download your", "build sheet and save!"]} />
          </div>
        )}
        <div className="mt-8 p-6 rounded-lg bg-cream text-center">
          <p className="brand-heading text-lg">Download Your Build Sheet</p>
          <p className="mt-1 text-sm text-steel">
            An itemized PDF of this exact configuration, every system spelled
            out, ready to bring to a build consultation.
          </p>
          <button
            onClick={() => { passed("sheet", 0); downloadBuildSheet(); }}
            disabled={pdfState === "working"}
            className="mt-4 px-8 py-3 rounded-full bg-gold text-navy text-sm font-semibold hover:brightness-95 disabled:opacity-60 disabled:cursor-wait transition"
          >
            {pdfState === "working"
              ? "Building your sheet…"
              : "Get My Build Sheet (PDF)"}
          </button>
          {pdfState === "error" && (
            <p className="mt-3 text-sm text-red-700">
              That did not download. Try once more, or call (480) 761-7175.
            </p>
          )}
        </div>
        {/* Everything the price buys: the base options from the workbook, by
            category, less any an upgrade replaces (owner, 2026-10-30). */}
        <div className="mt-8">
          <h3 className="brand-heading text-xl">Base Options In Every Van</h3>
          <p className="mt-1 text-sm text-steel">Every item below comes in the price, {base.length} in all.</p>
          {[...new Set(base.map((b) => b.category))].map((c) => (
            <div key={c} className="mt-6">
              <h4 className="text-xs font-bold uppercase tracking-widest text-navy border-b border-black/10 pb-1.5">{c}</h4>
              <ul className="mt-2 divide-y divide-black/5">
                {base.filter((b) => b.category === c).map((b) => (
                  <li key={b.code} className="py-2 flex justify-between gap-4 text-sm">
                    <span className="font-semibold text-charcoal">
                      {b.qty > 1 ? `${b.qty}x ` : ""}
                      {b.name}
                      {(b.manufacturer || b.model) && <span className="font-normal text-steel"> &middot; {[b.manufacturer, b.model].filter(Boolean).join(" ")}</span>}
                    </span>
                    <span className="text-xs text-steel shrink-0">+$0</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function StepHeading({
  eyebrow,
  title,
  blurb,
  className = "mb-8",
}: {
  eyebrow: string;
  title: string;
  blurb: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="text-xs font-bold uppercase tracking-widest text-sky">{eyebrow}</p>
      <h2 className="brand-heading text-3xl mt-1">{title}</h2>
      <p className="mt-2 text-steel max-w-2xl">{blurb}</p>
    </div>
  );
}

/**
 * A run of option cards under a small heading.
 *
 * Cards rather than list rows, following the reference configurator. A row
 * gives every option the same visual weight and buries the photograph at
 * thumbnail size; a card leads with the photograph, which is what someone
 * deciding between two water heaters actually wants to look at.
 */
function OptionGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-9">
      <h3 className="text-xs font-bold uppercase tracking-widest text-steel mb-3">
        {title}
      </h3>
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {children}
      </div>
    </div>
  );
}

/** 4:3 photo slot. Cover, so a card is the same height whatever it holds. */
function CardImage({
  option,
  onExpand,
}: {
  option: Option;
  onExpand: (option: Option) => void;
}) {
  if (!option.thumb) {
    return (
      <button
        type="button"
        onClick={() => onExpand(option)}
        aria-label={`More about ${option.name}`}
        className="aspect-[4/3] w-full rounded-md bg-offwhite grid place-items-center cursor-zoom-in"
      >
        <span className="text-steel/30 text-3xl font-bold">{option.name.charAt(0)}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onExpand(option)}
      aria-label={`More about ${option.name}`}
      className="relative aspect-[4/3] w-full rounded-md overflow-hidden bg-white cursor-zoom-in group"
    >
      <Image
        src={option.thumb}
        alt=""
        fill
        sizes="(max-width: 640px) 50vw, (max-width: 1280px) 25vw, 20vw"
        className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
      />
    </button>
  );
}

/**
 * One option.
 *
 * Included items are cards too, not a separate list. They are part of the van
 * whether or not the buyer picked them, and showing them the same way is how
 * someone sees what their trim package already bought.
 */
function OptionCard({
  option,
  state,
  selected,
  onToggle,
  onExpand,
  partCount = 0,
}: {
  option: Option;
  /** included: ships as standard. superseded: replaced by a chosen upgrade. */
  state: "choosable" | "included" | "superseded";
  selected: string[];
  onToggle: (id: string) => void;
  onExpand: (option: Option) => void;
  /** A system's part count, shown so a buyer knows there is more behind the card. */
  partCount?: number;
}) {
  const catalog = useCatalog();
  const checked = selected.includes(option.id);
  const requirement = option.requires?.[0];
  const requirementName = requirement ? getOption(catalog, requirement)?.name : undefined;
  const blocked = Boolean(requirement && !selected.includes(requirement));

  const border = checked
    ? "border-gold"
    : state === "superseded"
      ? "border-transparent"
      : "border-transparent hover:border-sky/40";

  return (
    <div
      className={`bg-white rounded-lg border-2 p-2.5 flex flex-col transition-colors ${border} ${
        state === "superseded" ? "opacity-45" : ""
      }`}
    >
      <CardImage option={option} onExpand={onExpand} />

      <p
        className={`mt-2.5 text-[13px] font-semibold leading-snug text-charcoal ${
          state === "superseded" ? "line-through" : ""
        }`}
      >
        {option.name}
      </p>

      {state === "superseded" && (
        <p className="mt-1 text-[11px] text-sky">Replaced by your upgrade</p>
      )}
      {partCount > 0 && (
        <button type="button" onClick={() => onExpand(option)} className="mt-1 text-left text-[11px] font-semibold text-sky hover:underline">
          {partCount} parts, see all
        </button>
      )}
      {blocked && state === "choosable" && (
        <p className="mt-1 text-[11px] text-steel">Needs {requirementName}</p>
      )}

      {/* Pushed to the bottom so price and control line up across a row
          regardless of how long the names above them run. */}
      <div className="mt-auto pt-3 flex items-center justify-between gap-2">
        <span className="text-[13px] font-bold text-navy">
          {state === "choosable" ? (option.price > 0 ? formatPrice(option.price) : "$0") : ""}
        </span>

        {state === "choosable" ? (
          <button
            type="button"
            onClick={() => onToggle(option.id)}
            aria-pressed={checked}
            className={`shrink-0 rounded border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
              checked
                ? "bg-navy border-navy text-white hover:bg-navy-deep"
                : "border-navy/40 text-navy hover:border-navy"
            }`}
          >
            {checked ? "Added" : "Add"}
          </button>
        ) : (
          <span className="shrink-0 rounded border border-black/10 bg-offwhite px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-steel">
            +$0
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Detail panel for one option.
 *
 * A drawer off the right edge rather than a centred modal. The grid stays
 * visible behind it, so someone comparing two water heaters can open one, read
 * it, close it and open the next without losing their place on a page that is
 * seven thousand pixels long.
 */
export function Lightbox({
  option,
  parts = [],
  onClose,
}: {
  option: Option | null;
  /** When the option is a system, the parts in it. */
  parts?: Option[];
  onClose: () => void;
}) {
  useEffect(() => {
    if (!option) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [option, onClose]);

  if (!option) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={option.name}>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-navy/45 cursor-default"
      />
      <aside className="absolute right-0 top-0 h-full w-full max-w-[440px] bg-white shadow-2xl overflow-y-auto">
        <div className="sticky top-0 flex justify-end p-3 bg-white">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-navy text-white text-lg leading-none hover:bg-navy-deep"
          >
            ×
          </button>
        </div>

        <div className="px-6 pb-10">
          {option.thumb && (
            <div className="relative aspect-[4/3] rounded-lg overflow-hidden bg-offwhite">
              <Image
                src={option.thumb}
                alt={option.name}
                fill
                sizes="440px"
                className="object-cover"
              />
            </div>
          )}

          <h2 className="brand-heading text-2xl mt-5">{option.name}</h2>

          {(option.manufacturer || option.model) && (
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {option.manufacturer && (
                <>
                  <dt className="font-bold uppercase tracking-wide text-[11px] text-steel pt-0.5">Manufacturer</dt>
                  <dd className="text-charcoal">{option.manufacturer}</dd>
                </>
              )}
              {option.model && (
                <>
                  <dt className="font-bold uppercase tracking-wide text-[11px] text-steel pt-0.5">Model</dt>
                  <dd className="text-charcoal">{option.model}</dd>
                </>
              )}
            </dl>
          )}

          {option.whatItIs && (
            <div className="mt-5">
              <h3 className="text-xs font-bold uppercase tracking-widest text-navy">What it is</h3>
              <p className="mt-1 text-[15px] leading-relaxed text-steel">{option.whatItIs}</p>
            </div>
          )}
          {option.list && (
            <ul className="mt-2 list-disc pl-5 space-y-1 text-[15px] leading-relaxed text-steel">
              {option.list.map((l) => <li key={l}>{l}</li>)}
            </ul>
          )}
          {option.video && (
            <a
              href={option.video}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-gold text-navy text-sm font-semibold hover:bg-gold-deep"
            >
              ▶ Watch: how our solar power works
            </a>
          )}
          {option.whyYouNeedIt && (
            <div className="mt-4">
              <h3 className="text-xs font-bold uppercase tracking-widest text-navy">Why you need it</h3>
              <p className="mt-1 text-[15px] leading-relaxed text-steel">{option.whyYouNeedIt}</p>
            </div>
          )}

          {!option.whatItIs && option.description && (
            <p className="mt-3 text-[15px] leading-relaxed text-steel">
              {option.description}
            </p>
          )}

          {parts.length > 0 && (
            <div className="mt-7">
              <h3 className="text-xs font-bold uppercase tracking-widest text-navy">What&rsquo;s in it ({parts.length})</h3>
              <ul className="mt-3 space-y-5">
                {parts.map((part) => (
                  <li key={part.id} className="flex gap-4">
                    <div className="relative w-24 h-[72px] shrink-0 rounded-md overflow-hidden bg-offwhite">
                      {part.thumb ? (
                        <Image src={part.thumb} alt={part.name} fill sizes="96px" className="object-cover" />
                      ) : (
                        <span className="absolute inset-0 grid place-items-center text-steel/30 text-2xl font-bold">{part.name.charAt(0)}</span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-charcoal leading-snug">{part.name}</p>
                      {(part.manufacturer || part.model) && (
                        <p className="text-xs text-steel mt-0.5">{[part.manufacturer, part.model].filter(Boolean).join(" \u00b7 ")}</p>
                      )}
                      {part.whatItIs && <p className="text-[13px] leading-relaxed text-steel mt-1.5">{part.whatItIs}</p>}
                      {part.whyYouNeedIt && (
                        <p className="text-[13px] leading-relaxed text-steel mt-1">
                          <strong className="text-charcoal">Why: </strong>
                          {part.whyYouNeedIt}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-5 text-sm font-bold text-navy">
            {option.type === "included"
              ? "+$0, comes in every van"
              : option.type === "upgrade"
                ? `${formatPrice(option.price)} to upgrade`
                : `${formatPrice(option.price)} to add`}
          </p>
        </div>
      </aside>
    </div>
  );
}

function SummaryGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-5">
      <h4 className="text-xs font-bold uppercase tracking-widest text-steel mb-1">
        {title}
      </h4>
      {children}
    </div>
  );
}

function LineItem({ label, price }: { label: string; price: number }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm border-b border-black/5">
      <span className="text-charcoal">{label}</span>
      <span className="text-steel whitespace-nowrap">{formatPrice(price)}</span>
    </div>
  );
}

function SummaryBar({
  breakdown,
  planName,
  vanLengthId,
  onGetBuildSheet,
  canFinish,
  atSummary,
}: {
  breakdown: ReturnType<typeof priceBuild>;
  planName?: string;
  vanLengthId: string | null;
  onGetBuildSheet: () => void;
  canFinish: boolean;
  atSummary: boolean;
}) {
  const catalog = useCatalog();
  // Shows from the moment a van is picked.
  if (!planName) return null;

  /* The sum, spelled out (owner, 2026-10-30): van + base options [+ the
   * buyer's choices] = total. The base options are in every van, so they
   * show from the van step on, even before a floor plan is picked. */
  const size = getVanLength(catalog, vanLengthId ?? "")?.size === "short" ? "short" : "long";
  const base = breakdown.base > 0 ? breakdown.base + breakdown.lengthDelta : catalog.pricing.base[size];
  const choices = breakdown.base > 0 ? breakdown.total - breakdown.vanPrice - breakdown.base - breakdown.lengthDelta : 0;
  const total = breakdown.vanPrice + base + choices;
  const parts = [
    `Van ${formatPrice(breakdown.vanPrice)}`,
    `Base options ${formatPrice(base)}`,
    ...(choices > 0 ? [`Your choices ${formatPrice(choices)}`] : []),
  ];

  return (
    <div className="fixed bottom-0 inset-x-0 z-30 bg-navy text-white shadow-[0_-4px_20px_rgba(0,0,0,0.25)]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-widest text-white/60 truncate">{planName}</p>
          <p className="leading-tight">
            <span className="hidden sm:inline text-sm text-white/80">{parts.join(" + ")} = </span>
            <span className="text-2xl font-extrabold">{formatPrice(total)}</span>
            <span className="ml-2 text-[11px] font-semibold uppercase tracking-widest text-gold align-middle">Total</span>
          </p>
        </div>
        {!atSummary && (
          <button
            onClick={onGetBuildSheet}
            disabled={!canFinish}
            className="shrink-0 px-5 sm:px-7 py-3 rounded-full bg-gold text-navy text-xs sm:text-sm font-semibold hover:bg-gold-deep transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Get Build Sheet
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Sample layout for review (owner, 2026-12-21): the 3D view across the whole
 * width, and every step as a section of one sidebar on the right, each
 * opening to its sub-sections, the running total and Continue at its foot.
 * Lives at /preview, unlinked and kept out of search, and sends nothing to
 * HubSpot. Bed through Extras and Equipment are live; Your Van and the Build
 * Sheet show what the real ones would hold. */
type PreviewRow = { code: string; name: string; price: number };
type PreviewSub = { label: string; rows: PreviewRow[]; selected: string[]; multi?: boolean; onPick?: (code: string) => void; note?: string };
type PreviewSection = { key: string; label: string; summary: string; orbit?: number; subs: PreviewSub[] };

export function LayoutPreview({ catalog }: { catalog: Catalog }) {
  const [build, setBuild] = useState<BuildState>(() => decodeBuild(catalog, "~~~~sprinter-170~BD01"));
  const layout = parseLayout(build.layout);
  const setLayout = (change: (l: Layout) => Layout) =>
    setBuild((b) => ({ ...b, layout: layoutCode(change(parseLayout(b.layout))) }));
  const choose = (id: Slot["id"]) => (code: string) => setLayout((l) => pick(l, id, code));
  const price = (code: string) => piecePrice(catalog.pricing.layout, code);
  const rows = (pieces: Piece[]) => pieces.map((p) => ({ code: p.code, name: p.name, price: price(p.code) }));
  const name = (code?: string) => (code ? (slot("BD").pieces.concat(...SLOTS.map((s) => s.pieces)).find((p) => p.code === code)?.name ?? code) : "Not chosen");

  const upgrades = upgradesFor(catalog, build.vanLengthId);
  const groups = [...new Set(upgrades.map((o) => o.group ?? "Other"))];
  const awd = build.selected.includes("VO01");
  const total = priceBuild(catalog, build).total;

  const sections: PreviewSection[] = [
    {
      key: "van",
      label: "Your Van",
      summary: `Sprinter 170, ${awd ? "AWD" : "2WD"}`,
      subs: [
        { label: "Van", rows: [{ code: "s170", name: 'Mercedes-Benz Sprinter 170", high roof', price: 0 }], selected: ["s170"] },
        {
          label: "Drive",
          rows: [
            { code: "2WD", name: "2WD", price: 0 },
            { code: "VO01", name: "AWD (4MATIC)", price: catalog.options.find((o) => o.id === "VO01")?.price ?? 0 },
          ],
          selected: [awd ? "VO01" : "2WD"],
          onPick: (id) => setBuild((b) => ((id === "VO01") !== b.selected.includes("VO01") ? toggleOption(catalog, b, "VO01") : b)),
        },
      ],
    },
    {
      key: "bed",
      label: "Bed",
      orbit: BED_STEP,
      summary: name(layout.picks.BD),
      subs: [
        { label: "Bed", rows: rows(slot("BD").pieces), selected: [layout.picks.BD ?? ""], onPick: choose("BD") },
        ...(piecesFor("BC", layout).length ? [{ label: "Bed Cap", rows: rows(piecesFor("BC", layout)), selected: [layout.picks.BC ?? ""], onPick: choose("BC") }] : []),
      ],
    },
    {
      key: "driver",
      label: "Driver Side",
      orbit: DRIVER_STEP,
      summary: layout.picks.LR ? name(layout.picks.LR) : name(layout.picks.SH),
      subs: [
        { label: "Shower or Closet", rows: rows(slot("SH").pieces), selected: [layout.picks.SH ?? ""], onPick: choose("SH") },
        { label: "Living Room", rows: rows(livingRoomsFor(layout)), selected: [layout.picks.LR ?? ""], onPick: choose("LR"), note: "Choose a shower or closet first." },
      ],
    },
    {
      key: "passenger",
      label: "Passenger Side",
      orbit: PASSENGER_STEP,
      summary: layout.picks.PI ? name(layout.picks.PI) : "Not chosen",
      subs: [
        { label: "Comes Standard", rows: rows(standardFor(layout)), selected: standardFor(layout).map((p) => p.code), multi: true },
        { label: "Kitchenette Insert", rows: rows(piecesFor("PI", layout)), selected: [layout.picks.PI ?? ""], onPick: choose("PI") },
        { label: "Kitchen Uppers", rows: rows(piecesFor("PU", layout)), selected: [layout.picks.PU ?? ""], onPick: choose("PU") },
      ],
    },
    {
      key: "extras",
      label: "Extras",
      orbit: EXTRAS_STEP,
      summary: layout.extras.length ? `${layout.extras.length} added` : "None yet",
      subs: [{ label: "Extras", rows: rows(extrasFor(layout)), selected: layout.extras, multi: true, onPick: (c) => setLayout((l) => toggleExtra(l, c)) }],
    },
    {
      key: "equipment",
      label: "Equipment",
      summary: `${build.selected.filter((id) => !DRIVETRAIN.has(id)).length} upgrades`,
      subs: groups.map((g) => ({
        label: g,
        rows: upgrades.filter((o) => (o.group ?? "Other") === g).map((o) => ({ code: o.id, name: o.name, price: o.price })),
        selected: build.selected,
        multi: true,
        onPick: (id: string) => setBuild((b) => toggleOption(catalog, b, id)),
      })),
    },
    {
      key: "sheet",
      label: "Build Sheet",
      summary: "Review and download",
      subs: [
        {
          label: "Your Choices",
          rows: SLOTS.map((s) => layout.picks[s.id]).filter((c): c is string => !!c).concat(layout.extras).map((c) => ({ code: c, name: name(c), price: price(c) })),
          selected: [],
          multi: true,
          note: "The real one lists every line, priced, with Download Build Sheet.",
        },
      ],
    },
  ];

  const [open, setOpen] = useState("bed");
  const at = sections.findIndex((s) => s.key === open);
  const orbitStep = sections.slice(0, at + 1).reverse().find((s) => s.orbit)?.orbit ?? BED_STEP;
  const codes = stageCodes(layout, orbitStep);
  const frame = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const sync = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleBig = () => (document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen?.());

  return (
    <CatalogContext.Provider value={catalog}>
      <div className="flex h-svh flex-col">
        <Header />
        <div ref={frame} className="relative flex-1 overflow-hidden bg-offwhite">
          {/* The van frames itself in the room left of the sidebar; the sidebar
              floats over the same backdrop, so it still reads as one view. */}
          <div className="absolute inset-x-0 top-0 bottom-[55%] sm:bottom-0 sm:right-[24.5rem]">
            <LineupStage key={layout.picks.BD} vanId="sprinter-170" bed={layout.picks.BD} codes={codes} orbit={STAGE_ORBIT[orbitStep].replace(/\S+%$/, "100%")} fill big={fs} onToggleBig={toggleBig} />
          </div>
          <aside
            aria-label="Your build"
            className="absolute inset-x-2 bottom-2 z-10 flex max-h-[54%] flex-col overflow-hidden rounded-2xl bg-navy text-white shadow-2xl sm:inset-x-auto sm:bottom-3 sm:right-3 sm:top-16 sm:max-h-none sm:w-[23rem]"
          >
            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {sections.map((s, i) => (
                <PreviewSectionView key={s.key} n={i + 1} section={s} open={open === s.key} onOpen={() => setOpen(open === s.key ? "" : s.key)} />
              ))}
            </div>
            <div className="border-t border-white/10 p-4">
              <p className="flex items-baseline gap-2">
                <span className="brand-heading text-2xl" style={{ color: "white" }}>{formatPrice(total)}</span>
                <span className="text-sm text-white/70">Est. build total</span>
              </p>
              <button
                type="button"
                onClick={() => setOpen(sections[Math.min(sections.length - 1, Math.max(0, at) + 1)].key)}
                className="mt-3 w-full rounded-full bg-gold py-3 font-semibold text-navy hover:brightness-95"
              >
                {at === sections.length - 1 ? "Download Build Sheet" : `Continue to ${sections[Math.min(sections.length - 1, Math.max(0, at) + 1)].label}`} &rarr;
              </button>
              <p className="mt-2 text-[11px] leading-snug text-white/55">Prices and features shown are current and may change.</p>
            </div>
          </aside>
        </div>
      </div>
    </CatalogContext.Provider>
  );
}

/** One main section: a numbered bar with the current pick, opening to its sub-sections. */
function PreviewSectionView({ n, section, open, onOpen }: { n: number; section: PreviewSection; open: boolean; onOpen: () => void }) {
  // Short sections open whole; a long one (Equipment) opens only its first group.
  const [shut, setShut] = useState<string[]>(() => (section.subs.length > 3 ? section.subs.slice(1).map((x) => x.label) : []));
  return (
    <section className={`rounded-xl ${open ? "bg-white/[0.06]" : ""}`}>
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={open}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left ${open ? "" : "hover:bg-white/[0.06]"}`}
      >
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${open ? "bg-gold text-navy" : "bg-white/10 text-white/80"}`}>
          {String(n).padStart(2, "0")}
        </span>
        <span className="flex-1 leading-tight">
          <span className="block text-sm font-bold uppercase tracking-wider">{section.label}</span>
          {!open && <span className="block truncate text-xs text-white/60">{section.summary}</span>}
        </span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="space-y-2 px-2.5 pb-3">
          {section.subs.map((sub) => {
            const subOpen = !shut.includes(sub.label);
            return (
              <div key={sub.label} className="rounded-lg bg-white text-navy">
                <button
                  type="button"
                  aria-expanded={subOpen}
                  onClick={() => setShut((x) => (subOpen ? [...x, sub.label] : x.filter((l) => l !== sub.label)))}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold"
                >
                  {sub.label}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true" className={`text-steel transition-transform ${subOpen ? "rotate-180" : ""}`}>
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>
                {subOpen && (
                  <ul className="space-y-1 px-2 pb-2">
                    {sub.rows.length === 0 && <li className="px-1 pb-1 text-xs text-steel">{sub.note}</li>}
                    {sub.rows.map((r) => {
                      const on = sub.selected.includes(r.code);
                      return (
                        <li key={r.code}>
                          <button
                            type="button"
                            disabled={!sub.onPick}
                            role={sub.multi ? "checkbox" : "radio"}
                            aria-checked={on}
                            onClick={() => sub.onPick?.(r.code)}
                            className={`flex w-full items-center gap-2.5 rounded-md border px-2.5 py-2 text-left text-sm transition-colors disabled:cursor-default ${on ? "border-gold bg-gold/15" : "border-line enabled:hover:border-steel/50"}`}
                          >
                            <span aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 border ${sub.multi ? "rounded" : "rounded-full"} ${on ? "border-gold bg-gold" : "border-steel/40"}`} />
                            <span className="flex-1 font-medium leading-tight">{r.name}</span>
                            <span className="text-xs text-steel">{sub.onPick ? `+${formatPrice(r.price)}` : "Included"}</span>
                          </button>
                        </li>
                      );
                    })}
                    {sub.rows.length > 0 && sub.note && sub.label === "Your Choices" && <li className="px-1 pt-1 text-xs text-steel">{sub.note}</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
