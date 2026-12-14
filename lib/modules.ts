/**
 * The modular build: the pieces a buyer picks, by the team's codes
 * (owner, 2026-10-26; claude.ai/artifact/YX4sDowV5Siyscyhn7sTSS).
 *
 * A layout is stored as its build code, the same line the team says on a
 * call: "BD01-BC02-SHY-LRSH02-PI01-PU01+SC01+SS01". Pick-one pieces in step
 * order joined by "-", each yes add-on with "+". The chassis prefix (S170-)
 * is left off because the van is already its own field of the build.
 *
 * The 3D model is one .glb per bed, made by `npm run modular-models`, with
 * a "<code>-in" and "<code>-out" animation for every piece.
 *
 * ponytail: hard-coded, one chassis. Move to a Payload collection when a
 * second chassis lands or the shop wants to edit names. Prices come from the
 * workbook's Beds, Living and Kitchen tabs; a code it does not list is $0.
 */
export interface Piece {
  code: string;
  name: string;
  note: string;
  /** The beds it is drawn for. Left out: all five. */
  beds?: string[];
}

export interface Slot {
  id: "BD" | "BC" | "SH" | "LR" | "PI" | "PU";
  title: string;
  pieces: Piece[];
}

/* Each bed is its own sheet in the SketchUp master (owner, 2026-12-14), and
 * a piece is offered with the beds whose sheet draws it. Pieces that look the
 * same to a buyer keep the same name; the code says which size fits. */
const FIXED = ["BD01", "BD02"]; // the two fixed beds, the only ones with a bed cap
const LONG = ["BD02", "BD04", "BD05"]; // the beds that take the 1.6 m counter
const NOT_KAIBAB = ["BD01", "BD02", "BD04", "BD05"];

export const SLOTS: Slot[] = [
  {
    id: "BD",
    title: "Bed",
    /* Mountain names (owner, 2026-12-14; papagovans.com/beds), always with
     * "The" in front. Codes are unchanged, so saved links still open. */
    pieces: [
      { code: "BD01", name: "The Pyrenees", note: "A fixed bed that sleeps across the van, with a full garage underneath." },
      { code: "BD02", name: "The Andes", note: "A fixed bed that runs front to back. Climb out at the foot, not over your partner." },
      { code: "BD03", name: "The Kaibab", note: "A bed on one side, a two-seat dinette on the other." },
      { code: "BD04", name: "The Basecamp", note: "Face-to-face seats by day, a bed by night." },
      { code: "BD05", name: "The Everest", note: "The bed rides up to the ceiling, and a full dinette appears underneath." },
    ],
  },
  {
    id: "BC",
    title: "Bed Cap",
    pieces: [
      { code: "BC01", name: "Open Bed Cap", note: "An open panel across the front of the bed", beds: FIXED },
      { code: "BC02", name: "Bed Cap with Door", note: "A panel across the front of the bed with a door", beds: FIXED },
    ],
  },
  /* Shower yes or no (SHY, SHN), and the living rooms that fit each: the
   * shower takes LRSH living rooms, no shower takes LRNSH (owner, 2026-10-27).
   * Both sides are spelled out: a bare LR01 is kept for a future living room
   * that fits either. */
  {
    id: "SH",
    title: "Shower",
    pieces: [
      { code: "SHY", name: "Shower and Toilet", note: "Enclosed shower with toilet" },
      { code: "SHN", name: "Tall Closet", note: "No shower. A floor-to-ceiling closet in its place" },
    ],
  },
  {
    id: "LR",
    title: "Living Room",
    pieces: [
      { code: "LRSH01", name: "Bench + Under-Counter Fridge", note: "Bench seat, fold-out table, under-counter fridge", beds: NOT_KAIBAB },
      { code: "LRSH02", name: "Bench + Tall Fridge", note: "Bench seat, fold-out table, tall fridge", beds: NOT_KAIBAB },
      { code: "LRSH03", name: "Galley + Under-Counter Fridge", note: "Counter and an under-counter fridge; the dinette is the seat", beds: ["BD03"] },
      { code: "LRSH04", name: "Galley + Tall Fridge", note: "Counter and a tall fridge; the dinette is the seat", beds: ["BD03"] },
      { code: "LRNSH01", name: "Long Bench + Drawers", note: "Longer bench, fold-out table, drawers, under-counter fridge", beds: NOT_KAIBAB },
      { code: "LRNSH02", name: "Long Bench + Tall Fridge", note: "Longer bench, fold-out table, drawers, tall fridge", beds: NOT_KAIBAB },
      { code: "LRNSH03", name: "Long Galley + Drawers", note: "Counter, drawers and an under-counter fridge", beds: ["BD03"] },
      { code: "LRNSH04", name: "Long Galley + Tall Fridge", note: "Counter, drawers and a tall fridge", beds: ["BD03"] },
    ],
  },
  {
    id: "PI",
    title: "Kitchenette Insert",
    pieces: [
      { code: "PI01", name: "Drawers", note: "Three drawers and a slim cupboard under the counter", beds: ["BD01"] },
      { code: "PI02", name: "Cupboard", note: "A double-door cupboard under the counter", beds: ["BD01"] },
      { code: "PI03", name: "Drawers and Cupboard", note: "Three drawers and a cupboard under the counter", beds: LONG },
      { code: "PI04", name: "Double Drawers", note: "Two stacks of drawers under the counter", beds: LONG },
      { code: "PI05", name: "Drawers", note: "Three drawers under the counter", beds: ["BD03"] },
      { code: "PI06", name: "Cupboard", note: "A cupboard under the counter", beds: ["BD03"] },
    ],
  },
  {
    id: "PU",
    title: "Kitchen Uppers",
    pieces: [
      { code: "PU01", name: "With Microwave", note: "Overhead cabinets with a built-in microwave", beds: ["BD01", "BD02", "BD03", "BD04"] },
      { code: "PU02", name: "Without Microwave", note: "Overhead cabinets, all storage", beds: ["BD01", "BD02", "BD03", "BD04"] },
      { code: "PU03", name: "With Microwave", note: "Shorter overhead cabinets with a built-in microwave", beds: ["BD05"] },
      { code: "PU04", name: "Without Microwave", note: "Shorter overhead cabinets, all storage", beds: ["BD05"] },
      { code: "PU05", name: "Deep, With Microwave", note: "Deeper overhead cabinets with a built-in microwave", beds: ["BD03"] },
      { code: "PU06", name: "Deep, Without Microwave", note: "Deeper overhead cabinets, all storage", beds: ["BD03"] },
    ],
  },
];

/** Yes-or-no add-ons, in the order they are asked. */
export const EXTRAS: Piece[] = [
  { code: "SC01", name: "Reading Lights", note: "A pair of reading lights above the bed" },
  { code: "OC01", name: "Bed Soft Cabinets", note: "Overhead cabinets above the bed, driver side", beds: ["BD01", "BD02", "BD03", "BD04"] },
  { code: "SS01", name: "Rear Garage Slide-Out", note: "A tray that pulls out the back doors", beds: ["BD01", "BD02", "BD03"] },
  { code: "WN01", name: "Bed Windows", note: "A pair of flared windows beside the bed", beds: LONG },
  { code: "ST01", name: "Stove Top", note: "A two-burner cooktop set into the counter" },
  { code: "CB01", name: "Sink Cutting Board", note: "A board that sits over the sink" },
  { code: "OHS1", name: "Overhead Shelf", note: "A shelf over the driver and passenger seats" },
  { code: "PT01", name: "Pop-Top", note: "A pop-top roof with a second bed up top" },
];

/** On every van, never a choice: the kitchenette counter sized for the bed
 * (the insert and uppers fit into it) and the fold-out table. */
export const STANDARD_PIECES: Piece[] = [
  { code: "PK01", name: "Kitchenette Counter", note: "The full counter with the sink. The insert you pick fits under it", beds: ["BD01"] },
  { code: "PK02", name: "Kitchenette Counter", note: "The counter with the sink. The insert you pick fits under it", beds: ["BD03"] },
  { code: "PK03", name: "Kitchenette Counter", note: "The counter with the sink. The insert you pick fits under it", beds: LONG },
  { code: "FT01", name: "Fold-Out Table", note: "Hinged to the end of the counter" },
];

/* Every van builds piece by piece: bed, then shower, then living room, then
 * the passenger side and extras (owner, 2026-10-30). There is no floor plan
 * picker. Each bed has its own model, made from its sheet of the master by
 * `npm run modular-models`; the extended 170 only adds length behind the
 * rear wheels, so it shares them, and a van not drawn yet borrows them. */
const DRAWN = ["sprinter-170", "sprinter-170x"];
export const lineupModelFor = (vanId: string | null, bed = "BD01") =>
  vanId ? `/models/sprinter-170-${bed}.glb` : undefined;
export const hasOwnLineup = (vanId: string | null) => Boolean(vanId && DRAWN.includes(vanId));
export const isModular = (vanId: string | null) => Boolean(vanId);

export interface Layout {
  /** slot id -> chosen code */
  picks: Partial<Record<Slot["id"], string>>;
  extras: string[];
}

const fits = (p: Piece, bed?: string) => !p.beds || !bed || p.beds.includes(bed);
/** A slot's pieces that fit the chosen bed. */
export const piecesFor = (id: Slot["id"], layout: Layout) => slot(id).pieces.filter((p) => fits(p, layout.picks.BD));
export const extrasFor = (layout: Layout) => EXTRAS.filter((p) => fits(p, layout.picks.BD));
export const standardFor = (layout: Layout) => STANDARD_PIECES.filter((p) => fits(p, layout.picks.BD));

/** "Y" or "N": the shower a piece goes with, read off its code (SHY, LRNSH02). */
const showerOf = (code = "") =>
  /^SH([YN])$/.exec(code)?.[1] ?? (code.startsWith("LRNSH") ? "N" : code.startsWith("LRSH") ? "Y" : undefined);

const slotOf = (code: string) => SLOTS.find((s) => s.pieces.some((p) => p.code === code));
export const getPiece = (code: string) =>
  [...SLOTS.flatMap((s) => s.pieces), ...EXTRAS].find((p) => p.code === code);

/** The Pyrenees is chosen to start, so the 3D view has a van to show. */
export const emptyLayout = (): Layout => ({ picks: { BD: "BD01" }, extras: [] });

/** Reads a build code, dropping anything unknown or a living room that does not fit. */
export function parseLayout(code: string | null | undefined): Layout {
  const layout = emptyLayout();
  if (!code) return layout;
  // A pasted link can arrive with "+" already decoded to a space.
  const [main, ...extras] = code.split(/[+ ]/);
  for (const c of main.split("-")) {
    const slot = slotOf(c);
    if (slot) layout.picks[slot.id] = c;
  }
  layout.extras = EXTRAS.map((e) => e.code).filter((c) => extras.includes(c));
  if (layout.picks.LR && showerOf(layout.picks.LR) !== showerOf(layout.picks.SH)) delete layout.picks.LR;
  return dropUnfit(layout);
}

/** Drops any pick or extra the bed's sheet does not draw: a bed cap on a
 * dinette bed, the Kaibab's short-counter insert on a long counter. */
function dropUnfit(layout: Layout): Layout {
  const bed = layout.picks.BD;
  const picks = { ...layout.picks };
  for (const id of Object.keys(picks) as Slot["id"][]) {
    const p = getPiece(picks[id]!);
    if (p && !fits(p, bed)) delete picks[id];
  }
  return { picks, extras: layout.extras.filter((c) => fits(getPiece(c)!, bed)) };
}

export function layoutCode(layout: Layout): string {
  const main = SLOTS.map((s) => layout.picks[s.id]).filter(Boolean).join("-");
  return [main, ...layout.extras].join("+");
}

/** Changing the shower drops a living room that does not go with it. */
/** Changing the bed drops the pieces it has no room for. */
export function pick(layout: Layout, slot: Slot["id"], code: string): Layout {
  const picks = { ...layout.picks, [slot]: code };
  if (slot === "SH" && picks.LR && showerOf(picks.LR) !== showerOf(code)) delete picks.LR;
  return dropUnfit({ ...layout, picks });
}

export const toggleExtra = (layout: Layout, code: string): Layout => ({
  ...layout,
  extras: layout.extras.includes(code)
    ? layout.extras.filter((c) => c !== code)
    : EXTRAS.map((e) => e.code).filter((c) => c === code || layout.extras.includes(c)),
});

/** Living rooms the chosen shower allows; none until a shower is chosen. */
export const livingRoomsFor = (layout: Layout) => {
  const shower = showerOf(layout.picks.SH);
  return shower ? piecesFor("LR", layout).filter((p) => showerOf(p.code) === shower) : [];
};

export const slot = (id: Slot["id"]) => SLOTS.find((s) => s.id === id)!;

/** Every piece in a layout, labelled, for the summary and the Build Sheet. */
export function layoutLines(code: string | null) {
  const layout = parseLayout(code);
  return [
    ...SLOTS.filter((s) => layout.picks[s.id]).map((s) => ({ label: s.title, piece: getPiece(layout.picks[s.id]!)! })),
    ...standardFor(layout).map((piece) => ({ label: "Standard", piece })),
    ...layout.extras.map((c) => ({ label: "Add-on", piece: getPiece(c)! })),
  ];
}

/** The full code as the team writes it, with the chassis in front. */
/** A whole van's code, led by its chassis: S170-BD01-..., S144-BD01-... */
export const fullCode = (code: string | null, chassis = "S170") => (code ? `${chassis}-${code}` : "");

/* What each piece adds over the standard pick in its slot (owner, 2026-10-30),
 * from the workbook's Beds, Living and Kitchen tabs (catalog.pricing.layout).
 * The standard pick is $0: its cost sits in the included options. */
export const piecePrice = (prices: Record<string, number>, code: string) => prices[code] ?? 0;

/** Everything a layout adds to the price: its picks and its extras. */
export function layoutPrice(prices: Record<string, number>, code: string | null): number {
  if (!code) return 0;
  const l = parseLayout(code);
  return [...Object.values(l.picks), ...l.extras].reduce((sum, c) => sum + piecePrice(prices, c ?? ""), 0);
}
