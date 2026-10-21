/**
 * The shape of a die, with no renderer attached: the geometry with every face
 * mapped into one label atlas, which value each face carries, and how to turn
 * the die so a given value faces the camera upright. Pure three.js math, so it
 * runs under vitest without a DOM; diceScene.ts paints and animates it.
 */
import { dieLabel, type DieSides } from './dieLabels';
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, Quaternion, Vector2, Vector3 } from 'three';

export interface DieFace {
  value: number;
  /** outward normal, in the die's own space */
  normal: Vector3;
  /** the direction the face's label reads "up", in the die's own space */
  up: Vector3;
}

export interface DieModel {
  sides: DieSides;
  /** non-indexed; `uv` points into the atlas, value N in cell N-1, the last cell blank */
  geometry: BufferGeometry;
  /** faces[value - 1] */
  faces: DieFace[];
  cols: number;
  rows: number;
  labels: string[];
  /** where a label's centre sits inside its cell, in cell uv (v up) */
  anchor: [number, number];
  /** label height as a share of the cell */
  labelScale: number;
}

/** Inset kept clear around each cell so filtering never bleeds a neighbour's label in. */
const PAD = 0.04;

export { accentOf, dieLabel, type DieSides } from './dieLabels';

export function buildDie(sides: DieSides): DieModel {
  if (sides === 20) return buildD20();
  if (sides === 6) return buildD6();
  return buildCoin();
}

/**
 * The rotation that leaves `face` pointing at the camera (+Z) with its label
 * upright (+Y) — where every roll comes to rest.
 */
export function restingQuaternion(face: DieFace, out = new Quaternion()): Quaternion {
  const toCamera = new Quaternion().setFromUnitVectors(face.normal, Z);
  const up = face.up.clone().applyQuaternion(toCamera);
  const spin = new Quaternion().setFromAxisAngle(Z, Math.PI / 2 - Math.atan2(up.y, up.x));
  return out.multiplyQuaternions(spin, toCamera);
}

const Z = new Vector3(0, 0, 1);

function buildD20(): DieModel {
  const ico = new IcosahedronGeometry(1, 0);
  const g = ico.index ? ico.toNonIndexed() : ico;
  const tris = triangles(g);
  // opposite faces add up to 21, like a real d20
  const value = new Array<number>(tris.length).fill(0);
  let next = 1;
  tris.forEach((t, i) => {
    if (value[i]) return;
    const j = tris.findIndex((o, k) => k !== i && !value[k] && o.normal.dot(t.normal) < -0.99);
    value[i] = next;
    value[j] = 21 - next;
    next++;
  });
  // each triangle gets its own cell: apex up, base along the bottom
  const local = [new Vector2(0.5, 1), new Vector2(0, 0), new Vector2(1, 0)];
  const faces: DieFace[] = [];
  const uv = new Float32Array(tris.length * 6);
  tris.forEach((t, i) => {
    const v = value[i]!;
    faces[v - 1] = { value: v, normal: t.normal, up: upOf(t.p, local) };
    local.forEach((l, k) => cellUv(uv, i * 3 + k, v - 1, l, 5, 5));
  });
  setUv(g, uv);
  return { sides: 20, geometry: g, faces, cols: 5, rows: 5, labels: range(20).map((n) => dieLabel(20, n)), anchor: [0.5, 1 / 3], labelScale: 0.34 };
}

function buildD6(): DieModel {
  const g = new BoxGeometry(1.3, 1.3, 1.3).toNonIndexed();
  // groups come as +x, -x, +y, -y, +z, -z: pair the opposites so they add up to 7
  const order = [1, 6, 2, 5, 3, 4];
  return fromGroups(g, 6, order, [3, 3], 0.5);
}

function buildCoin(): DieModel {
  const cylinder = new CylinderGeometry(1, 1, 0.16, 96, 3);
  // Narrow cap rings leave a rounded, bevelled lip around the struck faces.
  const pos = cylinder.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getY(i)) > 0.07) pos.setXYZ(i, pos.getX(i) * 0.95, pos.getY(i), pos.getZ(i) * 0.95);
  }
  cylinder.computeVertexNormals();
  const g = cylinder.toNonIndexed();
  cylinder.dispose();
  // Groups: milled edge, obverse, reverse.
  return fromGroups(g, 2, [0, 1, 2], [2, 2], 0.3);
}

/** Every triangle in a group belongs to the face `order[group]` (0 = blank). */
function fromGroups(g: BufferGeometry, sides: 2 | 6, order: number[], [cols, rows]: [number, number], labelScale: number): DieModel {
  const tris = triangles(g);
  const src = g.getAttribute('uv');
  const faces: DieFace[] = [];
  const uv = new Float32Array(tris.length * 6);
  g.groups.forEach((group, gi) => {
    const v = order[gi]!;
    const first = group.start / 3;
    const count = group.count / 3;
    const own = (t: number, k: number) => new Vector2(src.getX(t * 3 + k), src.getY(t * 3 + k));
    let mirrored = false;
    if (v) {
      const t = tris[first]!;
      const l = [own(first, 0), own(first, 1), own(first, 2)];
      // a face whose uv runs mirrored would print its label backwards
      mirrored = handedness(t.p, l) < 0;
      const flipped = mirrored ? l.map((p) => new Vector2(1 - p.x, p.y)) : l;
      faces[v - 1] = { value: v, normal: t.normal, up: upOf(t.p, flipped) };
    }
    for (let t = first; t < first + count; t++) {
      for (let k = 0; k < 3; k++) {
        const l = own(t, k);
        if (mirrored) l.x = 1 - l.x;
        cellUv(uv, t * 3 + k, v ? v - 1 : sides, v || sides === 2 ? l : new Vector2(0.5, 0.5), cols, rows);
      }
    }
  });
  setUv(g, uv);
  return { sides, geometry: g, faces, cols, rows, labels: range(sides).map((n) => dieLabel(sides, n)), anchor: [0.5, 0.5], labelScale };
}

interface Tri {
  p: [Vector3, Vector3, Vector3];
  normal: Vector3;
}

function triangles(g: BufferGeometry): Tri[] {
  const pos = g.getAttribute('position');
  const out: Tri[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const p: Tri['p'] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, i + k)) as Tri['p'];
    const normal = new Vector3().subVectors(p[1], p[0]).cross(new Vector3().subVectors(p[2], p[0])).normalize();
    out.push({ p, normal });
  }
  return out;
}

/** Tangent (+u) and bitangent (+v) of a triangle, the directions its texture runs along. */
function tangents(p: Tri['p'], l: Vector2[]): [Vector3, Vector3] {
  const e1 = new Vector3().subVectors(p[1], p[0]);
  const e2 = new Vector3().subVectors(p[2], p[0]);
  const d1 = new Vector2().subVectors(l[1]!, l[0]!);
  const d2 = new Vector2().subVectors(l[2]!, l[0]!);
  const r = 1 / (d1.x * d2.y - d2.x * d1.y);
  const t = e1.clone().multiplyScalar(d2.y).sub(e2.clone().multiplyScalar(d1.y)).multiplyScalar(r);
  const b = e2.clone().multiplyScalar(d1.x).sub(e1.clone().multiplyScalar(d2.x)).multiplyScalar(r);
  return [t, b];
}

function upOf(p: Tri['p'], l: Vector2[]): Vector3 {
  return tangents(p, l)[1].normalize();
}

function handedness(p: Tri['p'], l: Vector2[]): number {
  const [t, b] = tangents(p, l);
  const n = new Vector3().subVectors(p[1], p[0]).cross(new Vector3().subVectors(p[2], p[0]));
  return new Vector3().crossVectors(t, b).dot(n);
}

/** Write vertex `i`'s uv: `l` (0..1 inside a cell) placed in atlas cell `cell`, row 0 at the top. */
function cellUv(out: Float32Array, i: number, cell: number, l: Vector2, cols: number, rows: number) {
  const col = cell % cols;
  const row = Math.floor(cell / cols);
  out[i * 2] = (col + PAD + l.x * (1 - 2 * PAD)) / cols;
  out[i * 2 + 1] = (rows - 1 - row + PAD + l.y * (1 - 2 * PAD)) / rows;
}

function setUv(g: BufferGeometry, uv: Float32Array) {
  g.deleteAttribute('uv');
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1);
}
