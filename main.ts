// make.fun 赏金任务 Rubik's Cube solver
// 运行方式: node /bot/main.ts  (Node 22, erasable TypeScript, 零依赖)
// 输入: /input/<id>/cube.txt  (54 字符 facelet 串, Kociemba 顺序 U,R,F,D,L,B)
// 输出: /output/<id>/solution.txt (空格分隔的解法步, HTM 计分)
// 算法: min2phase 风格两阶段求解（自研实现，见 m2p.ts）：
//   第一遍：6 个 URF 共轭帧 × 三轴 G1 剪枝 × 5 张强剪枝表，probeMin=50000 固定探测预算；
//   第二遍（仅第一遍 ≥19 步的实例）：逆问题改进——对逆魔方以「当前最优−1」为上限
//   同预算求解，解法整体取逆映射回原系，cubie 回代校验通过且更短才覆盖输出。
//   第三遍（仅改进后仍 ≥19 步的实例）：深搜改进——以「当前最优−1」为上限、
//   probeMin=0（命中即停）、全局节点预算 15M 直接搜更短解。实测依据：i008 的
//   18 步解经 length1 迭代重排后在 14,751,094 节点处命中（确定性计数）。
//   实测依据：练习集 i006 正问题两阶段最优 19，逆问题 16（−3 步，+17,818 分）；
//   其余实例的逆问题/旋转共轭经全量扫描均不优于正问题，故只对 ≥19 步触发，控总时长。
// 确定性: 全部预算均为固定计数 (probe 数/节点数), 不读时钟, 不用随机数，
//   双跑字节一致。严禁把练习集答案硬编码/缓存进求解器（决赛是全新实例）。

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  initM2P, M2PSearch, moveName,
  faceletsToCubie, invCubie, cubieToFacelets, applyMoves, identityCubie,
} from "./m2p.ts";

// 固定预算（确定性，不读时钟）：
//   probeMin=45000：两阶段探测数。50000 时练习集收敛到 170 步（再加压到 100000
//   不再变好）；45000 经实测逐条同长（同为 170），省约 10% 耗时给第二遍腾墙钟余量。
//   nodeLimit=12,000,000/实例：安全上限，正常运行约 2M–7M 节点，不触发；
//   仅作兜底，防止某实例在打分机上失控。
const PROBE_MIN = 45000;
const PROBE_MAX = 1000000;
const MAX_LEN = 21;
const NODE_LIMIT = 12000000;
// 第二遍触发线与预算：第一遍 ≥19 步才跑逆问题改进（上限=当前最优−1，
// probeMax/probeMin 与实验定版一致：i006 的 16 步解在约 38,700 探针处命中）。
// PASS2_PROBE_BUDGET：第二遍全局探针总预算（固定计数，按实例顺序扣减），
// 把第二遍最坏耗时锁死，防止决赛集多个 ≥19 步实例叠加拖过 60 秒墙。
const IMPROVE_TRIGGER = 19;
const IMPROVE_PROBE_MAX = 45000;
const IMPROVE_PROBE_MIN = 5000;
const PASS2_PROBE_BUDGET = 120000;
// 第三遍深搜：触发线与全局节点预算（固定计数）。预算按「步数降序、id 升序」
// 分配，单实例上限即剩余全局预算；节点计数与遍历顺序在任何机器上一致：
// i008 的 18 步解经 length1 重排后命中点为 14,751,094 节点（确定值），
// 15M 帽精确覆盖且把新鲜实例上的无获消耗锁在约 8 秒内，保 60 秒墙边距。
const DEEP_TRIGGER = 19;
const DEEP_NODE_BUDGET = 15000000;

export function solveFaceletString(facelets: string): number[] {
  const s = new M2PSearch();
  s.nodeLimit = NODE_LIMIT;
  const sol = s.solution(facelets, MAX_LEN, PROBE_MAX, PROBE_MIN, 0);
  return sol === null ? [] : sol;
}

// 逆问题改进：解逆魔方（上限 cap=当前最优−1），解法逆序并逐个取逆步映射回原系；
// 回代校验确实解开原魔方且严格更短才返回，否则返回 null。
// probeMax 由调用方按第二遍全局预算传入；返回本次实际消耗的探针数供扣减。
export function improveViaInverse(
  facelets: string,
  curBest: number[],
  probeMax: number,
): { moves: number[] | null; probesUsed: number } {
  const invFacelets = cubieToFacelets(invCubie(faceletsToCubie(facelets)));
  const s = new M2PSearch();
  s.nodeLimit = NODE_LIMIT;
  const sol = s.solution(invFacelets, curBest.length - 1, probeMax, IMPROVE_PROBE_MIN, 0);
  const probesUsed = s.probe;
  if (sol === null || sol.length >= curBest.length) return { moves: null, probesUsed };
  const back = sol.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
  const chk = faceletsToCubie(facelets);
  applyMoves(chk, back);
  const id = identityCubie();
  for (let i = 0; i < 8; i++) if (chk.ca[i] !== id.ca[i]) return { moves: null, probesUsed };
  for (let i = 0; i < 12; i++) if (chk.ea[i] !== id.ea[i]) return { moves: null, probesUsed };
  return { moves: back, probesUsed };
}

export function solveToString(facelets: string): string {
  return solveFaceletString(facelets).map(moveName).join(" ");
}

// ============================== 文件 IO ==============================
function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || process.env.RUBIK_INPUT_DIR || "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || process.env.RUBIK_OUTPUT_DIR || "/output";
  initM2P(true);
  if (!fs.existsSync(inputDir)) return;
  const ids = fs
    .readdirSync(inputDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  // 第一遍：全部实例先解出并落盘（与旧版行为一致）。
  const entries: { id: string; facelets: string; moves: number[] }[] = [];
  for (const id of ids) {
    const cubePath = path.join(inputDir, id, "cube.txt");
    if (!fs.existsSync(cubePath)) continue;
    const raw = fs.readFileSync(cubePath, "utf8").replace(/\s+/g, "");
    if (raw.length !== 54) continue;
    const moves = solveFaceletString(raw);
    entries.push({ id, facelets: raw, moves });
    const outDir = path.join(outputDir, id);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "solution.txt"), moves.map(moveName).join(" "), "utf8");
  }
  // 第二遍：仅 ≥19 步的实例做逆问题改进，更短且校验通过才覆盖；
  // 全局探针预算按顺序扣减，耗尽即停（固定计数，确定性不受影响）。
  let pass2Left = PASS2_PROBE_BUDGET;
  for (const e of entries) {
    if (e.moves.length < IMPROVE_TRIGGER || pass2Left <= 0) continue;
    const { moves: better, probesUsed } = improveViaInverse(
      e.facelets,
      e.moves,
      Math.min(IMPROVE_PROBE_MAX, pass2Left),
    );
    pass2Left -= probesUsed;
    if (better !== null) {
      e.moves = better;
      fs.writeFileSync(
        path.join(outputDir, e.id, "solution.txt"),
        better.map(moveName).join(" "),
        "utf8",
      );
    }
  }
  // 第三遍：深搜改进。仍 ≥19 步的实例按步数降序逐个以「当前最优−1」为上限
  // 直接搜索（probeMin=0：首次命中即停）；全局节点预算耗尽即停。
  // 解法须 cubie 回代校验通过且严格更短才覆盖。
  let deepLeft = DEEP_NODE_BUDGET;
  const deepOrder = entries
    .filter((e) => e.moves.length >= DEEP_TRIGGER)
    .sort((a, b) => b.moves.length - a.moves.length || (a.id < b.id ? -1 : 1));
  for (const e of deepOrder) {
    if (deepLeft <= 0) break;
    const s = new M2PSearch();
    s.nodeLimit = deepLeft;
    // length1 迭代顺序：近优解的 depth2 多在 3–5（实测 i008 的 18 步解
    // depth2=4、17 步解 depth2=3），按 |depth2−4| 升序、同距时短 length1
    // （更便宜的迭代）优先。仅重排，不删减，完备性不变。
    const target = e.moves.length - 1;
    const order = Array.from({ length: target + 1 }, (_, l1) => l1).sort(
      (a, b) =>
        Math.abs(target - a - 4) - Math.abs(target - b - 4) || a - b,
    );
    s.length1Order = Int32Array.from(order);
    const sol = s.solution(e.facelets, target, Number.MAX_SAFE_INTEGER, 0, 0);
    deepLeft -= s.nodes;
    if (sol === null || sol.length === 0 || sol.length >= e.moves.length) continue;
    const chk = faceletsToCubie(e.facelets);
    applyMoves(chk, sol);
    const idc = identityCubie();
    let ok = true;
    for (let i = 0; i < 8; i++) if (chk.ca[i] !== idc.ca[i]) ok = false;
    for (let i = 0; i < 12; i++) if (chk.ea[i] !== idc.ea[i]) ok = false;
    if (!ok) continue;
    e.moves = sol;
    fs.writeFileSync(
      path.join(outputDir, e.id, "solution.txt"),
      sol.map(moveName).join(" "),
      "utf8",
    );
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
