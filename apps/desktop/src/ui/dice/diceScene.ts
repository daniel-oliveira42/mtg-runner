/**
 * Dice drawn in 3D, each in the roller's colour: a body in the seat's hue,
 * gold edges and ivory labels, lit from just above the camera with a rim
 * light in the same hue. The face that came up lights up unshaded once the die
 * lands, so the number the table reads is the one the caption names. Loaded on demand (Die3D.tsx
 * `preloadDice`) so three.js never weighs on the first paint.
 *
 * ONE WebGL renderer serves every die on screen: each die keeps its own scene
 * and a plain 2D canvas, and the shared renderer draws it into a corner of an
 * offscreen buffer that is then copied across. A context per die meant a
 * shader compile and an environment map per die — the "quem começa?" plates
 * plus the centre stage froze the page for seconds and made browsers drop
 * contexts. `warmDice` builds the renderer and compiles ahead of the first roll.
 *
 * The result is already known when a roll starts — the engine settled it — so
 * `show` is theatre along a path planned back from that face (rollPath.ts):
 * tumble fast, bleed speed, and roll up onto the value with a rock on its
 * edge. The last face to come up is the result; nothing turns it after.
 * The rim light flares gold on a natural 20 and red on a natural 1.
 */
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Euler,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Quaternion,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildDie, restingQuaternion, type DieModel } from './diceFaces';
import { accentOf, type DieSides } from './dieLabels';
import { rollPath, rollTurns } from './rollPath';
import { COIN_BEADS, COIN_DETAILS, COIN_SYMBOLS } from './coinSymbols';
import { coinPose } from './coinMotion';

export interface TumbleOptions {
  durationMs: number;
  /** Resume the toss already visible in the lightweight coin while WebGL loaded. */
  elapsedMs?: number;
  /** push the camera in while the die slows down (the centre stage) */
  dolly?: boolean;
}

export interface DieScene {
  /** null: wait for a roll, turning slowly. A value: come to rest on it — tumbling, dropping in, or at once. */
  show(value: number | null, how: TumbleOptions | 'drop' | 'snap'): Promise<void>;
  dispose(): void;
}

/** What the body is mixed toward from the roller's hue, so the labels keep their contrast. */
const SHADE = '#10131a';
const GOLD = '#f3d48a';
const INK = '#fff6e2';
const EDGE = '#f3d48a';
const CRIT = '#ffd36b';
const FUMBLE = '#ff4a3d';
const CAMERA_Z = 5.4;
const DOLLY_Z = 4.5;
const RIM = 2;

/**
 * The d6 and the coin rest a touch off face-on so they read as solids; the
 * d20 rests square to the camera — its neighbouring faces sit close enough
 * that any tilt makes another number look like the result.
 */
const TILT: Record<DieSides, Quaternion> = {
  2: new Quaternion().setFromEuler(new Euler(-0.2, 0.16, 0)),
  6: new Quaternion().setFromEuler(new Euler(-0.2, 0.22, 0)),
  20: new Quaternion(),
};
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);

// ---------------------------------------------------------------- the shared renderer

interface Die {
  tick(now: number, dt: number): void;
}

interface Engine {
  renderer: WebGLRenderer;
  env: Texture;
  /** the offscreen buffer's size, grown to fit the largest die */
  w: number;
  h: number;
  dice: Set<Die>;
  raf: number;
  last: number;
}

let engine: Engine | null = null;

function getEngine(): Engine {
  if (engine) return engine;
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  const made: Engine = { renderer, env, w: 1, h: 1, dice: new Set(), raf: 0, last: 0 };
  renderer.domElement.addEventListener('webglcontextlost', () => {
    // start over on the next die; the ones on screen keep their last frame
    if (engine === made) engine = null;
    cancelAnimationFrame(made.raf);
  });
  engine = made;
  return made;
}

function attach(e: Engine, die: Die) {
  e.dice.add(die);
  if (e.raf) return;
  e.last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(now - e.last, 50) / 16.7;
    e.last = now;
    for (const d of e.dice) d.tick(now, dt);
    e.raf = e.dice.size ? requestAnimationFrame(frame) : 0;
  };
  e.raf = requestAnimationFrame(frame);
}

function draw(e: Engine, scene: Scene, camera: PerspectiveCamera, target: CanvasRenderingContext2D) {
  const { width: w, height: h } = target.canvas;
  if (!w || !h) return;
  if (w > e.w || h > e.h) {
    e.w = Math.max(e.w, w);
    e.h = Math.max(e.h, h);
    e.renderer.setSize(e.w, e.h, false);
  }
  // GL counts y from the bottom: put the die in the buffer's top-left corner
  e.renderer.setViewport(0, e.h - h, w, h);
  e.renderer.setScissor(0, e.h - h, w, h);
  e.renderer.setScissorTest(true);
  e.renderer.render(scene, camera);
  target.clearRect(0, 0, w, h);
  target.drawImage(e.renderer.domElement, 0, 0, w, h, 0, 0, w, h);
}

// ---------------------------------------------------------------- per-die assets, shared by every die of a size and colour

interface Kit {
  model: DieModel;
  atlas: CanvasTexture;
  material: MeshStandardMaterial;
  edges: EdgesGeometry;
  edgeMaterial: LineBasicMaterial;
  /** the triangles of each face, for lighting up the result (faces[value - 1]) */
  faces: BufferGeometry[];
}

const kits = new Map<string, Kit>();

/** Each seat rolls its own colour: the body is the seat's hue, darkened enough for the labels. */
function kitFor(sides: DieSides, hue: string): Kit {
  const id = `${sides}:${hue}`;
  let kit = kits.get(id);
  if (!kit) {
    const model = buildDie(sides);
    const coin = sides === 2;
    const body = coin ? new Color('#b39560') : new Color(hue).lerp(new Color(SHADE), 0.52);
    const atlas = paintAtlas(model, `#${body.getHexString()}`);
    const relief = coin ? paintAtlas(model, '#777777', true) : null;
    kit = {
      model,
      atlas,
      material: new MeshStandardMaterial({ map: atlas, metalness: coin ? 0.78 : 0.45, roughness: coin ? 0.34 : 0.4,
        flatShading: !coin, bumpMap: relief, bumpScale: coin ? 0.035 : 0 }),
      edges: new EdgesGeometry(model.geometry, 20),
      edgeMaterial: new LineBasicMaterial({ color: coin ? '#c7a76a' : EDGE, transparent: coin, opacity: coin ? 0.45 : 1 }),
      faces: model.faces.map((f) => faceGeometry(model, f.normal)),
    };
    kits.set(id, kit);
  }
  return kit;
}

/** The triangles of `model` that face along `normal`, nudged out so they draw over the body. */
function faceGeometry(model: DieModel, normal: Vector3): BufferGeometry {
  const pos = model.geometry.getAttribute('position');
  const uv = model.geometry.getAttribute('uv');
  const p: number[] = [];
  const t: number[] = [];
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    if (n.dot(normal) < 0.999) continue;
    for (const [k, v] of [a, b, c].entries()) {
      v.addScaledVector(normal, 0.004);
      p.push(v.x, v.y, v.z);
      t.push(uv.getX(i + k), uv.getY(i + k));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new Float32BufferAttribute(t, 2));
  return g;
}

/** Build the renderer, the labels and the shaders now, so the first roll does not stall. */
export async function warmDice(): Promise<void> {
  await loadFont();
  const e = getEngine();
  for (const sides of [20, 2, 6] as const) {
    const { scene, camera, glow } = stageFor(kitFor(sides, GOLD), GOLD, e.env);
    await e.renderer.compileAsync(scene, camera);
    (glow.material as MeshBasicMaterial).dispose();
  }
}

function loadFont(): Promise<unknown> {
  return document.fonts?.load('600 64px Fraunces').catch(() => undefined) ?? Promise.resolve();
}

function stageFor(kit: Kit, hue: string, env: Texture) {
  const scene = new Scene();
  scene.environment = env;
  scene.environmentIntensity = kit.model.sides === 2 ? 0.85 : 0.35;
  const camera = new PerspectiveCamera(30, 1, 0.1, 50);
  camera.position.set(0, 0, CAMERA_Z);
  const mesh = new Mesh(kit.model.geometry, kit.material);
  mesh.add(new LineSegments(kit.edges, kit.edgeMaterial));
  // the result face, drawn unlit over the body once the die lands (opacity 0 until then)
  const glow = new Mesh(kit.faces[0], new MeshBasicMaterial({ map: kit.atlas, transparent: true, opacity: 0, depthWrite: false }));
  mesh.add(glow);
  const lift = new Group();
  lift.add(mesh);
  scene.add(lift);
  scene.add(new AmbientLight(0xffffff, 0.25));
  // from just above the camera: the face turned to the viewer is the brightest one
  const key = new DirectionalLight(0xfff1d0, 1.9);
  key.position.set(-1, 2, 6);
  scene.add(key);
  const rim = new PointLight(new Color(hue), RIM, 0, 0);
  rim.position.set(2.6, -2.2, 2.6);
  scene.add(rim);
  return { scene, camera, mesh, lift, rim, glow };
}

// ---------------------------------------------------------------- one die

export async function createDieScene(canvas: HTMLCanvasElement, opts: { sides: DieSides; motion: 'full' | 'reduced' }): Promise<DieScene> {
  if (opts.sides !== 2) await loadFont();
  const e = getEngine();
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  const hue = getComputedStyle(canvas).getPropertyValue('--hue').trim() || GOLD;
  const kit = kitFor(opts.sides, hue);
  const { scene, camera, mesh, lift, rim, glow } = stageFor(kit, hue, e.env);
  const glowMaterial = glow.material as MeshBasicMaterial;
  let glowTarget = 0;
  const baseRim = rim.color.clone();
  const coinFront = restingQuaternion(kit.model.faces[0]!);
  if (opts.sides === 2) mesh.quaternion.copy(coinFront).premultiply(TILT[2]);
  else mesh.quaternion.setFromAxisAngle(new Vector3(1, 0.4, 0.2).normalize(), 0.7);

  let dirty = true;
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h || (w === canvas.width && h === canvas.height)) return;
    canvas.width = w;
    canvas.height = h;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  let mode: 'idle' | 'roll' | 'rest' = 'idle';
  let rimTarget = RIM;
  // the current roll
  let t0 = 0;
  let duration = 0;
  let dolly = false;
  let bounces = 0;
  let coinToss = false;
  let rollValue = 1;
  let done: (() => void) | null = null;
  let path: ReturnType<typeof rollPath> | null = null;
  const target = new Quaternion();
  const poseRotation = new Quaternion();
  const poseEuler = new Euler();

  const tumble = (now: number) => {
    const t = Math.max(0, Math.min(1, (now - t0) / Math.max(1, duration)));
    if (coinToss) {
      const p = coinPose(t, rollValue, duration, dolly);
      mesh.quaternion.copy(coinFront).premultiply(poseRotation.setFromAxisAngle(X, p.flip));
      mesh.quaternion.premultiply(poseRotation.setFromEuler(poseEuler.set(-0.2, p.yaw, p.wobble)));
      lift.position.y = p.height;
      camera.position.z = p.cameraZ;
    } else {
      path!(t, mesh.quaternion);
      // Bounces shrink, down on the table well before the die stops turning.
      const b = Math.min(1, t / 0.7);
      lift.position.y = bounces ? Math.abs(Math.sin(b * Math.PI * bounces)) * 0.45 * Math.pow(1 - b, 1.3) : 0.5 * (1 - b) * (1 - b);
      if (dolly) camera.position.z = CAMERA_Z - (CAMERA_Z - DOLLY_Z) * easeInOut(t);
    }
    if (t >= 1) {
      mesh.quaternion.copy(target);
      lift.position.y = 0;
      mode = 'rest';
      const finish = done;
      done = null;
      finish?.();
    }
  };

  const die: Die = {
    tick(now, dt) {
      if (mode === 'idle' && opts.motion === 'full') {
        mesh.rotateOnWorldAxis(Y, 0.006 * dt);
        mesh.rotateOnWorldAxis(X, 0.0025 * dt);
        dirty = true;
      } else if (mode === 'roll') {
        tumble(now);
        dirty = true;
      }
      if (Math.abs(glowMaterial.opacity - glowTarget) > 0.005) {
        glowMaterial.opacity += (glowTarget - glowMaterial.opacity) * Math.min(1, 0.15 * dt);
        dirty = true;
      }
      if (Math.abs(rim.intensity - rimTarget) > 0.01) {
        rim.intensity += (rimTarget - rim.intensity) * Math.min(1, 0.12 * dt);
        dirty = true;
      }
      if (!dirty) return;
      dirty = false;
      draw(e, scene, camera, ctx);
    },
  };
  attach(e, die);

  const land = (value: number) => {
    const accent = accentOf(opts.sides, value);
    rim.color.set(accent === 'crit' ? CRIT : accent === 'fumble' ? FUMBLE : baseRim);
    rim.intensity = accent ? 9 : 5;
    rimTarget = accent ? 4 : RIM;
    glow.geometry = kit.faces[value - 1]!;
    // brighter than any lit face, and never tinted: the number must stay legible
    glowMaterial.color.setScalar(opts.sides === 2 ? 1.05 : 1.6);
    glowTarget = opts.sides === 2 ? 0.12 : 1;
    dirty = true;
  };

  // Never replace the detailed loading coin with an empty canvas for one frame.
  draw(e, scene, camera, ctx);

  return {
    show(value, how) {
      done = null;
      camera.position.z = CAMERA_Z;
      rim.color.copy(baseRim);
      rimTarget = RIM;
      glowMaterial.opacity = glowTarget = 0;
      coinToss = false;
      dirty = true;
      if (value === null) {
        mode = 'idle';
        return Promise.resolve();
      }
      restingQuaternion(kit.model.faces[value - 1]!, target).premultiply(TILT[opts.sides]);
      if (how === 'snap') {
        mesh.quaternion.copy(target);
        lift.position.y = 0;
        mode = 'rest';
        land(value);
        draw(e, scene, camera, ctx);
        return Promise.resolve();
      }
      if (how === 'drop') {
        // a short fall onto the face from a slight tilt
        const heading = Math.random() * Math.PI * 2;
        const tilt = new Quaternion().setFromAxisAngle(new Vector3(Math.cos(heading), Math.sin(heading), 0), 0.9);
        path = rollPath(tilt.multiply(target), target, { turns: 0, spins: 0, blend: 1 });
        duration = 450;
        bounces = 0;
        dolly = false;
      } else {
        duration = how.durationMs;
        coinToss = opts.sides === 2;
        rollValue = value;
        if (!coinToss) path = rollPath(mesh.quaternion, target, { turns: rollTurns(duration), spins: Math.random() < 0.5 ? 1 : 0 });
        bounces = 3;
        dolly = !!how.dolly;
      }
      t0 = performance.now() - (typeof how === 'object' ? how.elapsedMs ?? 0 : 0);
      mode = 'roll';
      return new Promise<void>((resolve) => {
        done = () => {
          land(value);
          resolve();
        };
        tumble(performance.now());
        draw(e, scene, camera, ctx);
      });
    },
    dispose() {
      done = null;
      observer.disconnect();
      e.dice.delete(die);
      glowMaterial.dispose();
    },
  };
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** The label atlas: the body colour everywhere, each value in ivory in its own cell. */
function paintAtlas(model: DieModel, body: string, relief = false): CanvasTexture {
  const cell = model.sides === 2 ? 512 : 256;
  const c = document.createElement('canvas');
  c.width = model.cols * cell;
  c.height = model.rows * cell;
  const g = c.getContext('2d')!;
  g.fillStyle = body;
  g.fillRect(0, 0, c.width, c.height);
  if (model.sides === 2) {
    // The third atlas cell wraps around the edge: fine vertical milling catches the light.
    const edgeY = cell;
    g.fillStyle = relief ? '#999' : '#c3a16a';
    g.fillRect(0, edgeY, cell, cell);
    for (let x = 0; x < cell; x += 4) {
      g.fillStyle = relief ? '#444' : '#806039';
      g.fillRect(x, edgeY, 1, cell);
      g.fillStyle = relief ? '#ccc' : '#dcc18a';
      g.fillRect(x + 1, edgeY, 1, cell);
    }
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  model.labels.forEach((label, i) => {
    const col = i % model.cols;
    const row = Math.floor(i / model.cols);
    if (model.sides === 2) {
      g.save();
      g.translate(col * cell, row * cell);
      g.scale(cell / 100, cell / 100);
      paintCoinFace(g, i === 0 ? 1 : 2, relief);
      g.restore();
      return;
    }
    const x = (col + model.anchor[0]) * cell;
    const y = (row + 1 - model.anchor[1]) * cell;
    g.shadowColor = 'rgba(0, 0, 0, 0.85)';
    g.shadowBlur = cell * 0.05;
    g.fillStyle = INK;
    const size = cell * model.labelScale * (label.length > 2 ? 0.62 : 1);
    g.font = `600 ${size}px Fraunces, Georgia, serif`;
    g.fillText(label, x, y);
    // 6 and 9 are underlined so they read the right way up
    if (label === '6' || label === '9') {
      const w = g.measureText(label).width;
      g.fillRect(x - w / 2, y + size * 0.42, w, size * 0.07);
    }
  });
  const tex = new CanvasTexture(c);
  tex.colorSpace = relief ? NoColorSpace : SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Restrained struck relief: the light comes from the material, not white icon ink. */
function paintCoinFace(g: CanvasRenderingContext2D, value: 1 | 2, relief: boolean) {
  const field = g.createRadialGradient(35, 28, 1, 50, 50, 65);
  field.addColorStop(0, relief ? '#777' : '#c5ab76');
  field.addColorStop(1, relief ? '#777' : '#a0804b');
  g.fillStyle = field;
  g.fillRect(0, 0, 100, 100);
  const ring = (r: number, color: string, width: number) => {
    g.beginPath();
    g.arc(50, 50, r, 0, Math.PI * 2);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  };
  ring(45.5, relief ? '#bbb' : '#d7bd86', 1.1);
  ring(41.5, relief ? '#444' : '#876435', 0.5);
  ring(41, relief ? '#999' : '#c7ac73', 0.4);
  g.fillStyle = relief ? '#ccc' : '#d5ba81';
  for (const p of COIN_BEADS) {
    g.beginPath();
    g.arc(p.x, p.y, 0.65, 0, Math.PI * 2);
    g.fill();
  }
  // Fine, deterministic tooling marks keep the surface from reading as plastic.
  g.strokeStyle = relief ? '#737373' : '#ad8d56';
  g.lineWidth = 0.12;
  for (let i = 0; i < 150; i++) {
    const x = (i * 37.19) % 100;
    const y = (i * 61.73) % 100;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 1.2, y + 0.25);
    g.stroke();
  }
  const symbol = new Path2D(COIN_SYMBOLS[value]);
  g.save();
  g.translate(0, 0.65);
  g.fillStyle = relief ? '#555' : '#836237';
  g.fill(symbol);
  g.restore();
  const raised = g.createLinearGradient(25, 20, 75, 85);
  raised.addColorStop(0, relief ? '#ccc' : '#d0b780');
  raised.addColorStop(0.55, relief ? '#aaa' : '#c6aa72');
  raised.addColorStop(1, relief ? '#999' : '#b99a61');
  g.fillStyle = raised;
  g.fill(symbol);
  g.strokeStyle = relief ? '#ddd' : '#e2ca96';
  g.lineWidth = 0.35;
  g.stroke(symbol);
  g.strokeStyle = relief ? '#666' : '#8b693b';
  g.lineWidth = 0.45;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.stroke(new Path2D(COIN_DETAILS[value]));
}
