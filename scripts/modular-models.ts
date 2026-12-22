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
 * Where a piece goes is read from the drawing, never decided here (owner,
 * 2026-12-22: "align exactly like the original SketchUp file"). Every sheet
 * marks the van with a reference circle, and every piece with its own copy of
 * that same circle. Lay a piece's circle on the van's and the piece is
 * installed: its position is where it is drawn, less the distance between the
 * two circles. The circles are on the hidden Labels tag, which exports them as
 * empty nodes, position intact. Circles and pieces pair up left to right in
 * each row; if they do not pair, the script stops. Then run
 *
 *   npm run check-alignment -- "<Master File>.glb"
 *
 * which measures the finished files against the drawing, piece by piece.
 *
 * Output is in the frame of the October lineup sheet (lineup 1, which was
 * the Pyrenees), so the site's camera carries over: the chassis starts at
 * x 0.0254, y 0 (floor 0.1175) and z -2.240 (the driver-side wall; the
 * passenger wall is at -0.462). DEBUG=1 prints every piece's box.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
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

type Box = { min: number[]; max: number[] };
/** Where the chassis's own rear, bottom, driver-side corner goes (see the header). */
const VAN = [0.0254, 0, -2.2403];
/** Rows are drawn exactly 250 in apart down the sheet: van, driver, passenger, extras. */
const ROW = 6.35;

/* Start and end at rest speed, no overshoot: same curves as before. */
const DROP = 1.4;
const IN_SECONDS = 1.3;
const OUT_SECONDS = 0.7;
const FPS = 30;
const deg = Math.PI / 180;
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

/** Every empty node on the sheet: circles, captions, "OR"s. */
const marks: number[][] = [];
master.getRoot().listScenes()[0].traverse((n) => {
  if (!n.getMesh() && !n.listChildren().length) marks.push(n.getWorldTranslation());
});

/** How far each piece on a sheet is drawn from where it is installed. */
function shifts(chassis: Box, parts: { code: string; box: Box }[]) {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.002;
  // The van's circle: the one mark beside the van that has a bed circle level with it.
  const van = marks
    .filter((m) => m[2] > chassis.max[2] && m[2] < chassis.max[2] + 2 && m[0] > chassis.min[0] && m[0] < chassis.max[0])
    .find((m) => marks.some((o) => o !== m && near(o[2], m[2]) && o[0] > chassis.max[0]));
  if (!van) throw new Error("no reference circle beside the van");
  const out = new Map<string, number[]>([["S170", [0, 0, 0]]]);
  for (let r = 0; r < 4; r++) {
    const circles = marks
      .filter((m) => m !== van && near(m[2], van[2] + r * ROW))
      .sort((a, b) => a[0] - b[0])
      .filter((m, i, a) => !i || !near(m[0], a[i - 1][0])); // one circle on the Kaibab is drawn twice
    const row = parts
      .filter((p) => p.code !== "S170" && Math.floor((p.box.min[2] - chassis.min[2] + 0.5) / ROW) === r)
      .sort((a, b) => a.box.min[0] - b.box.min[0]);
    // Pieces drawn in one van share its circle: the slide-out under the bed windows.
    const spots: (typeof row)[] = [];
    for (const p of row) {
      const last = spots.at(-1);
      if (last && p.box.min[0] - last[0].box.min[0] < 0.5) last.push(p);
      else spots.push([p]);
    }
    if (spots.length !== circles.length)
      throw new Error(`row ${r + 1}: ${circles.length} circles for ${spots.length} pieces (${row.map((p) => p.code).join(" ")})`);
    spots.forEach((spot, i) => spot.forEach((p) => out.set(p.code, circles[i].map((v, k) => v - van[k]))));
  }
  return out;
}

const actions: Record<string, unknown[]> = {};
for (const z0 of chassisZ) {
  const doc = await io.read(input);
  await gradeMaterials(doc);
  fitFans(doc);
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

  // Moving parts are lifted out now, while every piece still sits in sheet space.
  const rigged = rig(doc, parts);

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
  const shift = shifts(chassis.box, parts);
  /** Sheet to van: undo the piece's shift, then the chassis's corner goes to VAN. */
  const moveOf = (p: Part) => shift.get(p.code)!.map((v, k) => VAN[k] - chassis.box.min[k] - v) as [number, number, number];

  /* The chassis and its bed: one node, always shown. */
  const ch = doc.createNode("Chassis - Sprinter 170");
  scene.addChild(ch);
  const mount = (p: Part) => {
    scene.removeChild(p.n);
    ch.addChild(p.n.setTranslation(add(p.n.getTranslation(), moveOf(p))));
  };
  mount(chassis);
  const bedSheetT = bed.n.getTranslation();
  mount(bed);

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
    const d = moveOf(p);
    const rest = [0, 1, 2].map((k) => (p.box.min[k] + p.box.max[k]) / 2 + d[k]);
    const wrapper = doc.createNode(p.code).setTranslation(rest as [number, number, number]).setScale([0, 0, 0]);
    const inner = doc.createNode(`${p.code} offset`).setTranslation([d[0] - rest[0], d[1] - rest[1], d[2] - rest[2]]);
    scene.removeChild(p.n);
    scene.addChild(wrapper.addChild(inner.addChild(p.n)));
    pieces.push({ code: p.code, wrapper, inner, rest, part: p });
    if (process.env.DEBUG) console.log(`  ${p.code}: ${[0, 1, 2].map((k) => `${"xyz"[k]} ${(p.box.min[k] + d[k]).toFixed(4)} to ${(p.box.max[k] + d[k]).toFixed(4)}`).join(", ")}`);
  }
  const dupes = pieces.map((p) => p.code).filter((c, i, a) => a.indexOf(c) !== i);
  if (dupes.length) throw new Error(`${bed.code}: drawn twice on one sheet: ${dupes.join(", ")}`);
  animate(doc, pieces);
  splitTrays(doc, pieces, trays);
  const bedShift = add(bed.n.getTranslation(), [0, 0, 0]).map((x, i) => x - bedSheetT[i]) as V3;
  actions[bed.code] = mountActions(doc, rigged, bed.code, ch, bedShift, pieces);

  const graded = join(mkdtempSync(join(tmpdir(), "modular-models-")), "graded.glb");
  await io.write(graded, doc);
  const out = join(outDir, `sprinter-170-${bed.code}.glb`);
  compressForWeb(graded, out);
  console.log(`${out}: ${pieces.length} pieces: ${pieces.map((p) => p.code).join(" ")}`);
}
/* The site reads where each moving part's dot goes, and how it travels. */
writeFileSync(new URL("../lib/model-actions.json", import.meta.url), JSON.stringify(actions) + "\n");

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

/* The equipment fan behind each bed's round vent (owner, 2026-12-15): drawn
 * a few mm off the hole's centre, 115 mm across in a 127 mm hole and 11 mm
 * deep in a 15 mm panel, so it looked lopsided. Measure the hole from the
 * panel around the fan, then centre the cage on it, scale it to the hole less
 * 1 mm a side and set it 2 mm back from the outer face, like the shop's. */
function fitFans(doc: Document) {
  type V = [number, number, number];
  const world = (n: Node, out: V[], skip?: Set<Node>) =>
    n.traverse((c) => {
      const mesh = c.getMesh();
      if (!mesh || skip?.has(c)) return;
      const w = c.getWorldMatrix();
      for (const p of mesh.listPrimitives()) {
        const a = p.getAttribute("POSITION")!;
        const v = [0, 0, 0];
        for (let i = 0; i < a.getCount(); i++) {
          a.getElement(i, v);
          out.push([0, 1, 2].map((k) => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2] + w[12 + k]) as V);
        }
      }
    });
  const box = (P: V[]) => [0, 1, 2].map((k) => [Math.min(...P.map((p) => p[k])), Math.max(...P.map((p) => p[k]))]);
  for (const fan of doc.getRoot().listNodes().filter((n) => /Equipment Fan/.test(n.getName()))) {
    let cageNode: Node | undefined;
    fan.traverse((n) => { if (!cageNode && n.getName() === "Fan Cage") cageNode = n; });
    const F: V[] = [], C: V[] = [];
    world(fan, F);
    if (cageNode) world(cageNode, C);
    if (!C.length) { console.warn(`fan ${fan.getName()}: no "Fan Cage" inside, left as drawn`); continue; }
    const fb = box(F), cb = box(C);
    const ax = [0, 1, 2].reduce((a, k) => (fb[k][1] - fb[k][0] < fb[a][1] - fb[a][0] ? k : a), 0); // airflow axis
    const [u, w] = [0, 1, 2].filter((k) => k !== ax);
    const mid = (b: number[][], k: number) => (b[k][0] + b[k][1]) / 2;
    const out = mid(cb, ax) < mid(fb, ax) ? -1 : 1; // the cage is on the outside
    // The panel: every vertex around the fan's axis at hole-ish radius, not the fan's own.
    const mine = new Set<Node>();
    fan.traverse((n) => mine.add(n));
    let host = fan.getParentNode(); // the bed the fan sits in, panel included
    while (host && !/^BD\d/.test(host.getName())) host = host.getParentNode();
    const H: V[] = [];
    if (host) world(host, H, mine);
    const ring = H.filter((p) => {
      const r = Math.hypot(p[u] - mid(cb, u), p[w] - mid(cb, w));
      return r > 0.045 && r < 0.075 && Math.abs(p[ax] - mid(fb, ax)) < 0.06;
    });
    const hole = ring;
    if (hole.length < 16) { console.warn(`fan ${fan.getName()}: no hole found around it, left as drawn`); continue; }
    const hu = hole.reduce((s, p) => s + p[u], 0) / hole.length, hw = hole.reduce((s, p) => s + p[w], 0) / hole.length;
    const hr = hole.reduce((s, p) => s + Math.hypot(p[u] - hu, p[w] - hw), 0) / hole.length;
    const face = out < 0 ? Math.min(...hole.map((p) => p[ax])) : Math.max(...hole.map((p) => p[ax]));
    const s = (hr - 0.001) / ((cb[u][1] - cb[u][0] + cb[w][1] - cb[w][0]) / 4);
    const P: V = [0, 0, 0], Q: V = [0, 0, 0];
    P[u] = mid(cb, u); P[w] = mid(cb, w); P[ax] = out < 0 ? cb[ax][0] : cb[ax][1];
    Q[u] = hu; Q[w] = hw; Q[ax] = face - out * 0.002;
    // New world = s * (old world - P) + Q; back into the fan's parent frame.
    const W = fan.getWorldMatrix();
    const NW = <Mat>W.map((x, i) => (i < 12 ? (i % 4 === 3 ? x : x * s) : i < 15 ? s * (x - P[i - 12]) + Q[i - 12] : x));
    const parent = fan.getParentNode();
    fan.setMatrix(parent ? mul(invAffine(parent.getWorldMatrix()), NW) : NW);
    const got = fan.getWorldMatrix();
    if (got.some((x, i) => Math.abs(x - NW[i]) > 1e-6)) throw new Error(`fan ${fan.getName()}: did not land where it was aimed`);
    if (process.env.DEBUG) console.log(`fan: hole r ${(hr * 1000).toFixed(1)} mm, moved ${((Q[u] - P[u]) * 1000).toFixed(1)}/${((Q[w] - P[w]) * 1000).toFixed(1)}/${((Q[ax] - P[ax]) * 1000).toFixed(1)} mm, scale ${s.toFixed(3)}`);
  }
}

/** Column-major 4x4 product a*b. */
function mul(a: number[], b: number[]) {
  const r = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) r[c * 4 + row] += a[k * 4 + row] * b[c * 4 + k];
  return r as Mat;
}
type Mat = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
/** Inverse of an affine column-major 4x4. */
function invAffine(m: number[]) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((x) => x / det);
  // The cofactors above treat the columns as rows, so inv is already the inverse in column-major order.
  const r = [inv[0], inv[1], inv[2], 0, inv[3], inv[4], inv[5], 0, inv[6], inv[7], inv[8], 0, 0, 0, 0, 1];
  for (let k = 0; k < 3; k++) r[12 + k] = -(r[k] * m[12] + r[4 + k] * m[13] + r[8 + k] * m[14]);
  return r as Mat;
}

/* Parts a buyer can work with a click (owner, 2026-12-15): the fold-out
 * table and the board below the counter flip up, the electrical cabinet door
 * opens, the Andes' storage lids lift, the Everest bed and its table come
 * down, and the Basecamp table drops into a bed with cushions laid on top.
 * Each part hangs from a hinge node at its pivot, and "<id>-open" and
 * "<id>-close" move the hinge between two poses. The site puts a dot on each
 * (lib/model-actions.json), sampled along the same motion. */
type V3 = [number, number, number];
type Pose = { angle?: number; shift?: V3; sy?: number; hidden?: boolean };
type Move = { nodes: Node[]; pivot: V3; axis?: V3; from: Pose; to: Pose; window?: [number, number] };
type Rigged = { id: string; on: string; labels: [string, string]; seconds: number; moves: Move[]; dot: (at: (m: number, p: V3, n?: boolean) => V3, u: number[]) => [V3, V3] };

function box3(ns: Node[]): Box {
  const b = ns.map((n) => getBounds(n));
  return { min: [0, 1, 2].map((k) => Math.min(...b.map((x) => x.min[k]))), max: [0, 1, 2].map((k) => Math.max(...b.map((x) => x.max[k]))) };
}
function mid(b: Box, k: number) { return (b.min[k] + b.max[k]) / 2; }
function meshesIn(n: Node) { const out: Node[] = []; n.traverse((c) => { if (c.getMesh()) out.push(c); }); return out; }
function matsOf(n: Node) { return n.getMesh()!.listPrimitives().map((p) => p.getMaterial()?.getName() ?? ""); }
function size(b: Box) { return [0, 1, 2].map((k) => b.max[k] - b.min[k]); }
/** Out of its parent, its sheet-space matrix kept. */
function lift(n: Node) { const m = n.getWorldMatrix(); n.getParentNode()?.removeChild(n); return n.setMatrix(m); }
/** A copy of a mesh node, placed by a world matrix. */
function copyOf(doc: Document, n: Node, m: number[]) { return doc.createNode(`${n.getName()} copy`).setMesh(n.getMesh()).setMatrix(m as Mat); }
function quat(axis: V3, a: number): [number, number, number, number] { return [axis[0] * Math.sin(a / 2), axis[1] * Math.sin(a / 2), axis[2] * Math.sin(a / 2), Math.cos(a / 2)]; }
function rotate(v: V3, axis: V3, a: number): V3 {
  const [x, y, z] = axis, c = Math.cos(a), s = Math.sin(a), d = x * v[0] + y * v[1] + z * v[2];
  const cr = [y * v[2] - z * v[1], z * v[0] - x * v[2], x * v[1] - y * v[0]];
  return [0, 1, 2].map((k) => v[k] * c + cr[k] * s + axis[k] * d * (1 - c)) as V3;
}
function lerpPose(m: Move, u: number) {
  const l = (a = 0, b = 0) => a + (b - a) * u;
  return {
    angle: l(m.from.angle, m.to.angle),
    shift: [0, 1, 2].map((k) => l(m.from.shift?.[k], m.to.shift?.[k])) as V3,
    sy: l(m.from.sy ?? 1, m.to.sy ?? 1),
    hidden: u < 1e-6 ? !!m.from.hidden : u > 1 - 1e-6 ? !!m.to.hidden : !!(m.from.hidden && m.to.hidden),
  };
}

function rig(doc: Document, parts: { code: string; n: Node; box: Box }[]): Rigged[] {
  const out: Rigged[] = [];
  const painted = (n: Node) => matsOf(n).some((m) => /Cabinet Paint/.test(m));
  for (const p of parts) {
    const all = meshesIn(p.n);
    const base = p.box.min[1];

    if (/^FT\d/.test(p.code)) {
      const board = all.filter((n) => matsOf(n).some((m) => /Bamboo/.test(m)));
      if (!board.length) { console.warn(`${p.code}: no bamboo board, not rigged`); continue; }
      const b = box3(board), rest = box3(all.filter((n) => !board.includes(n)));
      const o = Math.sign(mid(b, 0) - mid(rest, 0)) || 1;
      const pivot: V3 = [o > 0 ? b.max[0] : b.min[0], b.max[1], mid(b, 2)];
      out.push({
        id: `${p.code}-table`, on: p.code, labels: ["Fold the table up", "Fold the table down"], seconds: 1.4,
        moves: [{ nodes: board.map(lift), pivot, axis: [0, 0, 1], from: {}, to: { angle: o * 90 * deg } }],
        dot: (at) => [at(0, [pivot[0] + o * 0.004, mid(b, 1), pivot[2]]), at(0, [o, 0, 0], true)],
      });
    }

    if (/^PK\d/.test(p.code)) {
      const board = all.filter((n) => { const b = getBounds(n); return matsOf(n).some((m) => /Bamboo/.test(m)) && size(b)[1] < 0.03 && b.max[1] - base < 0.5; });
      if (board.length) {
        const b = box3(board);
        const others = all.filter((n) => { if (board.includes(n)) return false; const c = getBounds(n); return c.max[0] > b.min[0] && c.min[0] < b.max[0] && c.max[1] > b.max[1] && c.min[1] < b.min[1]; });
        const o = Math.sign(mid(b, 2) - mid(box3(others), 2)) || 1;
        const face = o > 0 ? Math.max(...others.map((n) => getBounds(n).max[2])) : Math.min(...others.map((n) => getBounds(n).min[2]));
        const pivot: V3 = [mid(b, 0), b.max[1], face];
        const far = o > 0 ? b.max[2] : b.min[2];
        out.push({
          id: `${p.code}-board`, on: p.code, labels: ["Fold the board up", "Fold the board down"], seconds: 1.2,
          moves: [{ nodes: board.map(lift), pivot, axis: [1, 0, 0], from: {}, to: { angle: -o * 90 * deg } }],
          dot: (at) => [at(0, [pivot[0], b.max[1] + 0.004, (face + far) / 2]), at(0, [0, 1, 0], true)],
        });
      }
    }

    if (/^LR/.test(p.code)) {
      /* The electrical bay's door is drawn standing open, tipped up about
       * 17 degrees past level. Rest it closed, flush with its neighbours. */
      const panel = all.filter((n) => matsOf(n).some((m) => /Egger/.test(m)));
      if (!panel.length) { console.warn(`${p.code}: no electrical panel, not rigged`); continue; }
      const pb = box3(panel);
      const door = all.find((n) => { const b = getBounds(n), z = size(b); return painted(n) && b.min[1] > pb.max[1] - 0.05 && Math.abs(z[1] - 0.14) < 0.02 && Math.abs(z[2] - 0.33) < 0.02 && b.max[0] > mid(pb, 0) && b.min[0] < mid(pb, 0); });
      if (!door) { console.warn(`${p.code}: no open door over the panel, not rigged`); continue; }
      const pts: V3[] = [];
      const w = door.getWorldMatrix();
      for (const prim of door.getMesh()!.listPrimitives()) {
        const a = prim.getAttribute("POSITION")!, v = [0, 0, 0];
        for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); pts.push([0, 1, 2].map((k) => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2] + w[12 + k]) as V3); }
      }
      const o = Math.sign(mid(getBounds(door), 2) - mid(pb, 2)) || 1;
      const back = pts.reduce((a, q) => (q[2] * o < a[2] * o ? q : a));
      const front = pts.reduce((a, q) => (q[2] * o > a[2] * o ? q : a));
      const tilt = Math.atan2(front[1] - back[1], (front[2] - back[2]) * o); // above level
      const len = Math.hypot(front[1] - back[1], front[2] - back[2]);
      const pivot: V3 = [mid(getBounds(door), 0), back[1], back[2]];
      const closed: Pose = { angle: o * (90 * deg + tilt), shift: [0, 0, o * 0.019] };
      const n: V3 = [0, Math.cos(tilt), -o * Math.sin(tilt)]; // its top face, open
      const c: V3 = [pivot[0], back[1] + (len / 2) * Math.sin(tilt) + 0.004 * n[1], back[2] + o * (len / 2) * Math.cos(tilt) + 0.004 * n[2]];
      out.push({
        id: `${p.code}-door`, on: p.code, labels: ["Open the cabinet", "Close the cabinet"], seconds: 1.2,
        moves: [{ nodes: [lift(door)], pivot, axis: [1, 0, 0], from: closed, to: {} }],
        dot: (at) => [at(0, c), at(0, n, true)],
      });
    }

    if (/^BD\d/.test(p.code)) {
      const pb = p.box;
      // Storage lids along the wall (the Andes).
      const lids = all
        .filter((n) => { const b = getBounds(n), z = size(b); return painted(n) && z[1] < 0.025 && b.min[1] - base > 0.9 && z[0] > 0.3 && z[2] > 0.15 && z[2] < 0.25; })
        .sort((a, b) => getBounds(a).min[0] - getBounds(b).min[0]);
      lids.forEach((lid, i) => {
        const b = getBounds(lid);
        const atMax = pb.max[2] - b.max[2] < b.min[2] - pb.min[2];
        const pivot: V3 = [mid(b, 0), b.max[1], atMax ? b.max[2] : b.min[2]];
        const c: V3 = [mid(b, 0), b.max[1] + 0.004, mid(b, 2)];
        out.push({
          id: `${p.code}-lid-${i + 1}`, on: "", labels: ["Open the storage lid", "Close the storage lid"], seconds: 1.2,
          moves: [{ nodes: [lift(lid)], pivot, axis: [1, 0, 0], from: {}, to: { angle: (atMax ? 95 : -95) * deg } }],
          dot: (at) => [at(0, c), at(0, [0, 1, 0], true)],
        });
      });

      // A dining table: a bamboo top and a post under it.
      const table = (() => {
        let found: { top: Node[]; post: Node[]; tb: Box; sb: Box } | undefined;
        p.n.traverse((t) => {
          if (found) return;
          const kids = t.listChildren().map((k) => ({ k, b: getBounds(k), m: meshesIn(k) }));
          const top = kids.find(({ b, m }) => { const z = size(b); return z[1] < 0.03 && z[0] > 0.4 && z[2] > 0.4 && m.some((x) => matsOf(x).some((s) => /Bamboo/.test(s))); });
          const post = kids.find(({ b }) => { const z = size(b); return z[1] > 0.5 && z[0] < 0.25 && z[2] < 0.25; });
          if (top && post && kids.length === 2) found = { top: top.m, post: [post.k], tb: top.b, sb: post.b };
        });
        return found;
      })();
      const upholstered = all.filter((n) => matsOf(n).some((m) => /Upholstery/.test(m)));
      const bedTop = all.filter((n) => /Mattress/.test(n.getParentNode()?.getName() ?? "") || /Mattress/.test(n.getName()))
        .filter((n) => getBounds(n).min[1] - base > 1.0);

      if (table && bedTop.length) {
        // The Everest: the bed comes down onto the seat backs, the table to the seats.
        const holder = bedTop[0].getParentNode()!.getParentNode()!;
        const slab = holder.listChildren().filter((k) => { const b = getBounds(k), z = size(b); return z[0] > 1 && z[2] > 1 && b.min[1] - base > 1.0; });
        const platform = box3(slab);
        const under = all.filter((n) => { const b = getBounds(n); return b.max[1] < platform.min[1] && size(b)[1] < 0.6 && b.max[0] > platform.min[0] && b.min[0] < platform.max[0] && b.max[2] > platform.min[2] && b.min[2] < platform.max[2]; });
        const drop = platform.min[1] - (Math.max(...under.map((n) => getBounds(n).max[1])) + 0.01);
        const seat = Math.max(...upholstered.map((n) => getBounds(n)).filter((b) => size(b)[0] > 0.4 && size(b)[2] > 0.4 && b.max[1] < table.tb.max[1]).map((b) => b.max[1]));
        const tdrop = table.tb.max[1] - (seat - 0.02);
        const sy = (table.sb.max[1] - tdrop - table.sb.min[1]) / (table.sb.max[1] - table.sb.min[1]);
        const c: V3 = [mid(platform, 0), platform.max[1] + 0.004, mid(platform, 2)];
        out.push({
          id: `${p.code}-bed`, on: "", labels: ["Lower the bed", "Raise the bed"], seconds: 2.6,
          moves: [
            { nodes: slab.map(lift), pivot: [0, 0, 0], from: {}, to: { shift: [0, -drop, 0] } },
            { nodes: table.top.map(lift), pivot: [0, 0, 0], from: {}, to: { shift: [0, -tdrop, 0] } },
            { nodes: table.post.map(lift), pivot: [mid(table.sb, 0), table.sb.min[1], mid(table.sb, 2)], from: {}, to: { sy } },
          ],
          dot: (at) => [at(0, c), [0, 1, 0]],
        });
        if (process.env.DEBUG) console.log(`${p.code}: bed down ${drop.toFixed(3)} m, table down ${tdrop.toFixed(3)} m`);
      } else if (table) {
        // The Basecamp: the table drops level with the seats, cushions on top.
        const filler = upholstered.find((n) => { const b = getBounds(n); return size(b)[1] < 0.12 && Math.abs(b.min[2] - table.tb.min[2]) < 0.02 && Math.abs(b.max[2] - table.tb.max[2]) < 0.02; });
        if (!filler) { console.warn(`${p.code}: table but no filler cushion, not rigged`); continue; }
        const fb = getBounds(filler);
        const seats = upholstered.filter((n) => size(getBounds(n))[0] > 1);
        const left = mid(fb, 0) < mid(table.tb, 0);
        const from = left ? fb.max[0] : fb.min[0];
        const to = left ? Math.max(...seats.map((n) => getBounds(n).max[0])) : Math.min(...seats.map((n) => getBounds(n).min[0]));
        const tdrop = table.tb.max[1] - fb.min[1];
        const sy = (table.sb.max[1] - tdrop - table.sb.min[1]) / (table.sb.max[1] - table.sb.min[1]);
        const each = Math.abs(to - from) / 2, fw = size(fb)[0];
        const fm = filler.getWorldMatrix();
        const cushions = [0, 1].map((i) => {
          const x0 = Math.min(from, to) + i * each, m = [...fm];
          for (const k of [0, 4, 8]) m[k] *= each / fw;
          m[12] = (m[12] - fb.min[0]) * (each / fw) + x0;
          return copyOf(doc, filler, m);
        });
        const LIFT = 0.35;
        out.push({
          id: `${p.code}-table`, on: "", labels: ["Make the bed", "Put the table back"], seconds: 2.4,
          moves: [
            { nodes: table.top.map(lift), pivot: [0, 0, 0], from: {}, to: { shift: [0, -tdrop, 0] }, window: [0, 0.55] },
            { nodes: table.post.map(lift), pivot: [mid(table.sb, 0), table.sb.min[1], mid(table.sb, 2)], from: {}, to: { sy }, window: [0, 0.55] },
            /* Pivoted on the cushions themselves: hidden is scale 0, and at the
             * sheet origin they collapsed to a point some 90 m from the van,
             * which the viewer framed as part of the model (owner, 2026-12-21). */
            { nodes: cushions, pivot: [(from + to) / 2, fb.min[1], mid(fb, 2)], from: { shift: [0, LIFT, 0], hidden: true }, to: {}, window: [0.55, 1] },
          ],
          dot: (_, u) => [[mid(table.tb, 0), table.tb.max[1] + 0.004 - tdrop * u[0] + size(fb)[1] * u[2], mid(table.tb, 2)], [0, 1, 0]],
        });
      }
    }
  }
  return out;
}

/** Hangs each rigged part from its hinge, writes its two clips, and returns its dot. */
function mountActions(doc: Document, rigged: Rigged[], bed: string, ch: Node, bedShift: V3, pieces: { code: string; inner: Node; wrapper: Node }[]) {
  const SAMPLES = 16;
  return rigged.map((r) => {
    const piece = r.on ? pieces.find((p) => p.code === r.on) : undefined;
    if (r.on && !piece) throw new Error(`${bed} ${r.id}: piece ${r.on} not placed`);
    // Sheet space to the finished model: the piece's placement, or the bed's.
    const off: V3 = piece ? add(piece.wrapper.getTranslation(), piece.inner.getTranslation()) : bedShift;
    const hinges = r.moves.map((m) => {
      const h = doc.createNode(`${r.id} hinge`);
      for (const n of m.nodes) {
        const w = [...n.getWorldMatrix()];
        if (!n.getParentNode()) for (let k = 0; k < 3; k++) w[12 + k] -= m.pivot[k];
        n.setMatrix(w as Mat);
        h.addChild(n);
      }
      (piece ? piece.inner : ch).addChild(h);
      return h;
    });
    const n = Math.round(r.seconds * FPS);
    const times = Array.from({ length: n + 1 }, (_, i) => (i / n) * r.seconds);
    const uOf = (m: Move, f: number) => {
      const [a, b] = m.window ?? [0, 1];
      return easeInOut(Math.min(1, Math.max(0, (f - a) / (b - a))));
    };
    const pose = (m: Move, u: number) => {
      const q = lerpPose(m, u);
      const base = piece ? [0, 0, 0] : bedShift;
      return {
        t: [0, 1, 2].map((k) => m.pivot[k] + base[k] + q.shift[k]) as V3,
        r: m.axis ? quat(m.axis, q.angle) : ([0, 0, 0, 1] as [number, number, number, number]),
        s: (q.hidden ? [0, 0, 0] : [1, q.sy, 1]) as V3,
        q,
      };
    };
    r.moves.forEach((m, i) => {
      const p0 = pose(m, 0);
      hinges[i].setTranslation(p0.t).setRotation(p0.r).setScale(p0.s);
    });
    for (const [name, dir] of [["open", 1], ["close", -1]] as const) {
      const anim = doc.createAnimation(`${r.id}-${name}`);
      r.moves.forEach((m, i) => {
        const us = times.map((t) => uOf(m, dir > 0 ? t / r.seconds : 1 - t / r.seconds));
        const ch = (path: "translation" | "rotation" | "scale", type: "VEC3" | "VEC4", vals: number[], step = false) => {
          const smp = doc.createAnimationSampler().setInput(accessor(doc, "SCALAR", times)).setOutput(accessor(doc, type as "VEC3", vals)).setInterpolation(step ? "STEP" : "LINEAR");
          anim.addSampler(smp).addChannel(doc.createAnimationChannel().setTargetNode(hinges[i]).setTargetPath(path).setSampler(smp));
        };
        const ps = us.map((u) => pose(m, u));
        ch("translation", "VEC3", ps.flatMap((p) => p.t));
        if (m.axis) ch("rotation", "VEC4", ps.flatMap((p) => p.r));
        ch("scale", "VEC3", ps.flatMap((p) => p.s), !!(m.from.hidden || m.to.hidden));
      });
    }
    /** Where a sheet-space point on move m sits at progress f, in the model. */
    const path = Array.from({ length: SAMPLES + 1 }, (_, i) => {
      const f = i / SAMPLES;
      const us = r.moves.map((m) => uOf(m, f));
      const at = (mi: number, v: V3, isNormal = false): V3 => {
        const m = r.moves[mi], q = lerpPose(m, us[mi]);
        if (isNormal) return m.axis ? rotate(v, m.axis, q.angle) : v;
        const rel: V3 = [v[0] - m.pivot[0], (v[1] - m.pivot[1]) * q.sy, v[2] - m.pivot[2]];
        const rr = m.axis ? rotate(rel, m.axis, q.angle) : rel;
        return [0, 1, 2].map((k) => m.pivot[k] + q.shift[k] + rr[k]) as V3;
      };
      const [pt, nm] = r.dot(at, us);
      return { p: pt.map((x, k) => +(x + off[k]).toFixed(4)), n: nm.map((x) => +x.toFixed(3)) };
    });
    if (process.env.DEBUG) console.log(`  ${bed} ${r.id}: dot ${path[0].p.join(" ")} -> ${path[SAMPLES].p.join(" ")}`);
    return { id: r.id, piece: r.on || null, labels: r.labels, seconds: r.seconds, path: path.map((x) => x.p), normals: path.map((x) => x.n) };
  });
}
