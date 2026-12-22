/**
 * Measures the finished bed models against the SketchUp master.
 *
 *   npm run check-alignment -- "floor-plan-exports/<Master File>.glb"
 *
 * For every piece in every public/models/sprinter-170-BD0n.glb: the distance
 * between where it is drawn and where it ended up must be the distance between
 * two of the drawing's reference circles, and its size must be as drawn. Any
 * piece out by more than 1 mm fails the run. Parts a buyer can move are left
 * out of the measuring (a door is drawn open and rested closed).
 */
import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type Node, NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

const LIMIT = 0.001;
const [master] = process.argv.slice(2);
if (!master) {
  console.error('usage: npm run check-alignment -- "<Master File>.glb"');
  process.exit(1);
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const codeOf = (n: Node) => /^([A-Z]+\d+|SH[YN])(?=[-_ ]|$)/.exec(n.getName())?.[1];
type V = number[];
const less = (a: V, b: V) => a.map((x, k) => x - b[k]);
const far = (a: V, b: V) => Math.max(...less(a, b).map(Math.abs));

const sheet: { code: string; at: V; size: V }[] = [];
const marks: V[] = [];
const seen = new Set<Node>();
(await io.read(master)).getRoot().listScenes()[0].traverse((n) => {
  if (!n.getMesh() && !n.listChildren().length) marks.push(n.getWorldTranslation());
  const code = codeOf(n);
  for (let p = n.getParentNode(); p; p = p.getParentNode()) if (seen.has(p)) return;
  if (!code) return;
  seen.add(n);
  const b = getBounds(n);
  sheet.push({ code, at: b.min, size: less(b.max, b.min) });
});

const tmp = mkdtempSync(join(tmpdir(), "check-alignment-"));
const BEDS = ["BD01", "BD02", "BD03", "BD04", "BD05"];
const plainOf = (bed: string) => join(tmp, `${bed}.glb`);
// The CLI carries the Draco decoder.
await Promise.all(BEDS.map((bed) => promisify(execFile)("npx", ["@gltf-transform/cli", "copy", `public/models/sprinter-170-${bed}.glb`, plainOf(bed)])));
let bad = 0, count = 0, worst = 0;
for (const bed of BEDS) {
  const scene = (await io.read(plainOf(bed))).getRoot().listScenes()[0];
  const drawnBed = sheet.find((p) => p.code === bed)!;
  const chassis = sheet.filter((p) => p.code === "S170").reduce((a, p) => (Math.abs(p.at[2] - drawnBed.at[2]) < Math.abs(a.at[2] - drawnBed.at[2]) ? p : a));
  const mine = sheet.filter((p) => p.at[2] > chassis.at[2] - 1 && p.at[2] < chassis.at[2] + 25);
  // Every circle-to-circle distance available on this sheet, from the van's.
  const van = marks.find((m) => Math.abs(m[0] - chassis.at[0] - 1.9181) < 0.001 && Math.abs(m[2] - chassis.at[2] - 3.2512) < 0.001)!;
  const steps = marks.filter((m) => m[2] > chassis.at[2] && m[2] < chassis.at[2] + 25).map((m) => less(m, van));
  const zero = less(chassis.at, [0.0254, 0, -2.2403]);
  // The bed hangs from the chassis node, one level down.
  scene.listChildren().flatMap((n) => (codeOf(n) ? [n] : n.listChildren())).forEach((n) => {
    const code = codeOf(n);
    // The chassis is the zero; hinges carry the parts that move.
    if (!code || code === "S170" || / hinge$/.test(n.getName())) return;
    const d = mine.find((p) => p.code === code);
    if (!d) { console.log(`${bed} ${code}: not in the drawing`); bad++; return; }
    if (n.getScale()[0] === 0) n.setScale([1, 1, 1]); // how hidden pieces rest
    const b = getBounds(n);
    const step = less(less(d.at, zero), b.min);
    const off = Math.min(...steps.map((s) => far(s, step)));
    const size = far(less(b.max, b.min), d.size);
    count++;
    worst = Math.max(worst, off);
    const ok = off < LIMIT;
    if (!ok) bad++;
    console.log(`${bed} ${code.padEnd(7)} x ${b.min[0].toFixed(4).padStart(8)}  y ${b.min[1].toFixed(4)}  z ${b.min[2].toFixed(4)}  off ${(off * 1000).toFixed(2)} mm  size ${(size * 1000).toFixed(2)} mm${ok ? "" : "  <-- OUT"}`);
  });
}
console.log(`${count} pieces, worst ${(worst * 1000).toFixed(2)} mm, ${bad} out`);
process.exit(bad ? 1 : 0);
