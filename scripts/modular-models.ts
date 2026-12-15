/**
 * Turns the SketchUp master sheet into one web model per bed.
 *
 *   npm run modular-models -- "<Master File> v3.glb" public/models
 *
 * writes public/models/sprinter-170-BD01.glb to -BD05.glb.
 *
 * The master (owner, 2026-12-14) has five sheets, one per bed, stacked down
 * the page. Each sheet is four rows: the van and its bed, then the driver
 * side, the passenger side and the extras, every piece a SketchUp component
 * named with its code first ("PI01-Drawers"; the code is everything before
 * the first dash or space, the exporter appends "_<instance>"). Labels sit on
 * a hidden tag and export as empty nodes, which are dropped.
 *
 * Every piece moves to where it is installed and is baked two animations:
 * "<code>-in" drops it into the van from above and settles it, and
 * "<code>-out" lifts it out and away. The van has no roof in the cutaway, so
 * nothing passes through anything. Every piece starts hidden; the bed travels
 * with the chassis, since each model has exactly one.
 *
 * Output is in the frame of the October lineup sheet (lineup 1, which was
 * the Pyrenees), so the site's camera and garage-tray dots carry over:
 * floor at y 0.117, the van's centre line at z -1.364, the driver-side wall
 * at z -2.240, the passenger wall at z -0.462, the rear of the van at x 0.025
 * and the cab seats at x 4.42 to 5.09.
 *
 * ponytail: where a piece goes is a rule per code (PLACE below), measured on
 * this chassis. A new piece needs one line there or it is left out with a
 * warning; a different chassis needs the numbers re-measured. DEBUG=1 prints
 * every piece's box.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Document, type Node, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import { compressForWeb, gradeMaterials } from "./lib/van-look.ts";

const [input, outDir] = process.argv.slice(2);
if (!input || !outDir) {
  console.error('usage: npm run modular-models -- "<master>.glb" public/models');
  process.exit(1);
}

/* The van frame (see the header). */
const FLOOR = 0.117;
const VAN_REAR = 0.025;
const CENTRE = -1.364;
const DS_WALL = -2.24;
const PS_WALL = -0.462;
const BED_REAR = 0.08; // every bed's back edge, 55 mm in from the rear doors
const CAB = 4.42; // the back of the cab seats
const SEATS_MID = 4.755;
/* Where each counter's insert bay is centred, from its own start: measured
 * off the dividers inside each one. The long counter has a 381 mm cabinet
 * before its bay; the others start with the bay. */
const BAY_MID: Record<string, number> = { PK01: 0.6475, PK02: 0.1905, PK03: 0.381 };
const SINK_FROM_END = 0.2585; // the same on all three counters

type Box = { min: number[]; max: number[] };
type Sheet = {
  bed: string;
  bedLen: number;
  bedFront: number;
  lineStart: number;
  width: (code: string) => number;
  counter: { code: string; len: number };
};
/* code -> where its left (rear) edge goes in the van, or its middle. */
const PLACE: Record<string, (s: Sheet, w: number) => { at?: number; mid?: number }> = {
  BC: (s) => ({ at: s.bedFront }),
  SH: (s) => ({ at: s.lineStart }),
  LRSH: (s) => ({ at: s.lineStart + s.width("SHY") }),
  LRNSH: (s) => ({ at: s.lineStart + s.width("SHN") }),
  PK: (s) => ({ at: s.lineStart }),
  PI: (s) => ({ mid: s.lineStart + BAY_MID[s.counter.code] }),
  // Uppers end at the cab, just short of the overhead shelf, on every bed.
  PU: (_, w) => ({ at: CAB + 0.012 - w }),
  FT: (s) => ({ at: s.lineStart + s.counter.len }), // hinged to the counter's far end
  // Drops into the counter over the insert, kept 30 mm in from its start.
  ST: (s, w) => ({ mid: s.lineStart + Math.max(BAY_MID[s.counter.code], w / 2 + 0.03) }),
  CB: (s) => ({ mid: s.lineStart + s.counter.len - SINK_FROM_END }),
  SC: (s) => ({ mid: BED_REAR + s.bedLen / 2 }),
  OC: (s) => ({ mid: BED_REAR + s.bedLen / 2 }),
  WN: (s) => ({ mid: BED_REAR + s.bedLen / 2 }),
  SS: () => ({ at: 0.071 }), // under the bed, rear edge just inside the doors
  OHS: () => ({ mid: SEATS_MID }),
  PT: (_, w) => ({ at: CAB - w }), // front edge at the back of the cab
};
const family = (code: string) => /^(LRN?SH|[A-Z]+?)(?=\d)|^SH/.exec(code)![0];

/* Start and end at rest speed, no overshoot: same curves as before. */
const DROP = 1.4;
const IN_SECONDS = 1.3;
const OUT_SECONDS = 0.7;
const FPS = 30;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const settle = (t: number) => 1 - (1 - t) ** 4;
const arrive = (t: number) => easeInOut(t) * 0.35 + settle(t) * 0.65;

const codeOf = (name: string) => /^([A-Z]+\d+|SH[YN])(?=[-_ ]|$)/.exec(name)?.[1];
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/* Pass 1: read the master once to find the sheets: a chassis per sheet, and
 * which pieces sit in its rows. Each sheet is then built from its own read of
 * the file, so the five outputs never share a node. */
const master = await io.read(input);
const all: { code: string; box: Box }[] = [];
eachPiece(master, (code, n) => all.push({ code, box: getBounds(n) }));
const chassisZ = all.filter((p) => p.code === "S170").map((p) => p.box.min[2]).sort((a, b) => a - b);
if (chassisZ.length < 1) throw new Error("no chassis (a component named S170-...) found");
/** The sheet a piece belongs to: the nearest chassis above it on the page. */
const sheetOf = (b: Box) => chassisZ.filter((z) => z <= b.min[2] + 1).pop()!;

for (const z0 of chassisZ) {
  const doc = await io.read(input);
  await gradeMaterials(doc);
  const scene = doc.getRoot().listScenes()[0];

  type Part = { code: string; n: Node; box: Box };
  const parts: Part[] = [];
  eachPiece(doc, (code, n) => {
    const box = getBounds(n);
    if (sheetOf(box) === z0) parts.push({ code, n, box });
  });
  // Lift every piece out of the export's nesting with its world transform
  // baked in, then drop everything else: other sheets, labels, markers.
  for (const p of parts) {
    const m = p.n.getWorldMatrix();
    p.n.getParentNode()?.removeChild(p.n);
    p.n.setMatrix(m);
  }
  for (const n of scene.listChildren()) n.dispose();
  for (const p of parts) scene.addChild(p.n);
  /* Mirrored copies (a part flipped in SketchUp) reach the web with their
   * surfaces facing inward, so the light hits them from behind and they turn
   * grey: a cabinet door on the Basecamp and Everest bases (owner, 2026-12-15).
   * Every material is double sided, so turning the normals back is the fix. */
  const det = (m: number[]) =>
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  for (const p of parts)
    p.n.traverse((n) => {
      const mesh = n.getMesh();
      if (!mesh || det(n.getWorldMatrix()) >= 0) return;
      const own = mesh.clone();
      n.setMesh(own);
      for (const prim of own.listPrimitives()) {
        const normals = prim.getAttribute("NORMAL");
        if (!normals) continue;
        const flipped = normals.clone();
        const v = [0, 0, 0];
        for (let i = 0; i < flipped.getCount(); i++) {
          flipped.getElement(i, v);
          flipped.setElement(i, [-v[0], -v[1], -v[2]]);
        }
        prim.setAttribute("NORMAL", flipped);
      }
    });

  const one = (pred: (c: string) => boolean, what: string) => {
    const p = parts.find((x) => pred(x.code));
    if (!p) throw new Error(`sheet at z ${z0.toFixed(1)}: no ${what}`);
    return p;
  };
  const chassis = one((c) => c === "S170", "chassis");
  /* The chassis carries an unpainted floor sheet on top of its wood floor.
   * Over the cab nothing covers it, and the wood under it bled through as
   * stripes (owner, 2026-12-14). Drop it; the wood floor shows instead. */
  chassis.n.traverse((n) => {
    const mesh = n.getMesh();
    if (!mesh) return;
    for (const p of mesh.listPrimitives()) {
      const pos = p.getAttribute("POSITION")!;
      const w = n.getWorldMatrix();
      const v = [0, 0, 0];
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        const y = w[1] * v[0] + w[5] * v[1] + w[9] * v[2] + w[13];
        lo = Math.min(lo, y); hi = Math.max(hi, y);
      }
      // The sheet: unpainted, 16 mm thick, between the wood floor and the cabin
      // floor. The seat pedestals are unpainted too but stand 30 cm tall.
      if (!p.getMaterial() && hi - lo < 0.02 && hi < 0.1) p.dispose();
    }
  });
  const bed = one((c) => /^BD\d/.test(c), "bed");
  const counter = one((c) => /^PK\d/.test(c), "kitchenette counter");
  const len = (b: Box) => b.max[0] - b.min[0];
  const caps = parts.some((p) => /^BC\d/.test(p.code));
  const bedLen = len(bed.box);
  const bedFront = BED_REAR + bedLen;
  const s: Sheet = {
    bed: bed.code,
    bedLen,
    bedFront,
    lineStart: bedFront + (caps ? len(one((c) => /^BC\d/.test(c), "bed cap").box) : 0),
    width: (code) => len(one((c) => c === code, code).box),
    counter: { code: counter.code, len: len(counter.box) },
  };

  /* Rows, by distance below the chassis on the sheet, and the z each row's
   * reference line maps to: driver pieces stand with their backs on the
   * driver wall, passenger pieces with their backs on the passenger wall,
   * and the extras row is drawn across the van about the overhead shelf. */
  const row = (b: Box) => {
    const d = b.min[2] - z0;
    return d < 3 ? "van" : d < 10 ? "ds" : d < 16 ? "ps" : "ex";
  };
  const rowParts = (r: string) => parts.filter((p) => row(p.box) === r);
  const dsBack = Math.min(...rowParts("ds").map((p) => p.box.min[2]));
  const psBack = Math.max(...rowParts("ps").filter((p) => /^PI\d/.test(p.code)).map((p) => p.box.max[2]));
  const exMid = (() => {
    const b = one((c) => c === "OHS1", "overhead shelf").box;
    return (b.min[2] + b.max[2]) / 2;
  })();
  const vanMid = (chassis.box.min[2] + chassis.box.max[2]) / 2;
  const dz = { van: CENTRE - vanMid, ds: DS_WALL - dsBack, ps: PS_WALL - psBack, ex: CENTRE + 0.013 - exMid };
  const dy = FLOOR - bed.box.min[1];

  /* The chassis and its bed: one node, always shown. */
  const ch = doc.createNode("Chassis - Sprinter 170");
  scene.addChild(ch);
  const move = (p: Part, dx: number, dzz: number, to: Node) => {
    scene.removeChild(p.n);
    p.n.setTranslation(add(p.n.getTranslation(), [dx, dy, dzz]));
    to.addChild(p.n);
  };
  move(chassis, VAN_REAR - chassis.box.min[0], dz.van, ch);
  move(bed, BED_REAR - bed.box.min[0], dz.van, ch);

  /* The garage slide-out's two trays are its children: lift them out now,
   * in sheet space, so each can slide on its own (splitTrays). */
  const ssPart = parts.find((p) => p.code === "SS01");
  const trays = (ssPart?.n.listChildren() ?? []).map((k) => {
    const m = k.getWorldMatrix();
    ssPart!.n.removeChild(k);
    return k.setMatrix(m);
  });

  /* Every other piece goes inside two new nodes. The outer one sits at the
   * piece's installed centre, so a hidden piece (scale 0) collapses onto its
   * own spot rather than somewhere down the sheet; the inner one carries the
   * move. The export is flat and unrotated, so a move is a translation. */
  const pieces: { code: string; wrapper: Node; inner: Node; rest: number[]; part: Part }[] = [];
  for (const p of parts) {
    if (p === chassis || p === bed) continue;
    const rule = PLACE[family(p.code)];
    if (!rule) {
      console.warn(`${s.bed} ${p.code}: no install position in PLACE yet, left out`);
      p.n.dispose();
      continue;
    }
    const w = len(p.box);
    const r = rule(s, w);
    const dx = (r.at ?? r.mid! - w / 2) - p.box.min[0];
    const dzz = dz[row(p.box) as keyof typeof dz];
    const rest = [p.box.min[0] + dx + w / 2, (p.box.min[1] + p.box.max[1]) / 2 + dy, (p.box.min[2] + p.box.max[2]) / 2 + dzz];
    const wrapper = doc.createNode(p.code).setTranslation(rest as [number, number, number]).setScale([0, 0, 0]);
    const inner = doc.createNode(`${p.code} offset`).setTranslation([dx - rest[0], dy - rest[1], dzz - rest[2]]);
    scene.removeChild(p.n);
    scene.addChild(wrapper.addChild(inner.addChild(p.n)));
    pieces.push({ code: p.code, wrapper, inner, rest, part: p });
    if (process.env.DEBUG) console.log(`  ${p.code}: x ${(p.box.min[0] + dx).toFixed(3)} to ${(p.box.max[0] + dx).toFixed(3)}, z ${(p.box.min[2] + dzz).toFixed(3)} to ${(p.box.max[2] + dzz).toFixed(3)}`);
  }
  const dupes = pieces.map((p) => p.code).filter((c, i, a) => a.indexOf(c) !== i);
  if (dupes.length) throw new Error(`${s.bed}: drawn twice on one sheet: ${dupes.join(", ")}`);
  animate(doc, pieces);
  splitTrays(doc, pieces, trays);

  const graded = join(mkdtempSync(join(tmpdir(), "modular-models-")), "graded.glb");
  await io.write(graded, doc);
  const out = join(outDir, `sprinter-170-${s.bed}.glb`);
  compressForWeb(graded, out);
  console.log(`${out}: ${s.bed}, bed ${bedLen.toFixed(3)} m, line starts x ${s.lineStart.toFixed(3)}, ${pieces.length} pieces: ${pieces.map((p) => p.code).join(" ")}`);
}

function eachPiece(doc: Document, fn: (code: string, n: Node) => void) {
  const found: Node[] = [];
  doc.getRoot().listScenes()[0].traverse((n) => {
    const code = codeOf(n.getName());
    if (!code) return;
    for (let p = n.getParentNode(); p; p = p.getParentNode()) if (found.includes(p)) return;
    found.push(n);
    fn(code, n);
  });
}
function add(a: number[], b: number[]) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as [number, number, number];
}

function accessor(doc: Document, type: "SCALAR" | "VEC3", arr: number[]) {
  return doc.createAccessor().setType(type).setArray(new Float32Array(arr)).setBuffer(doc.getRoot().listBuffers()[0]);
}
function animate(doc: Document, pieces: { code: string; wrapper: Node; rest: number[] }[]) {
  /** lift(t) is the height above the installed spot, 0..1 of DROP. */
  const clip = (name: string, wrapper: Node, rest: number[], seconds: number, lift: (t: number) => number, shown: number[]) => {
    const n = Math.round(seconds * FPS);
    const times = Array.from({ length: n + 1 }, (_, i) => (i / n) * seconds);
    const path = times.flatMap((t) => [rest[0], rest[1] + DROP * lift(t / seconds), rest[2]]);
    const anim = doc.createAnimation(name);
    const mv = doc.createAnimationSampler().setInput(accessor(doc, "SCALAR", times)).setOutput(accessor(doc, "VEC3", path)).setInterpolation("LINEAR");
    // Switched with STEP, so a piece never grows or shrinks on screen.
    const vis = doc
      .createAnimationSampler()
      .setInput(accessor(doc, "SCALAR", [0, seconds]))
      .setOutput(accessor(doc, "VEC3", shown.flatMap((x) => [x, x, x])))
      .setInterpolation("STEP");
    anim.addSampler(mv).addChannel(doc.createAnimationChannel().setTargetNode(wrapper).setTargetPath("translation").setSampler(mv));
    anim.addSampler(vis).addChannel(doc.createAnimationChannel().setTargetNode(wrapper).setTargetPath("scale").setSampler(vis));
  };
  for (const { code, wrapper, rest } of pieces) {
    clip(`${code}-in`, wrapper, rest, IN_SECONDS, (k) => 1 - arrive(k), [1, 1]);
    clip(`${code}-out`, wrapper, rest, OUT_SECONDS, easeInOut, [1, 0]);
  }
}

/* The rear garage slide-out holds two trays, and each opens on its own:
 * "SS01-<n>-open" slides tray n out the back doors by 70% of its length,
 * slowly, and "SS01-<n>-close" brings it home (owner, 2026-10-27). Tray 1 is
 * the one against the driver-side wall. Each moves its own node inside the
 * piece, so they never fight each other or the piece's -in and -out. The
 * site puts a dot on each tray (TRAYS in Configurator.tsx); its positions
 * are printed here. */
function splitTrays(doc: Document, pieces: { code: string; inner: Node }[], trayNodes: Node[]) {
  const ss = pieces.find((p) => p.code === "SS01");
  if (!ss) return;
  const SLIDE = 0.7;
  const SECONDS = 2.4;
  const n = Math.round(SECONDS * FPS);
  const times = Array.from({ length: n + 1 }, (_, i) => (i / n) * SECONDS);
  const trays = trayNodes
    .map((k) => ({ k, b: getBounds(k) }))
    .sort((a, b) => a.b.min[2] - b.b.min[2]);
  trays.forEach(({ k, b }, i) => {
    const slider = doc.createNode(`SS01 tray ${i + 1}`);
    ss.inner.addChild(slider.addChild(k));
    const length = b.max[0] - b.min[0];
    for (const [name, out] of [["open", (t: number) => t], ["close", (t: number) => 1 - t]] as const) {
      const path = times.flatMap((t) => [-SLIDE * length * out(easeInOut(t / SECONDS)), 0, 0]);
      const smp = doc.createAnimationSampler().setInput(accessor(doc, "SCALAR", times)).setOutput(accessor(doc, "VEC3", path)).setInterpolation("LINEAR");
      doc
        .createAnimation(`SS01-${i + 1}-${name}`)
        .addSampler(smp)
        .addChannel(doc.createAnimationChannel().setTargetNode(slider).setTargetPath("translation").setSampler(smp));
    }
    console.log(`  SS01 tray ${i + 1}: slides ${(SLIDE * length).toFixed(3)} m`);
  });
}
