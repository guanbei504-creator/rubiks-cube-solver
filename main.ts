// make.fun 赏金任务 Rubik's Cube solver
// 运行方式: node /bot/main.ts  (Node 22, erasable TypeScript, 零依赖)
// 输入: /input/<id>/cube.txt  (54 字符 facelet 串, Kociemba 顺序 U,R,F,D,L,B)
// 输出: /output/<id>/solution.txt (空格分隔的解法步, QTM 计分)
// 算法: Kociemba 两阶段 + QTM 成本搜索; 多个 phase-1 候选逐个求 phase-2 最优 QTM;
//       3 个轴向 x 正/逆 共 6 个变体取全局最短; 最后做同面合并/抵消的栈式约简。
// 确定性: 全部预算均为固定计数 (节点数/候选数), 不读时钟, 不用随机数。

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

// ============================== 基础数据 ==============================
// 角块顺序: URF UFL ULB UBR DFR DLF DBL DRB
// 棱块顺序: UR UF UL UB DR DF DL DB FR FL BL BR
// 面顺序:   U=0 R=1 F=2 D=3 L=4 B=5 ; move = face*3 + power (0=顺时针90, 1=180, 2=逆时针90)

export interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function identityCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// a.multiply(b): 先作用 a 再作用 b (Kociemba 约定)
export function multiply(a: Cubie, b: Cubie): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

export function inverseCubie(c: Cubie): Cubie {
  const r = identityCubie();
  for (let i = 0; i < 8; i++) {
    r.cp[c.cp[i]] = i;
    r.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    r.ep[c.ep[i]] = i;
    r.eo[c.ep[i]] = c.eo[i];
  }
  return r;
}

function cubieFrom(cp: number[], co: number[], ep: number[], eo: number[]): Cubie {
  return { cp: cp.slice(), co: co.slice(), ep: ep.slice(), eo: eo.slice() };
}

// 6 个基本顺时针转动 (Kociemba 标准表)
const BASIC_MOVES: Cubie[] = [
  // U
  cubieFrom(
    [3, 0, 1, 2, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 0, 0],
    [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  ),
  // R
  cubieFrom(
    [4, 1, 2, 0, 7, 5, 6, 3], [2, 0, 0, 1, 1, 0, 0, 2],
    [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  ),
  // F
  cubieFrom(
    [1, 5, 2, 3, 0, 4, 6, 7], [1, 2, 0, 0, 2, 1, 0, 0],
    [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]
  ),
  // D
  cubieFrom(
    [0, 1, 2, 3, 5, 6, 7, 4], [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  ),
  // L
  cubieFrom(
    [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 2, 0, 0, 2, 1, 0],
    [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  ),
  // B
  cubieFrom(
    [0, 1, 3, 7, 4, 5, 2, 6], [0, 0, 1, 2, 0, 0, 2, 1],
    [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]
  ),
];

// 18 个 move 的 cubie: [face*3+0]=CW, +1=180, +2=CCW
export const MOVE_CUBES: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  const cw = BASIC_MOVES[f];
  const half = multiply(cw, cw);
  const ccw = multiply(half, cw);
  MOVE_CUBES.push(cw, half, ccw);
}

export function moveFace(mv: number): number {
  return (mv / 3) | 0;
}
export function moveCost(mv: number): number {
  return 1; // HTM: 任意面转 (含180) 算 1 步 —— 与官方计分口径一致
}
const FACE_NAMES = ["U", "R", "F", "D", "L", "B"];
export function moveName(mv: number): string {
  const p = mv % 3;
  return FACE_NAMES[moveFace(mv)] + (p === 1 ? "2" : p === 2 ? "'" : "");
}
export function qtmOf(moves: number[]): number {
  let s = 0;
  for (const m of moves) s += moveCost(m);
  return s;
}
function opposite(f1: number, f2: number): boolean {
  return (f1 + 3) % 6 === f2;
}

// ============================== facelet 模型 ==============================
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR: string[][] = [
  ["U", "R", "F"], ["U", "F", "L"], ["U", "L", "B"], ["U", "B", "R"],
  ["D", "F", "R"], ["D", "L", "F"], ["D", "B", "L"], ["D", "R", "B"],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR: string[][] = [
  ["U", "R"], ["U", "F"], ["U", "L"], ["U", "B"], ["D", "R"], ["D", "F"],
  ["D", "L"], ["D", "B"], ["F", "R"], ["F", "L"], ["B", "L"], ["B", "R"],
];

export const SOLVED_FACELETS =
  "UUUUUUUUU" + "RRRRRRRRR" + "FFFFFFFFF" + "DDDDDDDDD" + "LLLLLLLLL" + "BBBBBBBBB";

export function faceletsToCubie(s: string): Cubie {
  const c = identityCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    for (let k = 0; k < 3; k++) {
      const ch = s[CORNER_FACELET[i][k]];
      if (ch === "U" || ch === "D") { ori = k; break; }
    }
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    for (let j = 0; j < 8; j++) {
      if (CORNER_COLOR[j][0] === c0 && CORNER_COLOR[j][1] === c1 && CORNER_COLOR[j][2] === c2) {
        c.cp[i] = j;
        c.co[i] = ori;
        break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      if (s[EDGE_FACELET[i][0]] === EDGE_COLOR[j][0] && s[EDGE_FACELET[i][1]] === EDGE_COLOR[j][1]) {
        c.ep[i] = j; c.eo[i] = 0; break;
      }
      if (s[EDGE_FACELET[i][0]] === EDGE_COLOR[j][1] && s[EDGE_FACELET[i][1]] === EDGE_COLOR[j][0]) {
        c.ep[i] = j; c.eo[i] = 1; break;
      }
    }
  }
  return c;
}

export function cubieToFacelets(c: Cubie): string {
  const out = new Array<string>(54).fill("");
  for (let i = 0; i < 8; i++) {
    const j = c.cp[i];
    const ori = c.co[i];
    for (let k = 0; k < 3; k++) {
      out[CORNER_FACELET[i][(ori + k) % 3]] = CORNER_COLOR[j][k];
    }
  }
  for (let i = 0; i < 12; i++) {
    const j = c.ep[i];
    const ori = c.eo[i];
    out[EDGE_FACELET[i][ori]] = EDGE_COLOR[j][0];
    out[EDGE_FACELET[i][1 - ori]] = EDGE_COLOR[j][1];
  }
  const centers: Array<[number, string]> = [[4, "U"], [13, "R"], [22, "F"], [31, "D"], [40, "L"], [49, "B"]];
  for (const [idx, ch] of centers) out[idx] = ch;
  return out.join("");
}

export function isSolvedCubie(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

export function applyMoves(c: Cubie, moves: number[]): Cubie {
  let r = c;
  for (const m of moves) r = multiply(r, MOVE_CUBES[m]);
  return r;
}

// 把 move 序列作用到校验: 解法正确 <=> scramble * solution = identity
export function verifySolution(scramble: Cubie, solution: number[]): boolean {
  return isSolvedCubie(applyMoves(scramble, solution));
}

// 逆序并逐个取逆 (QTM 不变)
export function invertSequence(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const f = moveFace(moves[i]);
    const p = moves[i] % 3;
    const invP = p === 0 ? 2 : p === 2 ? 0 : 1;
    out.push(f * 3 + invP);
  }
  return out;
}

// 约简: 相邻同面合并 (指数 mod 4) + 隔着一个对面步的同面合并 (对面步可交换),
// 迭代到稳定; 只会降低或保持 QTM, 不改变魔方作用
export function reduceMoves(moves: number[]): number[] {
  let seq: Array<[number, number]> = moves.map((m) => {
    const p = m % 3;
    return [moveFace(m), p === 0 ? 1 : p === 1 ? 2 : 3] as [number, number];
  });
  for (let iter = 0; iter < 12; iter++) {
    const st: Array<[number, number]> = [];
    for (const [f, e0] of seq) {
      let e = e0;
      if (st.length > 0 && st[st.length - 1][0] === f) {
        e = (e + st[st.length - 1][1]) % 4;
        st.pop();
      }
      if (e !== 0) st.push([f, e]);
    }
    seq = st;
    let changed = false;
    for (let i = 0; i + 2 < seq.length; i++) {
      if (seq[i][0] === seq[i + 2][0] && opposite(seq[i + 1][0], seq[i][0])) {
        const sum = (seq[i][1] + seq[i + 2][1]) % 4;
        const mid = seq[i + 1];
        const nf = seq[i][0];
        if (sum === 0) seq.splice(i, 3, mid);
        else seq.splice(i, 3, mid, [nf, sum]);
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  return seq.map(([f, e]) => f * 3 + (e === 1 ? 0 : e === 2 ? 1 : 2));
}

// ============================== 坐标 ==============================
function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

export function getTwist(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
export function setTwist(c: Cubie, t: number): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = t % 3;
    s += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
}
export function getFlip(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
export function setFlip(c: Cubie, f: number): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = f % 2;
    s += c.eo[i];
    f = (f / 2) | 0;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
}
// slice 坐标: 4 个中层棱 (编号>=8) 所占位置的组合序号, 还原态 = 494
export function getSlice(c: Cubie): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return comb(pos[0], 1) + comb(pos[1], 2) + comb(pos[2], 3) + comb(pos[3], 4);
}
export function setSlice(c: Cubie, idx: number): void {
  const pos: number[] = [];
  let rest = idx;
  for (let j = 3; j >= 0; j--) {
    let p = 11;
    while (comb(p, j + 1) > rest) p--;
    pos.push(p);
    rest -= comb(p, j + 1);
  }
  pos.reverse();
  const isSlicePos = new Array<boolean>(12).fill(false);
  for (const p of pos) isSlicePos[p] = true;
  let sliceEdge = 8;
  let udEdge = 0;
  for (let i = 0; i < 12; i++) {
    c.ep[i] = isSlicePos[i] ? sliceEdge++ : udEdge++;
  }
}
function permRank(arr: number[], n: number): number {
  let rank = 0;
  for (let i = 0; i < n - 1; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) cnt++;
    rank += cnt * FACT[n - 1 - i];
  }
  return rank;
}
function permUnrank(arr: number[], n: number, rank: number): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  let r = rank;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (r / f) | 0;
    r -= k * f;
    arr[i] = avail[k];
    avail.splice(k, 1);
  }
}
export function getCperm(c: Cubie): number {
  return permRank(c.cp, 8);
}
export function setCperm(c: Cubie, v: number): void {
  permUnrank(c.cp, 8, v);
}
// phase2 专用: 前 8 个位置的 UD 棱排列 (仅在 G1 内有意义)
export function getEperm(c: Cubie): number {
  return permRank(c.ep.slice(0, 8), 8);
}
export function setEperm(c: Cubie, v: number): void {
  const a = new Array<number>(8);
  permUnrank(a, 8, v);
  for (let i = 0; i < 8; i++) c.ep[i] = a[i];
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + i;
}
// phase2 专用: 中层 4 棱在中层位置内的排列
export function getSlicePerm(c: Cubie): number {
  const a = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
  return permRank(a, 4);
}
export function setSlicePerm(c: Cubie, v: number): void {
  const a = new Array<number>(4);
  permUnrank(a, 4, v);
  for (let i = 0; i < 8; i++) c.ep[i] = i;
  for (let i = 0; i < 4; i++) c.ep[8 + i] = a[i] + 8;
}

// ============================== 表生成 ==============================
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CPERM = 40320;
const N_EPERM = 40320;
const N_SLICEPERM = 24;

let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CPERM_MOVE: Uint16Array;
let EPERM_MOVE: Uint16Array;
let SLICEPERM_MOVE: Uint16Array;
let PRUNE_TS: Uint8Array;
let PRUNE_FS: Uint8Array;
let PRUNE_CS: Uint8Array;
let PRUNE_ES: Uint8Array;
let PRUNE_CP: Uint8Array;
let PRUNE_TF: Uint8Array;
let SLICE_GOAL = 494;
let tablesReady = false;

function buildCoordTable(
  size: number,
  get: (c: Cubie) => number,
  set: (c: Cubie, v: number) => void
): Uint16Array {
  const table = new Uint16Array(size * 18);
  for (let v = 0; v < size; v++) {
    const base = identityCubie();
    set(base, v);
    for (let mv = 0; mv < 18; mv++) {
      table[v * 18 + mv] = get(multiply(base, MOVE_CUBES[mv]));
    }
  }
  return table;
}

// QTM 版剪枝表: 边代价 = move 的 QTM 成本 (1 或 2), 用 Dial 算法 (桶式 Dijkstra)
// 距离即真实 QTM 距离, 对 phase2 的 QTM 搜索是紧得多的下界
function buildPrunePairQTM(
  moveA: Uint16Array, nA: number,
  moveB: Uint16Array, nB: number,
  moves: number[], goalIdx: number
): Uint8Array {
  // HTM 单位成本: BFS 分层即精确距离
  const dist = new Uint8Array(nA * nB).fill(0xff);
  const queue = new Int32Array(nA * nB);
  let qh = 0, qt = 0;
  dist[goalIdx] = 0;
  queue[qt++] = goalIdx;
  while (qh < qt) {
    const cur = queue[qh++];
    const a = (cur / nB) | 0;
    const b = cur - a * nB;
    const d = dist[cur] + 1;
    const aBase = a * 18;
    const bBase = b * 18;
    for (let k = 0; k < moves.length; k++) {
      const mv = moves[k];
      const nidx = moveA[aBase + mv] * nB + moveB[bBase + mv];
      if (dist[nidx] === 0xff) {
        dist[nidx] = d;
        queue[qt++] = nidx;
      }
    }
  }
  return dist;
}

// 单坐标 HTM 距离表 (BFS)
function buildPruneSingleQTM(
  moveT: Uint16Array, n: number, moves: number[], goal: number
): Uint8Array {
  const dist = new Uint8Array(n).fill(0xff);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  dist[goal] = 0;
  queue[qt++] = goal;
  while (qh < qt) {
    const cur = queue[qh++];
    const d = dist[cur] + 1;
    const base = cur * 18;
    for (let k = 0; k < moves.length; k++) {
      const nidx = moveT[base + moves[k]];
      if (dist[nidx] === 0xff) {
        dist[nidx] = d;
        queue[qt++] = nidx;
      }
    }
  }
  return dist;
}

const ALL_MOVES: number[] = [];
for (let i = 0; i < 18; i++) ALL_MOVES.push(i);
// phase2 允许的 move: U/D 任意, R/F/L/B 仅 180 度
const P2_MOVES: number[] = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

export function initTables(): void {
  if (tablesReady) return;
  SLICE_GOAL = getSlice(identityCubie());
  TWIST_MOVE = buildCoordTable(N_TWIST, getTwist, setTwist);
  FLIP_MOVE = buildCoordTable(N_FLIP, getFlip, setFlip);
  SLICE_MOVE = buildCoordTable(N_SLICE, getSlice, setSlice);
  CPERM_MOVE = buildCoordTable(N_CPERM, getCperm, setCperm);
  EPERM_MOVE = buildCoordTable(N_EPERM, getEperm, setEperm);
  SLICEPERM_MOVE = buildCoordTable(N_SLICEPERM, getSlicePerm, setSlicePerm);
  PRUNE_TS = buildPrunePairQTM(TWIST_MOVE, N_TWIST, SLICE_MOVE, N_SLICE, ALL_MOVES, SLICE_GOAL);
  PRUNE_FS = buildPrunePairQTM(FLIP_MOVE, N_FLIP, SLICE_MOVE, N_SLICE, ALL_MOVES, SLICE_GOAL);
  PRUNE_CS = buildPrunePairQTM(CPERM_MOVE, N_CPERM, SLICEPERM_MOVE, N_SLICEPERM, P2_MOVES, 0);
  PRUNE_ES = buildPrunePairQTM(EPERM_MOVE, N_EPERM, SLICEPERM_MOVE, N_SLICEPERM, P2_MOVES, 0);
  PRUNE_CP = buildPruneSingleQTM(CPERM_MOVE, N_CPERM, ALL_MOVES, 0);
  PRUNE_TF = buildPrunePairQTM(TWIST_MOVE, N_TWIST, FLIP_MOVE, N_FLIP, ALL_MOVES, 0);
  tablesReady = true;
}

// ============================== 搜索 ==============================
// 全部预算都是固定计数, 保证两次运行逐字节一致
const P1_NODE_CAP_PER_DEPTH = 6000000;
const P1_CAND_CAP_PER_DEPTH = 3000;
const P2B_NODE_CAP = 200000;
const CAND_TOTAL_BUDGET = 12000;
const CAND_PER_VARIANT = 2000;
const NODE_TOTAL_BUDGET = 30000000;
const D1_MAX = 13;
const D1_EXTRA = 7;
const EARLY_STOP_QTM = 15;

interface Budget {
  candidates: number;
  nodes: number;
  bestQtm: number; // 全局已知最优 QTM (跨变体共享, 用于收紧 phase2 上限)
}

// polish 阶段的 B&B 节点计数 (仅用于 polish 内部预算记账)
let bnbNodes = 0;

interface P1Cand {
  moves: number[];
  cost: number;
}

function enumeratePhase1(
  tw: number, fl: number, sl: number, bound: number, budget: Budget
): P1Cand[] {
  const out: P1Cand[] = [];
  const moves: number[] = [];
  let aborted = false;
  let nodes = 0;

  function dfs(tw: number, fl: number, sl: number, g: number, lastFace: number): void {
    if (aborted) return;
    nodes++;
    if (nodes > P1_NODE_CAP_PER_DEPTH || budget.nodes + nodes > NODE_TOTAL_BUDGET) {
      aborted = true;
      return;
    }
    if (tw === 0 && fl === 0 && sl === SLICE_GOAL) {
      out.push({ moves: moves.slice(), cost: g });
      if (out.length >= P1_CAND_CAP_PER_DEPTH) aborted = true;
      return;
    }
    for (let mv = 0; mv < 18; mv++) {
      const f = moveFace(mv);
      if (f === lastFace) continue;
      if (lastFace >= 0 && opposite(f, lastFace) && f < lastFace) continue;
      const ng = g + moveCost(mv);
      if (ng > bound) continue;
      const ntw = TWIST_MOVE[tw * 18 + mv];
      const nfl = FLIP_MOVE[fl * 18 + mv];
      const nsl = SLICE_MOVE[sl * 18 + mv];
      const h1 = PRUNE_TS[ntw * N_SLICE + nsl];
      const h2 = PRUNE_FS[nfl * N_SLICE + nsl];
      const h3 = PRUNE_TF[ntw * N_FLIP + nfl];
      const hh = h1 > h2 ? (h1 > h3 ? h1 : h3) : (h2 > h3 ? h2 : h3);
      if (ng + hh > bound) continue;
      moves.push(mv);
      dfs(ntw, nfl, nsl, ng, f);
      moves.pop();
      if (aborted) return;
    }
  }

  dfs(tw, fl, sl, 0, -1);
  budget.nodes += nodes;
  return out;
}

interface VariantResult {
  moves: number[];
  qtm: number;
}

// phase2 快速求解: DFS 分支定界, 在 bound 内找任意一解 (子节点按 f 升序, 首解通常近最优);
// 返回解 / "over" (已证明无 ≤bound 的解) / "cap" (节点上限中止)
const P2B_SCRATCH: Array<{ mv: Int32Array; key: Int32Array; cp: Int32Array; ep: Int32Array; sp: Int32Array }> = [];
for (let i = 0; i < 40; i++) {
  P2B_SCRATCH.push({
    mv: new Int32Array(10), key: new Int32Array(10), cp: new Int32Array(10),
    ep: new Int32Array(10), sp: new Int32Array(10),
  });
}
function phase2BnB(
  cp0: number, ep0: number, sp0: number, bound: number, nodeCap: number, budget: Budget
): { moves: number[]; qtm: number; optimal: boolean } | "over" | "cap" {
  if (cp0 === 0 && ep0 === 0 && sp0 === 0) return { moves: [], qtm: 0, optimal: true };
  const lb = Math.max(PRUNE_CS[cp0 * N_SLICEPERM + sp0], PRUNE_ES[ep0 * N_SLICEPERM + sp0]);
  if (lb >= 0xfe) return "cap";
  if (lb > bound) return "over";
  const path: number[] = [];
  let nodes = 0;
  let aborted = false;

  function dfs(cp: number, ep: number, sp: number, g: number, lastFace: number, depth: number, limit: number): boolean {
    if (cp === 0 && ep === 0 && sp === 0) return true;
    nodes++;
    if (nodes > nodeCap || budget.nodes + nodes > NODE_TOTAL_BUDGET) {
      aborted = true;
      return false;
    }
    const sc = P2B_SCRATCH[depth];
    let nChild = 0;
    for (let k = 0; k < P2_MOVES.length; k++) {
      const mv = P2_MOVES[k];
      const f = moveFace(mv);
      if (f === lastFace) continue;
      if (lastFace >= 0 && opposite(f, lastFace) && f < lastFace) continue;
      const ng = g + moveCost(mv);
      if (ng > limit) continue;
      const ncp = CPERM_MOVE[cp * 18 + mv];
      const nep = EPERM_MOVE[ep * 18 + mv];
      const nsp = SLICEPERM_MOVE[sp * 18 + mv];
      const nh = Math.max(PRUNE_CS[ncp * N_SLICEPERM + nsp], PRUNE_ES[nep * N_SLICEPERM + nsp]);
      if (ng + nh > limit) continue;
      sc.mv[nChild] = mv;
      sc.key[nChild] = (ng + nh) * 32 + mv;
      sc.cp[nChild] = ncp;
      sc.ep[nChild] = nep;
      sc.sp[nChild] = nsp;
      nChild++;
    }
    for (let i = 1; i < nChild; i++) {
      const km = sc.mv[i];
      const kk = sc.key[i];
      const kc = sc.cp[i];
      const ke = sc.ep[i];
      const ks = sc.sp[i];
      let j = i - 1;
      while (j >= 0 && sc.key[j] > kk) {
        sc.mv[j + 1] = sc.mv[j];
        sc.key[j + 1] = sc.key[j];
        sc.cp[j + 1] = sc.cp[j];
        sc.ep[j + 1] = sc.ep[j];
        sc.sp[j + 1] = sc.sp[j];
        j--;
      }
      sc.mv[j + 1] = km;
      sc.key[j + 1] = kk;
      sc.cp[j + 1] = kc;
      sc.ep[j + 1] = ke;
      sc.sp[j + 1] = ks;
    }
    for (let i = 0; i < nChild; i++) {
      path.push(sc.mv[i]);
      if (dfs(sc.cp[i], sc.ep[i], sc.sp[i], g + moveCost(sc.mv[i]), moveFace(sc.mv[i]), depth + 1, limit)) {
        return true;
      }
      path.pop();
      if (aborted) return false;
    }
    return false;
  }

  // 迭代收紧: 找到一解后以 q-1 为新上限重搜, 直到证否 (最优) 或节点耗尽
  let bestFound: { moves: number[]; qtm: number } | null = null;
  let limit = bound;
  for (;;) {
    aborted = false;
    path.length = 0;
    const ok = dfs(cp0, ep0, sp0, 0, -1, 0, limit);
    if (ok) {
      const q = qtmOf(path);
      bestFound = { moves: path.slice(), qtm: q };
      if (q <= lb) break;
      limit = q - 1;
      if (limit < lb) break;
      continue;
    }
    budget.nodes += nodes;
    if (aborted) {
      return bestFound !== null
        ? { moves: bestFound.moves, qtm: bestFound.qtm, optimal: false }
        : "cap";
    }
    return bestFound !== null
      ? { moves: bestFound.moves, qtm: bestFound.qtm, optimal: true }
      : "over";
  }
  budget.nodes += nodes;
  return { moves: bestFound.moves, qtm: bestFound.qtm, optimal: true };
}

// 单个变体 (已变换到标准朝向的 cubie) 上的两阶段求解
// phase2 用 B&B 在 "能改进全局最优" 的上限内找任意一解 (不求最优, 求快), 全局最优跨变体共享收紧
function solveVariant(base: Cubie, budget: Budget): VariantResult | null {
  const variantCandStart = budget.candidates;
  const tw = getTwist(base);
  const fl = getFlip(base);
  const sl = getSlice(base);
  const lb1 = Math.max(PRUNE_TS[tw * N_SLICE + sl], PRUNE_FS[fl * N_SLICE + sl], PRUNE_TF[tw * N_FLIP + fl]);
  if (lb1 >= budget.bestQtm) return null;
  type MemoE = { qtm: number; moves: number[]; optimal: boolean } | { failBound: number } | { capAt: number };
  const memo = new Map<string, MemoE>();
  let best: VariantResult | null = null;
  const effBest = (): number =>
    Math.min(best !== null ? best.qtm : Infinity, budget.bestQtm);

  for (let d1 = lb1; d1 <= D1_MAX && d1 - lb1 <= D1_EXTRA; d1++) {
    if (d1 >= effBest()) break;
    if (budget.candidates >= CAND_TOTAL_BUDGET && best !== null) break;
    const cands = enumeratePhase1(tw, fl, sl, d1, budget);
    if (cands.length === 0) continue;
    // 给每个候选算 phase2 下界, 按 (phase1成本 + 下界) 升序处理, 同分按发现顺序
    const enriched = cands.map((c, i) => {
      const after = applyMoves(base, c.moves);
      const cp = getCperm(after);
      const ep = getEperm(after);
      const sp = getSlicePerm(after);
      const lb2 = Math.max(PRUNE_CS[cp * N_SLICEPERM + sp], PRUNE_ES[ep * N_SLICEPERM + sp]);
      return { c, i, cp, ep, sp, key: cp + "," + ep + "," + sp, lb2, score: c.cost + lb2 };
    });
    enriched.sort((a, b) => a.score - b.score || a.i - b.i);
    for (const e of enriched) {
      const eb = effBest();
      if (e.score >= eb) continue;
      const maxP2 = Math.min(eb - e.c.cost - 1, 26);
      if (maxP2 < e.lb2) continue;
      let p2: { moves: number[]; qtm: number } | null = null;
      const prev = memo.get(e.key);
      let needSearch = false;
      if (prev !== undefined && "qtm" in prev) {
        if (prev.qtm <= maxP2) p2 = prev;
        else if (prev.optimal) needSearch = false; // 已证最优且仍超上限: 无更短解
        else needSearch = true; // 有解但未证最优, 用更紧上限重搜
      } else if (prev !== undefined && "failBound" in prev) {
        if (prev.failBound < maxP2) needSearch = true;
      } else if (prev !== undefined && "capAt" in prev) {
        if (prev.capAt < maxP2) needSearch = true; // 之前在更小上限被截断, 允许重试
      } else {
        needSearch = true;
      }
      if (needSearch) {
        if (budget.candidates >= CAND_TOTAL_BUDGET && best !== null) break;
        if (budget.candidates - variantCandStart >= CAND_PER_VARIANT && best !== null) break;
        budget.candidates++;
        const r = phase2BnB(e.cp, e.ep, e.sp, maxP2, P2B_NODE_CAP, budget);
        if (r === "over") {
          memo.set(e.key, { failBound: maxP2 });
          continue;
        }
        if (r === "cap") {
          if (prev === undefined || !("qtm" in prev)) memo.set(e.key, { capAt: maxP2 });
          continue;
        }
        memo.set(e.key, r);
        p2 = r;
      }
      if (p2 === null) continue;
      const full = reduceMoves(e.c.moves.concat(p2.moves));
      const q = qtmOf(full);
      if ((best === null || q < best.qtm) && q < budget.bestQtm && verifySolution(base, full)) {
        best = { moves: full, qtm: q };
        budget.bestQtm = q;
        if (q <= EARLY_STOP_QTM) return best;
      }
    }
  }
  return best;
}

// ============================== 全立方 B&B 近最优搜索 ==============================
// 启发式: max( QTM(twist,slice), QTM(flip,slice), QTM(cperm) ), 全部可采纳
function hFull(tw: number, fl: number, sl: number, cp: number): number {
  let h = PRUNE_TS[tw * N_SLICE + sl];
  const h2 = PRUNE_FS[fl * N_SLICE + sl];
  if (h2 > h) h = h2;
  const h4 = PRUNE_CP[cp];
  if (h4 > h) h = h4;
  const h5 = PRUNE_TF[tw * N_FLIP + fl];
  if (h5 > h) h = h5;
  return h;
}

const POLISH_NODE_BUDGET = 500000;
const POLISH_WINDOW_CAP = 50000;

// DFS 分支定界: 固定节点预算内找比 ubMoves 更短的解 (子节点按 f=g+h 升序), anytime
function bnbImprove(cubie: Cubie, ubMoves: number[], nodeBudget: number): VariantResult | null {
  let UB = qtmOf(ubMoves);
  if (UB === 0) return null;
  const tw0 = getTwist(cubie);
  const fl0 = getFlip(cubie);
  const sl0 = getSlice(cubie);
  const cp0 = getCperm(cubie);
  if (hFull(tw0, fl0, sl0, cp0) >= UB) return null;
  let bestPath: number[] | null = null;
  const path: number[] = [];
  let nodes = 0;
  let aborted = false;
  const epPool: number[][] = [];
  for (let i = 0; i < 40; i++) epPool.push(new Array<number>(12).fill(0));
  // 子节点暂存必须按深度分开 (共享一份会被子帧覆写)
  interface Scratch {
    mv: Int32Array; key: Int32Array; tw: Int32Array; fl: Int32Array; sl: Int32Array; cp: Int32Array;
  }
  const scratches: Scratch[] = [];
  for (let i = 0; i < 40; i++) {
    scratches.push({
      mv: new Int32Array(18), key: new Int32Array(18), tw: new Int32Array(18),
      fl: new Int32Array(18), sl: new Int32Array(18), cp: new Int32Array(18),
    });
  }

  function dfs(tw: number, fl: number, sl: number, cp: number, ep: number[], g: number, lastFace: number, depth: number): void {
    if (aborted) return;
    nodes++;
    if (nodes > nodeBudget) {
      aborted = true;
      return;
    }
    if (tw === 0 && fl === 0 && cp === 0) {
      let ident = true;
      for (let i = 0; i < 12; i++) {
        if (ep[i] !== i) { ident = false; break; }
      }
      if (ident) {
        if (g < UB) {
          UB = g;
          bestPath = path.slice();
        }
        return;
      }
    }
    const sc = scratches[depth];
    const childMv = sc.mv;
    const childKey = sc.key;
    const childTw = sc.tw;
    const childFl = sc.fl;
    const childSl = sc.sl;
    const childCp = sc.cp;
    let nChild = 0;
    for (let mv = 0; mv < 18; mv++) {
      const f = moveFace(mv);
      if (f === lastFace) continue;
      if (lastFace >= 0 && opposite(f, lastFace) && f < lastFace) continue;
      const ng = g + moveCost(mv);
      if (ng >= UB) continue;
      const ntw = TWIST_MOVE[tw * 18 + mv];
      const nfl = FLIP_MOVE[fl * 18 + mv];
      const nsl = SLICE_MOVE[sl * 18 + mv];
      const ncp = CPERM_MOVE[cp * 18 + mv];
      const nh = hFull(ntw, nfl, nsl, ncp);
      if (ng + nh >= UB) continue;
      childMv[nChild] = mv;
      childKey[nChild] = (ng + nh) * 32 + mv;
      childTw[nChild] = ntw;
      childFl[nChild] = nfl;
      childSl[nChild] = nsl;
      childCp[nChild] = ncp;
      nChild++;
    }
    for (let i = 1; i < nChild; i++) {
      const km = childMv[i];
      const kk = childKey[i];
      const kt = childTw[i];
      const kf = childFl[i];
      const ks = childSl[i];
      const kc = childCp[i];
      let j = i - 1;
      while (j >= 0 && childKey[j] > kk) {
        childMv[j + 1] = childMv[j];
        childKey[j + 1] = childKey[j];
        childTw[j + 1] = childTw[j];
        childFl[j + 1] = childFl[j];
        childSl[j + 1] = childSl[j];
        childCp[j + 1] = childCp[j];
        j--;
      }
      childMv[j + 1] = km;
      childKey[j + 1] = kk;
      childTw[j + 1] = kt;
      childFl[j + 1] = kf;
      childSl[j + 1] = ks;
      childCp[j + 1] = kc;
    }
    const childEp = epPool[depth];
    for (let i = 0; i < nChild; i++) {
      const mv = childMv[i];
      const moveEp = MOVE_CUBES[mv].ep;
      for (let k = 0; k < 12; k++) childEp[k] = ep[moveEp[k]];
      path.push(mv);
      dfs(childTw[i], childFl[i], childSl[i], childCp[i], childEp, g + moveCost(mv), moveFace(mv), depth + 1);
      path.pop();
      if (aborted) return;
    }
  }

  dfs(tw0, fl0, sl0, cp0, cubie.ep, 0, -1, 0);
  bnbNodes += nodes;
  if (bestPath !== null) {
    const rm = reduceMoves(bestPath);
    return { moves: rm, qtm: qtmOf(rm) };
  }
  return null;
}

// 局部窗口重解: 对解中每个窗口 (保持窗口净变换不变) 用 B&B 找更短的等效序列并替换,
// 多轮多窗口尺寸迭代; 预算为固定节点数, 确定性
function polishSolution(cubie: Cubie, sol: number[], nodeBudget: number): number[] {
  let best = sol.slice();
  let bestQ = qtmOf(best);
  let spent = 0;
  const sizes = [13, 11, 9];
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (const size of sizes) {
      let i = 0;
      while (i < best.length) {
        let j = i;
        let wq = 0;
        while (j < best.length && wq + moveCost(best[j]) <= size) {
          wq += moveCost(best[j]);
          j++;
        }
        if (j - i >= 2 && wq >= 4) {
          const windowMoves = best.slice(i, j);
          const netW = applyMoves(identityCubie(), windowMoves);
          if (!isSolvedCubie(netW)) {
            const before = bnbNodes;
            const imp = bnbImprove(netW, invertSequence(windowMoves), POLISH_WINDOW_CAP);
            spent += bnbNodes - before;
            if (imp !== null && imp.qtm < wq) {
              const replacement = invertSequence(imp.moves);
              const cand = reduceMoves(best.slice(0, i).concat(replacement, best.slice(j)));
              const cq = qtmOf(cand);
              if (cq < bestQ && verifySolution(cubie, cand)) {
                best = cand;
                bestQ = cq;
                improved = true;
                if (spent > nodeBudget) return best;
                continue;
              }
            }
          }
        }
        i++;
        if (spent > nodeBudget) return best;
      }
    }
    if (!improved) break;
  }
  return best;
}

// ============================== 轴向变体 (整立方旋转) ==============================
// 用 (位置坐标, 朝向) 构造 facelet 置换; 旋转是正交变换, 解法映射回原坐标系时面名按逆映射换回
const DIR_VEC: Record<string, number[]> = {
  U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1],
};
const CORNER_POS: number[][] = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
const EDGE_POS: number[][] = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1],
  [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];

function buildFaceletInfo(): Array<{ pos: number[]; dir: string }> {
  const info = new Array<{ pos: number[]; dir: string }>(54);
  for (let i = 0; i < 8; i++) {
    for (let k = 0; k < 3; k++) {
      info[CORNER_FACELET[i][k]] = { pos: CORNER_POS[i], dir: CORNER_COLOR[i][k] };
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 2; k++) {
      info[EDGE_FACELET[i][k]] = { pos: EDGE_POS[i], dir: EDGE_COLOR[i][k] };
    }
  }
  for (const name of Object.keys(DIR_VEC)) {
    const centerIdx = { U: 4, R: 13, F: 22, D: 31, L: 40, B: 49 }[name] as number;
    info[centerIdx] = { pos: DIR_VEC[name], dir: name };
  }
  return info;
}
const FACELET_INFO = buildFaceletInfo();
const FACELET_LOOKUP = new Map<string, number>();
for (let i = 0; i < 54; i++) {
  FACELET_LOOKUP.set(FACELET_INFO[i].pos.join(",") + "|" + FACELET_INFO[i].dir, i);
}
function dirNameOf(v: number[]): string {
  for (const name of Object.keys(DIR_VEC)) {
    const d = DIR_VEC[name];
    if (d[0] === v[0] && d[1] === v[1] && d[2] === v[2]) return name;
  }
  return "?";
}

// 返回 perm 与面名逆映射: rotated[perm[i]] = original[i]; solver 在旋转系里给出的面 d', 原系面 = faceBack[d']
function rotationTransform(
  rot: (v: number[]) => number[]
): { perm: number[]; faceBack: Record<string, string> } {
  const perm = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    const np = rot(FACELET_INFO[i].pos);
    const nd = dirNameOf(rot(DIR_VEC[FACELET_INFO[i].dir]));
    perm[i] = FACELET_LOOKUP.get(np.join(",") + "|" + nd) as number;
  }
  const faceBack: Record<string, string> = {};
  for (const name of Object.keys(DIR_VEC)) {
    faceBack[dirNameOf(rot(DIR_VEC[name]))] = name;
  }
  return { perm, faceBack };
}

const ROTATIONS: Array<{ name: string; rot: (v: number[]) => number[] }> = [
  { name: "A(UD)", rot: (v) => [v[0], v[1], v[2]] },
  { name: "B(RL)", rot: (v) => [-v[1], v[0], v[2]] }, // R->U, U->L, L->D, D->R
  { name: "C(FB)", rot: (v) => [v[0], -v[2], v[1]] }, // U->F, F->D, D->B, B->U
];

function applyPermToString(s: string, perm: number[]): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = s[i];
  return out.join("");
}

// 临时调试导出 (最终版删除)

// ============================== 总驱动 ==============================
export function solveFaceletString(facelets: string): number[] {
  initTables();
  const original = faceletsToCubie(facelets);
  if (isSolvedCubie(original)) return [];
  const budget: Budget = { candidates: 0, nodes: 0, bestQtm: Infinity };
  let best: VariantResult | null = null;

  for (const { rot } of ROTATIONS) {
    const { perm, faceBack } = rotationTransform(rot);
    const rotatedStr = applyPermToString(facelets, perm);
    const rotated = faceletsToCubie(rotatedStr);
    for (const inv of [false, true]) {
      if (best !== null && best.qtm <= EARLY_STOP_QTM) break;
      if (budget.candidates >= CAND_TOTAL_BUDGET && best !== null) break;
      const variantCubie = inv ? inverseCubie(rotated) : rotated;
      const r = solveVariant(variantCubie, budget);
      if (r === null) continue;
      let seq = r.moves;
      if (inv) seq = invertSequence(seq);
      // 旋转系面名 -> 原系面名
      seq = seq.map((m) => {
        const backName = faceBack[FACE_NAMES[moveFace(m)]];
        return FACE_NAMES.indexOf(backName) * 3 + (m % 3);
      });
      seq = reduceMoves(seq);
      const q = qtmOf(seq);
      if ((best === null || q < best.qtm) && verifySolution(original, seq)) {
        best = { moves: seq, qtm: q };
      }
    }
  }
  if (best !== null) {
    // 两阶段多变体先拿上界, 再用局部窗口重解迭代压短
    if (best.qtm > EARLY_STOP_QTM) {
      const polished = polishSolution(original, best.moves, POLISH_NODE_BUDGET);
      const pq = qtmOf(polished);
      if (pq < best.qtm && verifySolution(original, polished)) {
        best = { moves: polished, qtm: pq };
      }
    }
    return best.moves;
  }
  // 兜底: 理论上不会走到 (两阶段必有解); 用最大深度在 A 轴硬解一次
  const fallback = solveVariant(faceletsToCubie(facelets), { candidates: 0, nodes: 0, bestQtm: Infinity });
  return fallback !== null ? fallback.moves : [];
}

export function solveToString(facelets: string): string {
  return solveFaceletString(facelets).map(moveName).join(" ");
}

// ============================== 文件 IO ==============================
function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || process.env.RUBIK_INPUT_DIR || "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || process.env.RUBIK_OUTPUT_DIR || "/output";
  initTables();
  if (!fs.existsSync(inputDir)) return;
  const ids = fs
    .readdirSync(inputDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const id of ids) {
    const cubePath = path.join(inputDir, id, "cube.txt");
    if (!fs.existsSync(cubePath)) continue;
    const raw = fs.readFileSync(cubePath, "utf8").replace(/\s+/g, "");
    if (raw.length !== 54) continue;
    const solution = solveToString(raw);
    const outDir = path.join(outputDir, id);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "solution.txt"), solution, "utf8");
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
