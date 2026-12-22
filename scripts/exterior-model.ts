/**
 * Turns the SketchUp van exterior into the shell the builder puts around the
 * interior (components/van-shell.ts).
 *
 *   npm run exterior-model -- "floor-plan-exports/Van Exterior 12-22-2026.glb" public/models/sprinter-170-exterior.glb
 *
 * The drawing has the van in place on its stock wheels, with the Safari rack
 * and the Black Rhino wheels parked 400 inches behind it. Those move onto the
 * van, and the output is five top nodes the site switches on and off:
 * "body", "liner", "wheels-stock", "wheels-at" and "rack".
 *
 * Output is in the interior models' frame (scripts/modular-models.ts).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Material, type Node, NodeIO, type Primitive, type mat4 } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds, joinPrimitives, transformPrimitive } from "@gltf-transform/functions";
import { compressForWeb, gradeMaterials } from "./lib/van-look.ts";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: npm run exterior-model -- "<exterior>.glb" public/models/sprinter-170-exterior.glb');
  process.exit(1);
}

/* Drawing to interior frame. Along: the rear wheels sit in the interior's
 * wheel wells (centre 1.435 there). Across: centre line to centre line. Up:
 * the tallest cabinets clear the roof skin. */
const WELL_MID = 1.435;
const CENTRE = -1.351;
const UP = Number(process.env.UP ?? -0.66);
const PARKED = 10.16; // 400 in: how far behind the van the options are parked

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(input);
await gradeMaterials(doc);
for (const m of doc.getRoot().listMaterials()) {
  const n = m.getName();
  if (/body paint/i.test(n)) m.setMetallicFactor(0).setRoughnessFactor(0.35);
  if (/tinted glass|cab glass|blackglass/i.test(n)) m.setMetallicFactor(0).setRoughnessFactor(0.08);
  // Drawn as tan; the viewer's saturation boost turns that orange.
  if (/bronze/i.test(n)) m.setMetallicFactor(0.6).setRoughnessFactor(0.5).setBaseColorFactor([0.27, 0.21, 0.15, 1]);
}

const scene = doc.getRoot().listScenes()[0];
const find = (re: RegExp) => {
  const hits: Node[] = [];
  scene.traverse((n) => void (re.test(n.getName()) && n.listChildren().length && hits.push(n)));
  if (!hits.length) throw new Error(`not in the drawing: ${re}`);
  return hits[0];
};
const van = find(/Sprinter 2500 Cargo Van.*- Body/).getParentNode()!;
const liner = find(/^Interior blackout liner/);
const stock = find(/^Sprinter Wheels & Tires/);
const at = find(/^Wheels & Tires - Black Rhino/);
const rack = find(/Safari Rack/);

const mid = (n: Node, k: number) => (getBounds(n).min[k] + getBounds(n).max[k]) / 2;
const rear = stock.listChildren().sort((a, b) => mid(a, 0) - mid(b, 0))[0];
const shift = [WELL_MID - mid(rear, 0), UP, CENTRE - mid(van, 2)];

const mul = (a: mat4, b: mat4) =>
  Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0)) as mat4;
/** Everything under `root`, as one mesh with one primitive per material. */
function merge(root: Node, space: (world: mat4) => mat4, skip?: Node) {
  const by = new Map<Material | null, Primitive[]>();
  const visit = (n: Node) => {
    if (n === skip) return;
    for (const p of n.getMesh()?.listPrimitives() ?? []) {
      const c = p.clone();
      for (const s of c.listSemantics()) {
        // Only textured materials need UVs; dropping the rest lets parts join.
        if (s !== "POSITION" && s !== "NORMAL" && !(s === "TEXCOORD_0" && p.getMaterial()?.getBaseColorTexture())) c.setAttribute(s, null);
        else c.setAttribute(s, p.getAttribute(s)!.clone());
      }
      if (c.getIndices()) c.setIndices(c.getIndices()!.clone());
      transformPrimitive(c, space(n.getWorldMatrix()));
      by.set(p.getMaterial(), [...(by.get(p.getMaterial()) ?? []), c]);
    }
    n.listChildren().forEach(visit);
  };
  visit(root);
  const mesh = doc.createMesh(root.getName());
  for (const prims of by.values()) mesh.addPrimitive(prims.length > 1 ? joinPrimitives(prims) : prims[0]);
  return mesh;
}
const moved = (dx: number) => (w: mat4) => {
  const m = [...w] as mat4;
  m[12] += shift[0] + dx; m[13] += shift[1]; m[14] += shift[2];
  return m;
};

const out: Node[] = [
  doc.createNode("body").setMesh(merge(van, moved(0), liner)),
  doc.createNode("liner").setMesh(merge(liner, moved(0))),
  doc.createNode("rack").setMesh(merge(rack, moved(PARKED))),
];
/* The four wheels of a set are one wheel drawn four times: keep one mesh. */
for (const [name, set, dx] of [["wheels-stock", stock, 0], ["wheels-at", at, PARKED]] as const) {
  const [first, ...rest] = set.listChildren();
  const inv = invertRigid(first.getWorldMatrix());
  const mesh = merge(first, (w) => mul(inv, w));
  const group = doc.createNode(name);
  for (const w of [first, ...rest]) group.addChild(doc.createNode(`${name} wheel`).setMesh(mesh).setMatrix(moved(dx)(w.getWorldMatrix())));
  out.push(group);
}
for (const n of scene.listChildren()) scene.removeChild(n);
for (const n of doc.getRoot().listNodes()) if (!out.includes(n) && !out.includes(n.getParentNode()!)) n.dispose();
for (const n of out) scene.addChild(n);
for (const n of out) {
  const b = getBounds(n);
  console.log(n.getName().padEnd(13), b.min.map((v) => v.toFixed(2)).join(" "), "to", b.max.map((v) => v.toFixed(2)).join(" "));
}

const graded = join(mkdtempSync(join(tmpdir(), "exterior-model-")), "graded.glb");
await io.write(graded, doc);
// Never thin the mesh (simplify): it dents the body panels and saves almost nothing.
compressForWeb(graded, output);

/** Inverse of a rotate-scale-move matrix, by cofactors. */
function invertRigid(m: mat4): mat4 {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m;
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
  const r = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det);
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0,
    -(r[0] * x + r[3] * y + r[6] * z), -(r[1] * x + r[4] * y + r[7] * z), -(r[2] * x + r[5] * y + r[8] * z), 1] as mat4;
}
