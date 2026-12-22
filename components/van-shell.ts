/**
 * The van's exterior, put around the interior inside the same 3D view.
 *
 * model-viewer shows one model file, and each bed has its own. Rather than
 * bake the exterior into all five, it is one small file of its own
 * (scripts/exterior-model.ts) loaded once and added to the viewer's three.js
 * scene, already in the interior's frame. The scene is reached through
 * model-viewer's internal symbol: safe while the viewer is the pinned copy in
 * public/vendor, and the first thing to check when that copy is upgraded.
 */
export type ShellView = "exterior" | "both" | "interior";
export type ShellOptions = { view: ShellView; rack: boolean; tires: boolean; paint?: string };

const THREE_BASE = "/vendor/three@0.172.0";
const SHELL_SRC = "/models/sprinter-170-exterior.glb";
/* Where model-viewer fetches its own decoder, so it is already on hand. */
const DRACO = "https://www.gstatic.com/draco/versioned/decoders/1.5.6/";
const GROUND = -0.655;
const MIDDLE = -1.351; // the van's centre line
const FADE_MS = 700;

/* three.js comes from public/vendor, not npm, so it carries no types here. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Shell = { root: any; parts: Record<string, any>; solids: any[]; ghosts: any[]; ghost: any; ground: any; shade: any; seen: { solid: number; ghost: number }; away: Record<string, number>; shown: Record<string, boolean>; moves: Record<string, number> };
const load = (path: string): Promise<any> => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ path);

let shell: Promise<Shell> | null = null;
function loadShell() {
  shell ??= build().catch((e) => {
    shell = null; // let the next view try again
    throw e;
  });
  return shell;
}

async function build(): Promise<Shell> {
  const [THREE, { GLTFLoader }, { DRACOLoader }] = await Promise.all([
    load(`${THREE_BASE}/three.module.min.js`),
    load(`${THREE_BASE}/jsm/loaders/GLTFLoader.js`),
    load(`${THREE_BASE}/jsm/loaders/DRACOLoader.js`),
  ]);
  const gltf = await new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO)).loadAsync(SHELL_SRC);
  const root = gltf.scene;
  root.name = "van-shell";

  /* See-through: clear where a panel faces you, denser where it turns away, so
   * the van reads as a glass outline and the interior stays legible. Pure
   * black, here and in the ground shadow: the canvas is transparent, and the
   * viewer's colour grade turns any tint in a faint pixel into a glow. */
  const ghost = new THREE.ShaderMaterial({
    uniforms: { fade: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform float fade; varying vec3 vN; varying vec3 vV;
      void main() { float edge = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        gl_FragColor = vec4(0.0, 0.0, 0.0, fade * (0.02 + 0.3 * pow(edge, 2.5))); }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const parts: Record<string, any> = {};
  for (const n of root.children) parts[n.name] = n;
  const solids: any[] = [];
  const ghosts: any[] = [];
  const meshes: any[] = [];
  root.traverse((o: any) => o.isMesh && meshes.push(o));
  for (const m of meshes) {
    m.material = m.material.clone(); // faded per mesh, so none may be shared
    /* At full strength the studio light's reflection turns black paint taupe
     * and every roof white. */
    if (/body paint|Wheelhouse|Glass/.test(m.material.name)) m.material.specularIntensity = 0.12;
    m.raycast = () => {}; // the dots' line-of-sight check is about the interior
    m.userData.opaque = !m.material.transparent;
    m.userData.opacity = m.material.opacity;
    solids.push(m);
    // Wheels stay solid so the van still stands on something.
    let top = m;
    while (top.parent !== root) top = top.parent;
    m.userData.stays = top.name.startsWith("wheels");
    if (m.userData.stays || top.name === "liner") continue;
    const g = new THREE.Mesh(m.geometry, ghost);
    g.raycast = () => {};
    g.renderOrder = 10;
    m.add(g);
    ghosts.push(g);
  }

  /* The viewer's own shadow falls at the interior's floor; this one is the ground. */
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d")!;
  const fill = x.createRadialGradient(64, 64, 8, 64, 64, 64);
  fill.addColorStop(0, "rgba(0,0,0,.5)");
  fill.addColorStop(0.6, "rgba(0,0,0,.28)");
  fill.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = fill;
  x.fillRect(0, 0, 128, 128);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(8.6, 3.4),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(3.4, GROUND, MIDDLE);
  ground.raycast = () => {};
  root.add(ground);
  /* And this one catches the van's shadow from the light. */
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.ShadowMaterial({ opacity: 0 }));
  shade.rotation.x = -Math.PI / 2;
  shade.position.set(3.4, GROUND, MIDDLE);
  shade.receiveShadow = true;
  shade.raycast = () => {};
  root.add(shade);
  return { root, parts, solids, ghosts, ghost, ground, shade, seen: { solid: 0, ghost: 0 }, away: {}, shown: {}, moves: {} };
}

/* The rack and the wheels float in and out like the interior pieces (owner,
 * 2026-12-22), on the same timing and curves as scripts/modular-models.ts. The
 * rack comes down from above, each wheel in from its own side of the van. */
const TRAVEL = 1.4;
const IN_MS = 1300;
const OUT_MS = 700;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const arrive = (t: number) => easeInOut(t) * 0.35 + (1 - (1 - t) ** 4) * 0.65;

function float(s: Shell, scene: any, name: string, show: boolean, still: boolean, wait = 0) {
  if (s.shown[name] === show) return;
  const first = s.shown[name] === undefined;
  s.shown[name] = show;
  const mine = (s.moves[name] = (s.moves[name] ?? 0) + 1);
  const part = s.parts[name];
  const nodes: any[] = name === "rack" ? [part] : part.children;
  const from = s.away[name] ?? 1;
  const to = show ? 0 : 1;
  const ms = first || still ? 0 : show ? IN_MS : OUT_MS;
  const start = performance.now() + (ms && from === 1 ? wait : 0);
  const frame = (now: number) => {
    if (mine !== s.moves[name]) return;
    const t = ms ? Math.min(1, Math.max(0, (now - start) / ms)) : 1;
    const away = (s.away[name] = from + (to - from) * (show ? arrive(t) : easeInOut(t)));
    part.visible = show ? !ms || now >= start : t < 1;
    for (const n of nodes) {
      n.userData.rest ??= n.position.clone();
      n.position.copy(n.userData.rest);
      if (name === "rack") n.position.y += TRAVEL * away;
      else n.position.z += Math.sign(n.position.z - MIDDLE) * TRAVEL * away;
    }
    scene.queueRender();
    if (t < 1) requestAnimationFrame(frame);
  };
  frame(performance.now());
}

/** A bright light from the viewer's upper left, inside and out, that casts
 * real shadows (owner, 2026-12-22). It keeps its place beside the camera, so
 * whichever side of the van is turned to you is the lit one. `solid` is how
 * much of the exterior is showing: dark paint needs more light than cabinets.
 * Brightness is set here, not by the viewer's exposure, which its colour grade
 * does not pick up when it changes. */
const INSIDE = { sun: 1.5, studio: 1 };
const OUTSIDE = { sun: 2.6, studio: 0.8 };
const setLight = (scene: any, solid: number) => {
  scene.userData.sun.intensity = INSIDE.sun + (OUTSIDE.sun - INSIDE.sun) * solid;
  scene.environmentIntensity = INSIDE.studio + (OUTSIDE.studio - INSIDE.studio) * solid;
};
async function addLight(viewer: any, scene: any) {
  const THREE = await load(`${THREE_BASE}/three.module.min.js`);
  if (!scene.userData.sun) {
    let proto = viewer;
    let key: symbol | undefined;
    while (proto && !key) {
      key = Object.getOwnPropertySymbols(proto).find((k) => k.description === "renderer");
      proto = Object.getPrototypeOf(proto);
    }
    const { shadowMap } = viewer[key!].threeRenderer;
    shadowMap.enabled = true;
    shadowMap.type = THREE.PCFSoftShadowMap;
    shadowMap.autoUpdate = false;
    const sun = (scene.userData.sun = new THREE.DirectionalLight("#fffaf2", INSIDE.sun));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 25 });
    scene.add(sun, sun.target);
    const right = new THREE.Vector3();
    const back = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    let fresh = false;
    scene.onBeforeRender = () => {
      if (fresh) return; // a frame draws the scene several times; once is enough
      fresh = true;
      requestAnimationFrame(() => (fresh = false));
      right.setFromMatrixColumn(scene.camera.matrixWorld, 0).setY(0).normalize();
      back.crossVectors(right, up);
      scene.target.getWorldPosition(sun.target.position);
      sun.position.copy(sun.target.position).addScaledVector(right, -7).addScaledVector(back, 6).addScaledVector(up, 8);
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      shadowMap.needsUpdate = true;
    };
  }
  /* Glass casts none, nor does anything under 4 cm: thousands of screws and
   * hinges that would cost a phone more than they show. */
  const size = new THREE.Vector3();
  for (const root of [scene.model, scene.model.parent.getObjectByName("van-shell")]) {
    root?.traverse((o: any) => {
      if (!o.isMesh || o.userData.lit || o.material.isShaderMaterial || o.material.isShadowMaterial || o.material.isMeshBasicMaterial) return;
      o.userData.lit = true;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      o.castShadow = !o.material.transparent && o.geometry.boundingSphere.radius * o.getWorldScale(size).x > 0.04;
      o.receiveShadow = true;
    });
  }
  scene.queueRender();
}

/** The flares around the bed windows are always the van's colour (owner,
 * 2026-12-22), with the body's finish, and their glass is tinted like the
 * cab's. They come with the bed's model and share its materials, so each gets
 * one of its own. */
function paintFlares(scene: any, paint: string) {
  scene.model.traverse((o: any) => {
    const flare = o.isMesh && /Soft_Cloud/.test(o.material.name);
    if (!flare && !(o.isMesh && /Glass/.test(o.material.name))) return;
    let p = o;
    while (p && !/^WN\d/.test(p.name)) p = p.parent;
    if (!p) return;
    if (!o.userData.own) {
      o.userData.own = true;
      o.material = o.material.clone();
      if (flare) Object.assign(o.material, { roughness: 0.35, metalness: 0, ior: 1000, specularIntensity: 0.12 });
      else {
        o.material.color.set("#0d1216");
        o.material.opacity = 0.85;
        o.material.specularIntensity = 0.12;
      }
    }
    if (flare) o.material.color.set(paint);
  });
  scene.queueRender();
}

let run = 0;
/** Fades the viewer to `view`. Loads the exterior the first time it is wanted. */
export async function showShell(viewer: HTMLElement, { view, rack, tires, paint }: ShellOptions) {
  const mine = ++run;
  const sym = Object.getOwnPropertySymbols(viewer).find((k) => k.description === "scene");
  const scene = sym && (viewer as any)[sym];
  if (!scene?.model) return;
  if (paint) paintFlares(scene, paint);
  if (view === "interior" && !shell) {
    await addLight(viewer, scene);
    return setLight(scene, 0);
  }
  const s = await loadShell();
  if (mine !== run) return;
  const home = scene?.model?.parent;
  if (!home) return;
  if (s.root.parent !== home) home.add(s.root);
  await addLight(viewer, scene);
  if (mine !== run) return;

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  float(s, scene, "rack", rack, still);
  // One set rolls out before the other comes in: they share the same spot.
  float(s, scene, tires ? "wheels-stock" : "wheels-at", false, still);
  float(s, scene, tires ? "wheels-at" : "wheels-stock", true, still, OUT_MS);
  for (const { material: m } of paint ? s.solids : []) {
    if (/body paint/.test(m.name)) m.color.set(paint);
    else if (/Wheelhouse/.test(m.name)) m.color.set(paint).multiplyScalar(0.36); // body colour in shadow
  }

  const inside: any[] = [];
  const outside = /^(WN|PT)\d/; // two beds carry their windows inside them
  scene.model.traverse((o: any) => {
    if (!o.isMesh) return;
    for (let p = o; p && p !== scene.model; p = p.parent) if (outside.test(p.name)) return;
    inside.push(o);
  });

  const from = { ...s.seen };
  const to = { solid: view === "exterior" ? 1 : 0, ghost: view === "both" ? 1 : 0 };
  const ms = still ? 0 : FADE_MS;
  const start = performance.now();
  const frame = (now: number) => {
    if (mine !== run) return;
    const t = ms ? Math.min(1, Math.max(0, (now - start) / ms)) : 1;
    const e = t * t * (3 - 2 * t);
    const solid = (s.seen.solid = from.solid + (to.solid - from.solid) * e);
    const ghost = (s.seen.ghost = from.ghost + (to.ghost - from.ghost) * e);
    s.root.visible = solid + ghost > 0;
    s.ghost.uniforms.fade.value = ghost;
    for (const g of s.ghosts) g.visible = ghost > 0;
    const wheels = Math.min(1, solid + ghost);
    for (const m of s.solids) {
      const o = m.userData.stays ? wheels : solid;
      m.material.visible = o > 0;
      m.material.opacity = m.userData.opacity * o;
      const see = !m.userData.opaque || o < 1;
      if (m.material.transparent !== see) {
        m.material.transparent = see;
        m.material.needsUpdate = true;
      }
    }
    s.ground.material.opacity = wheels;
    s.shade.material.opacity = 0.35 * solid;
    setLight(scene, solid);
    /* Behind the solid exterior only what shows on the outside stays: the
     * bed windows and the Pop-Top. A few interior parts reach past the skin. */
    for (const m of inside) m.visible = solid < 1;
    scene.queueRender();
    if (t < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
