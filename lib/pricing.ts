import { isModular, layoutCode, layoutPrice, parseLayout } from "./modules";
import {
  defaultColors,
  getColorChoice,
  getOption,
  getFloorPlan,
  getPackages,
  getVanLength,
  defaultVanLength,
  planFitsLength,
  fitsVan,
  isAvailable,
  type Catalog,
  type Option,
} from "./catalog";

export interface Customer {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export interface BuildState {
  /** Step one. Null means the shortest van, which is what old links encode. */
  vanLengthId: string | null;
  floorPlanId: string | null;
  packageId: string | null;
  /** Selected upgrade and add-on ids. Included items are implicit. */
  selected: string[];
  /** groupId -> choiceId. Exactly one choice per colour group, always. */
  colors: Record<string, string>;
  /** The build code of a modular van (lib/modules.ts), e.g.
   * "BD01-BC02-DW01-DL02-PI01-PU01+SC01". Null on any other van. */
  layout: string | null;
}

/**
 * An empty build for a given catalog. This used to be a module constant, but
 * the colour defaults now come from whatever the shop has published, so it has
 * to be built per catalog.
 */
export function emptyBuild(catalog: Catalog): BuildState {
  return {
    vanLengthId: null,
    floorPlanId: null,
    packageId: null,
    selected: [],
    colors: defaultColors(catalog),
    layout: null,
  };
}

export const EMPTY_CUSTOMER: Customer = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
};

/**
 * Count the digits in a phone number so formatting does not matter.
 * Ten digits is a US number; eleven is the same number with a leading 1.
 */
export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Basic shape check only. Real validation happens server-side at submit. */
export function isValidCustomer(c: Customer): boolean {
  const digits = phoneDigits(c.phone);
  return (
    c.firstName.trim().length > 0 &&
    c.lastName.trim().length > 0 &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim()) &&
    digits.length >= 10 &&
    digits.length <= 15
  );
}

export interface PriceBreakdown {
  /** The van itself, from the dealer. Its own line on the Build Sheet. */
  vanPrice: number;
  /** The conversion on a short van. */
  base: number;
  /** What the chassis adds over the shortest van. Zero on a 144. */
  lengthDelta: number;
  packageDelta: number;
  /** What a Sprinter 170's layout pieces add over the standard picks. */
  layout: number;
  upgrades: { option: Option; price: number }[];
  addons: { option: Option; price: number }[];
  colors: { group: string; choice: string; price: number }[];
  total: number;
}

export function priceBuild(catalog: Catalog, state: BuildState): PriceBreakdown {
  const plan = state.floorPlanId ? getFloorPlan(catalog, state.floorPlanId) : undefined;
  const base = plan?.basePrice ?? 0;

  /* basePrice is the price on the shortest van, so the chassis is a delta on
   * top of it rather than a second base price per combination. Three lengths
   * times five plans would otherwise be fifteen numbers to keep in step. */
  const length = state.vanLengthId ? getVanLength(catalog, state.vanLengthId) : undefined;
  // The long-van extra is part of the conversion, so it only counts once a
  // plan is picked. Before that the total is the van alone.
  const lengthDelta = plan ? (length?.priceDelta ?? 0) : 0;
  const vanPrice = length?.vanPrice ?? 0;

  const pkg =
    state.floorPlanId && state.packageId
      ? getPackages(catalog, state.floorPlanId).find((p) => p.id === state.packageId)
      : undefined;
  const packageDelta = pkg?.priceDelta ?? 0;

  const upgrades: PriceBreakdown["upgrades"] = [];
  const addons: PriceBreakdown["addons"] = [];

  for (const id of state.selected) {
    const option = getOption(catalog, id);
    if (!option) continue;
    if (option.type === "upgrade") upgrades.push({ option, price: option.price });
    else if (option.type === "addon") addons.push({ option, price: option.price });
  }

  const colors: PriceBreakdown["colors"] = [];
  for (const group of catalog.colorGroups) {
    const choiceId = state.colors?.[group.id];
    const choice = choiceId ? getColorChoice(catalog, group.id, choiceId) : undefined;
    if (choice) {
      colors.push({ group: group.name, choice: choice.name, price: choice.price });
    }
  }

  // Like the long-van extra, part of the conversion: counts once there is one.
  const layout = plan ? layoutPrice(catalog.pricing.layout, state.layout) : 0;

  const extras = [...upgrades, ...addons, ...colors].reduce(
    (sum, e) => sum + e.price,
    0,
  );

  return {
    vanPrice,
    base,
    lengthDelta,
    packageDelta,
    layout,
    upgrades,
    addons,
    colors,
    total: vanPrice + base + lengthDelta + packageDelta + layout + extras,
  };
}

/**
 * Toggle an option, enforcing the compatibility rules.
 *
 * Selecting pulls in anything it `requires`, and drops anything it
 * `conflictsWith` or shares a `replaces` target with. Deselecting cascades to
 * options that required it, so you can never end up with a winch and no bumper.
 */
export function toggleOption(
  catalog: Catalog,
  state: BuildState,
  optionId: string,
): BuildState {
  const option = getOption(catalog, optionId);
  if (!option || !state.floorPlanId) return state;

  const selected = new Set(state.selected);

  if (selected.has(optionId)) {
    selected.delete(optionId);
    // Cascade: drop anything that depended on this.
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of [...selected]) {
        const dependent = getOption(catalog, id);
        if (dependent?.requires?.some((req) => !selected.has(req))) {
          selected.delete(id);
          changed = true;
        }
      }
    }
  } else {
    selected.add(optionId);

    for (const conflictId of option.conflictsWith ?? []) {
      selected.delete(conflictId);
    }

    // Two upgrades replacing the same base item are mutually exclusive.
    if (option.replaces) {
      for (const other of catalog.options) {
        if (
          other.id !== option.id &&
          other.replaces === option.replaces &&
          selected.has(other.id)
        ) {
          selected.delete(other.id);
        }
      }
    }

    for (const requiredId of option.requires ?? []) {
      const required = getOption(catalog, requiredId);
      if (required && isAvailable(required, state.floorPlanId)) {
        selected.add(requiredId);
      }
    }
  }

  return { ...state, selected: [...selected] };
}

export function setColor(
  state: BuildState,
  groupId: string,
  choiceId: string,
): BuildState {
  return { ...state, colors: { ...state.colors, [groupId]: choiceId } };
}

/** Applying a package replaces the current selections with its defaults. */
export function applyPackage(
  catalog: Catalog,
  state: BuildState,
  floorPlanId: string,
  packageId: string,
): BuildState {
  const pkg = getPackages(catalog, floorPlanId).find((p) => p.id === packageId);
  return {
    vanLengthId: state.vanLengthId,
    layout: state.layout,
    floorPlanId,
    packageId,
    // Filtered against the chosen plan, not taken as given. A trim package can
    // now be offered on several floor plans, so its defaults may name an
    // option that does not fit this one.
    selected: pkg
      ? pkg.defaults.filter((id) => {
          const option = getOption(catalog, id);
          return option ? isAvailable(option, floorPlanId) : false;
        })
      : [],
    colors: state.colors,
  };
}

/** Changing the floor plan drops selections that no longer fit. */
export function setFloorPlan(state: BuildState, floorPlanId: string): BuildState {
  if (state.floorPlanId === floorPlanId) return state;
  return {
    vanLengthId: state.vanLengthId,
    floorPlanId,
    packageId: null,
    selected: [],
    colors: state.colors,
    layout: state.layout,
  };
}

/**
 * Changing the length drops the floor plan if that plan is not built on it.
 * Same contract as setFloorPlan: never leave the build in a state the shop
 * cannot actually build.
 */
export function setVanLength(
  catalog: Catalog,
  state: BuildState,
  vanLengthId: string,
): BuildState {
  if (state.vanLengthId === vanLengthId) return state;
  // A layout belongs to one chassis, so a different van always starts over.
  const layout = isModular(vanLengthId) ? layoutCode(parseLayout(null)) : null;
  const keepsPlan =
    state.floorPlanId && planFitsLength(catalog, state.floorPlanId, vanLengthId);
  // An upgrade for one make (Sprinter AWD, a ProMaster bug screen) goes when the make does.
  const van = getVanLength(catalog, vanLengthId);
  const selected = state.selected.filter((id) => {
    const o = getOption(catalog, id);
    return !o || fitsVan(o, van);
  });
  if (keepsPlan) return { ...state, vanLengthId, layout, selected };
  return {
    ...state,
    vanLengthId,
    layout,
    floorPlanId: null,
    packageId: null,
    selected: [],
  };
}

/** An included item is superseded when an upgrade replacing it is selected. */
export function isSuperseded(
  catalog: Catalog,
  optionId: string,
  selected: string[],
): boolean {
  return selected.some((id) => getOption(catalog, id)?.replaces === optionId);
}

export function formatPrice(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

// ---------------------------------------------------------------------------
// URL state. Keeps builds shareable and resumable with no database.
// ---------------------------------------------------------------------------

export function encodeBuild(state: BuildState): string {
  if (!state.floorPlanId) return "";
  const colors = Object.entries(state.colors ?? {})
    .map(([g, c]) => `${g}:${c}`)
    .join(",");
  /* The length is appended last on purpose. Links shared before it existed
   * have four fields, and a missing fifth decodes as the shortest van, which
   * is what those builds were priced at. No old link changes price. */
  return [
    /* A van built piece by piece has no floor plan of its own: it only borrows
     * the first one for the conversion price (owner, 2026-12-17), so its link
     * leaves the plan out and decodeBuild borrows it back. */
    state.layout ? "" : state.floorPlanId,
    state.packageId ?? "",
    state.selected.join("."),
    colors,
    state.vanLengthId ?? "",
    /* Sixth and last for the same reason as the length: a link from before
     * modular vans simply has no layout. */
    state.layout ?? "",
  ].join("~");
}

export function decodeBuild(catalog: Catalog, raw: string | null): BuildState {
  if (!raw) return emptyBuild(catalog);
  const [planRaw, packageId, selectedRaw, colorsRaw, vanLengthRaw, layoutRaw] = raw.split("~");
  const floorPlanId =
    planRaw ||
    (layoutRaw && vanLengthRaw ? catalog.floorPlans.find((p) => planFitsLength(catalog, p.id, vanLengthRaw))?.id : undefined);
  if (!floorPlanId || !getFloorPlan(catalog, floorPlanId)) return emptyBuild(catalog);

  const selected = (selectedRaw ?? "")
    .split(".")
    .filter(Boolean)
    .filter((id) => {
      const option = getOption(catalog, id);
      return option && isAvailable(option, floorPlanId);
    });

  const colors = defaultColors(catalog);
  for (const pair of (colorsRaw ?? "").split(",").filter(Boolean)) {
    const [groupId, choiceId] = pair.split(":");
    if (groupId && choiceId && getColorChoice(catalog, groupId, choiceId)) {
      colors[groupId] = choiceId;
    }
  }

  /* An unknown or absent length falls back to the shortest van rather than to
   * null, so a hand-edited link cannot produce a build with no chassis. */
  const vanLengthId =
    vanLengthRaw && getVanLength(catalog, vanLengthRaw)
      ? vanLengthRaw
      : (defaultVanLength(catalog)?.id ?? null);

  // Re-read rather than trusted: unknown codes and a living room that does
  // not fit the shower fall away, and only a modular van carries a layout.
  const layout = isModular(vanLengthId) ? layoutCode(parseLayout(layoutRaw)) : null;

  return { vanLengthId, floorPlanId, packageId: packageId || null, selected, colors, layout };
}
