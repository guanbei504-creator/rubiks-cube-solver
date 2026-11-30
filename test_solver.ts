// test_solver.ts — 最终自测 (与 main.ts 的 cubie 模型完全独立的几何 facelet 模型验证)
//
// 口径 (2026-11-30 靶子修正后):
// - 样本: 浅打乱 16–18 QTM (种子固定可复现), 与计分实例同分布假设
// - 计分: 每实例 = 200 + 800*min(1, par/moves)^2, QTM 计步 (U2 算 2)
// - par: 双口径 — 官方口径 par = 打乱QTM − 2; 估算口径 par = 15 平值
// - 目标线: 练习榜 1–50 名 843,270 分 (约合平均 16.7 QTM); 用户要求冲前 30, 须留余量
// - 验证: 本文件自带 3D 坐标几何模型 (与 main.ts 的 Kociemba cubie 模型无共享代码),
//   把解法回代到打乱 facelet 串上, 结果必须等于已还原串
// - 端到端: 造 10 个实例目录, 以子进程跑 main.ts 两次, 输出必须逐字节一致, 且总耗时远低于 60s
//
// 运行: node test_solver.ts [样本数=200] [种子=20261130]

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { solveFaceletString } from "./main.ts";

// ============================== 独立几何 facelet 模型 ==============================
// 坐标: x→R, y→U, z→F。每个 facelet 由 (位置, 朝向) 唯一确定。
// 面内编号与 Kociemba 顺序一致 (U,R,F,D,L,B 各 9 格, 行优先, 按标准展开图视角)。

type V3 = [number, number, number];

interface GeoFacelet {
  pos: V3;
  dir: V3;
}

function buildGeoFacelets(): GeoFacelet[] {
  const out: GeoFacelet[] = [];
  const faces: Array<{ dir: V3; pos: (r: number, c: number) => V3 }> = [
    { dir: [0, 1, 0], pos: (r, c) => [c - 1, 1, r - 1] }, // U: 自上俯视, 顶行靠 B
    { dir: [1, 0, 0], pos: (r, c) => [1, 1 - r, 1 - c] }, // R: 自右视, 顶行靠 U, 左列靠 F
    { dir: [0, 0, 1], pos: (r, c) => [c - 1, 1 - r, 1] }, // F: 自前视
    { dir: [0, -1, 0], pos: (r, c) => [c - 1, -1, 1 - r] }, // D: 自下仰视, 顶行靠 F
    { dir: [-1, 0, 0], pos: (r, c) => [-1, 1 - r, c - 1] }, // L: 自左视, 顶行靠 U, 左列靠 B
    { dir: [0, 0, -1], pos: (r, c) => [1 - c, 1 - r, -1] }, // B: 自后视, 顶行靠 U, 左列靠 R
  ];
  for (const f of faces) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out.push({ pos: f.pos(r, c), dir: f.dir });
      }
    }
  }
  return out;
}

const GEO = buildGeoFacelets();
const GEO_INDEX = new Map<string, number>();
GEO.forEach((g, i) => GEO_INDEX.set(g.pos.join(",") + "|" + g.dir.join(","), i));

const FACE_AXIS: Record<string, { axis: number; sign: number }> = {
  U: { axis: 1, sign: 1 },
  D: { axis: 1, sign: -1 },
  R: { axis: 0, sign: 1 },
  L: { axis: 0, sign: -1 },
  F: { axis: 2, sign: 1 },
  B: { axis: 2, sign: -1 },
};

// 绕坐标轴旋转 90° 的整数变换 (k 次右手正向)
function rotAxis(v: V3, axis: number, k: number): V3 {
  let [x, y, z] = v;
  const kk = ((k % 4) + 4) % 4;
  for (let i = 0; i < kk; i++) {
    if (axis === 0) {
      const ny = -z;
      const nz = y;
      y = ny;
      z = nz;
    } else if (axis === 1) {
      const nx = z;
      const nz = -x;
      x = nx;
      z = nz;
    } else {
      const nx = -y;
      const ny = x;
      x = nx;
      y = ny;
    }
  }
  return [x, y, z];
}

// 几何地施加一个基本步: face 顺时针 (从该面外侧看) = 绕外向轴右手 −90°
// power: 0=顺时针90°, 1=180°, 2=逆时针90°
function geoApplyMove(state: string[], face: string, power: number): string[] {
  const { axis, sign } = FACE_AXIS[face];
  // 绕外向轴 −90°: 等价于绕坐标正轴 sign*(−1) 个 90°
  const k = sign * (power === 0 ? -1 : power === 1 ? 2 : 1);
  const out = state.slice();
  for (let i = 0; i < 54; i++) {
    const g = GEO[i];
    if (g.pos[axis] !== sign) continue;
    const np = rotAxis(g.pos, axis, k);
    const nd = rotAxis(g.dir, axis, k);
    const j = GEO_INDEX.get(np.join(",") + "|" + nd.join(","));
    if (j === undefined) throw new Error("几何模型内部错误: 找不到目标 facelet");
    out[j] = state[i];
  }
  return out;
}

const SOLVED_STR = "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
const FACE_NAMES = ["U", "R", "F", "D", "L", "B"];

function geoApplyMoves(state: string, moves: number[]): string {
  let s = state.split("");
  for (const m of moves) {
    s = geoApplyMove(s, FACE_NAMES[(m / 3) | 0], m % 3);
  }
  return s.join("");
}

function moveName(m: number): string {
  const p = m % 3;
  return FACE_NAMES[(m / 3) | 0] + (p === 1 ? "2" : p === 2 ? "'" : "");
}

function moveCost(m: number): number {
  return m % 3 === 1 ? 2 : 1;
}

function qtmOf(moves: number[]): number {
  let q = 0;
  for (const m of moves) q += moveCost(m);
  return q;
}

function parseSolution(text: string): number[] {
  const t = text.trim();
  if (t === "") return [];
  return t.split(/\s+/).map((tok) => {
    const f = FACE_NAMES.indexOf(tok[0]);
    if (f < 0) throw new Error("非法步: " + tok);
    const p = tok.endsWith("2") ? 1 : tok.endsWith("'") ? 2 : 0;
    return f * 3 + p;
  });
}

// ============================== 随机打乱 (种子固定) ==============================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 生成恰好 q 个 QTM 的随机打乱步序 (相邻不同面)
function scrambleQTM(rng: () => number, q: number): number[] {
  const out: number[] = [];
  let lastFace = -1;
  let total = 0;
  while (total < q) {
    let f = (rng() * 6) | 0;
    while (f === lastFace) f = (rng() * 6) | 0;
    const canHalf = total + 2 <= q;
    const p = canHalf ? (rng() * 3) | 0 : ((rng() * 2) | 0) * 2;
    const mv = f * 3 + p;
    out.push(mv);
    total += moveCost(mv);
    lastFace = f;
  }
  return out;
}

// ============================== 几何模型自检 ==============================

function geoSelfCheck(): void {
  // (R U R' U') x6 = 恒等
  const sexy = [3, 0, 5, 2]; // R U R' U'
  let s = SOLVED_STR;
  for (let i = 0; i < 6; i++) s = geoApplyMoves(s, sexy);
  if (s !== SOLVED_STR) throw new Error("几何模型自检失败: (R U R' U')^6 != 恒等");
  // 任意步序 + 其逆 = 恒等
  const rng = mulberry32(99);
  const scr = scrambleQTM(rng, 18);
  const scrambled = geoApplyMoves(SOLVED_STR, scr);
  const inv = scr.slice().reverse().map((m) => {
    const p = m % 3;
    return ((m / 3) | 0) * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  });
  if (geoApplyMoves(scrambled, inv) !== SOLVED_STR) {
    throw new Error("几何模型自检失败: 打乱+逆序 != 恒等");
  }
  if (scrambled === SOLVED_STR) throw new Error("几何模型自检失败: 打乱未改变状态");
}

// ============================== 计分 ==============================

function scoreOf(par: number, moves: number): number {
  if (moves <= 0) return 1000;
  const r = Math.min(1, par / moves);
  return 200 + 800 * r * r;
}

// ============================== 主测试 ==============================

function main(): void {
  const N = Number(process.argv[2] ?? 200);
  const SEED = Number(process.argv[3] ?? 20261130);
  geoSelfCheck();
  console.log(`几何模型自检通过。(R U R' U')^6 = 恒等; 打乱+逆序 = 恒等`);
  console.log(`样本: ${N} 个浅打乱 (16–18 QTM), 种子 ${SEED}`);

  const rng = mulberry32(SEED);
  let pass = 0;
  let fail = 0;
  const qtms: number[] = [];
  const diffs: number[] = []; // 解QTM − par (par = 打乱QTM − 2)
  const scoresTruePar: number[] = [];
  const scoresPar15: number[] = [];
  const t0 = Date.now();
  let maxMs = 0;

  for (let i = 0; i < N; i++) {
    const q = 16 + (i % 3);
    const scr = scrambleQTM(rng, q);
    const scrambledStr = geoApplyMoves(SOLVED_STR, scr);
    const ts = Date.now();
    const sol = solveFaceletString(scrambledStr);
    const ms = Date.now() - ts;
    if (ms > maxMs) maxMs = ms;
    const solStr = sol.map(moveName).join(" ");
    // 独立验证: 把解法 (经字符串往返) 用几何模型回代
    const roundTripped = parseSolution(solStr);
    const after = geoApplyMoves(scrambledStr, roundTripped);
    if (after === SOLVED_STR) {
      pass++;
    } else {
      fail++;
      console.log(`  [失败] 样本 ${i}: 打乱QTM=${q} 解=${solStr}`);
      continue;
    }
    const mq = qtmOf(roundTripped);
    qtms.push(mq);
    diffs.push(mq - (q - 2));
    scoresTruePar.push(scoreOf(q - 2, mq));
    scoresPar15.push(scoreOf(15, mq));
  }
  const totalSec = (Date.now() - t0) / 1000;

  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const std = (a: number[]) => {
    const m = avg(a);
    return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length);
  };
  const hist = (a: number[]) => {
    const h = new Map<number, number>();
    for (const v of a) h.set(v, (h.get(v) ?? 0) + 1);
    return [...h.entries()].sort((x, y) => x[0] - y[0]).map(([k, v]) => `${k}:${v}`).join(" ");
  };

  console.log(`\n== 正确性 ==`);
  console.log(`通过 ${pass} / ${N}, 失败 ${fail}`);
  console.log(`\n== QTM 步数 (n=${qtms.length}) ==`);
  console.log(`平均 ${avg(qtms).toFixed(2)}, 最小 ${Math.min(...qtms)}, 最大 ${Math.max(...qtms)}, 标准差 ${std(qtms).toFixed(2)}`);
  console.log(`QTM 分布: ${hist(qtms)}`);
  console.log(`解−par 差值分布 (par=打乱QTM−2): ${hist(diffs)}`);
  console.log(`\n== 分数估计 (折算 1000 实例总分) ==`);
  console.log(`官方口径 (par=打乱−2): 每实例平均 ${avg(scoresTruePar).toFixed(1)} 分 → 总分 ≈ ${Math.round(avg(scoresTruePar) * 1000)}`);
  console.log(`平值口径 (par=15):      每实例平均 ${avg(scoresPar15).toFixed(1)} 分 → 总分 ≈ ${Math.round(avg(scoresPar15) * 1000)}`);
  const se = std(scoresTruePar) / Math.sqrt(scoresTruePar.length);
  console.log(`若决赛同分布, 预期总分区间 (均值±2SE): [${Math.round((avg(scoresTruePar) - 2 * se) * 1000)}, ${Math.round((avg(scoresTruePar) + 2 * se) * 1000)}]`);
  console.log(`参照: 付费线 (榜 1–50 名) 843,270; house 基线 564,967`);
  console.log(`\n== 耗时 ==`);
  console.log(`${N} 例总耗时 ${totalSec.toFixed(1)}s, 平均 ${(totalSec / N).toFixed(2)}s/例, 单例最大 ${maxMs}ms (不含表生成)`);

  // ---- 端到端: 10 实例 × 两次运行, 逐字节比对 + 总耗时 ----
  console.log(`\n== 端到端双跑 (10 实例, 子进程 node main.ts) ==`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rubik-e2e-"));
  const inDir = path.join(tmp, "input");
  const out1 = path.join(tmp, "out1");
  const out2 = path.join(tmp, "out2");
  const rng2 = mulberry32(SEED + 1);
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) {
    const id = `inst${i}`;
    ids.push(id);
    fs.mkdirSync(path.join(inDir, id), { recursive: true });
    const q = 16 + (i % 3);
    const scrambledStr = geoApplyMoves(SOLVED_STR, scrambleQTM(rng2, q));
    fs.writeFileSync(path.join(inDir, id, "cube.txt"), scrambledStr, "utf8");
  }
  const cwd = path.dirname(new URL(import.meta.url).pathname);
  const runOnce = (outDir: string): number => {
    const s = Date.now();
    execFileSync(process.execPath, ["main.ts"], {
      cwd,
      env: { ...process.env, RUBIK_INPUT_DIR: inDir, RUBIK_OUTPUT_DIR: outDir },
      stdio: "pipe",
    });
    return Date.now() - s;
  };
  const ms1 = runOnce(out1);
  const ms2 = runOnce(out2);
  let identical = true;
  let e2ePass = 0;
  for (const id of ids) {
    const a = fs.readFileSync(path.join(out1, id, "solution.txt"));
    const b = fs.readFileSync(path.join(out2, id, "solution.txt"));
    if (!a.equals(b)) identical = false;
    const cubeStr = fs.readFileSync(path.join(inDir, id, "cube.txt"), "utf8");
    const solMoves = parseSolution(a.toString("utf8"));
    if (geoApplyMoves(cubeStr, solMoves) === SOLVED_STR) e2ePass++;
    if (a.length > 1024) console.log(`  [警告] ${id} 解法文件 ${a.length} 字节 > 1024`);
  }
  console.log(`两次运行输出逐字节一致: ${identical}`);
  console.log(`端到端解法几何验证: ${e2ePass} / 10 通过`);
  console.log(`单次全程耗时 (含表生成): 第1次 ${ms1}ms, 第2次 ${ms2}ms (上限 60,000ms)`);
  fs.rmSync(tmp, { recursive: true, force: true });

  if (fail > 0 || !identical || e2ePass !== 10) {
    console.log(`\n结论: 有失败项, 见上`);
    process.exit(1);
  }
  console.log(`\n结论: 全部通过`);
}

main();
