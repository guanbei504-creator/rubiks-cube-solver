// make.fun 赏金任务 Rubik's Cube solver
// 运行方式: node /bot/main.ts  (Node 22, erasable TypeScript, 零依赖)
// 输入: /input/<id>/cube.txt  (54 字符 facelet 串, Kociemba 顺序 U,R,F,D,L,B)
// 输出: /output/<id>/solution.txt (空格分隔的解法步, HTM 计分)
// 算法: min2phase 风格两阶段求解（自研实现，见 m2p.ts）：
//   第一遍：6 个 URF 共轭帧 × 三轴 G1 剪枝 × 5 张强剪枝表，probeMin=50000 固定探测预算；
//   第二遍（仅第一遍 ≥19 步的实例）：逆问题改进——对逆魔方以「当前最优−1」为上限
//   同预算求解，解法整体取逆映射回原系，cubie 回代校验通过且更短才覆盖输出。
//   第三遍（仅改进后仍 ≥18 步的实例）：分块深搜——以 (length1, urf, 首个
//   preMove) 为调度块，成本分层调度（候选带 depth2∈{3,4} 先分支块、后
//   直达块，直达块设单块节点帽），全局节点预算 70M（固定计数）。依据为
//   离线全量分块扫描实测（sprint5/6）：已证 17 步解分裂同为
//   length1=目标−3；直达块单块体积可达分支块 15 倍须设帽。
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
// [sprint6] IMPROVE_PROBE_MAX 45000→40000：二遍收紧扫描实测（练习+两组
// 全新种子全部 8 个触发实例）——已观测逆解命中探针均 ≤38,700（练习 i006
// 的 16 步解在 38,700 处），40k 上限保留全部命中、零退化，只削失败搜索
// 的长尾（练习 i008 失败烧 5.04M→4.42M 节点）；25k 上限实测丢 i006 与
// fresh-a/i010 两笔命中，故不取。
const IMPROVE_PROBE_MAX = 40000;
const IMPROVE_PROBE_MIN = 5000;
const PASS2_PROBE_BUDGET = 120000;
// 第三遍深搜（v6）：触发线与全局节点预算（固定计数）。预算按「步数降序、
// id 升序」分配给各实例；块级调度细节见 main() 第三遍注释。预算 70M 的依据：
// 练习集两笔已证命中（i008 17 步 12.27M + i009 17 步 55.50M，离线分块账）
// 合计 67.8M；同时全程最坏节点账（一遍 36.9M＋二遍 ≤11M＋三遍 70M≈118M）
// 在实测节点速率下仍留 60 秒墙余量。
const DEEP_TRIGGER = 18;
const DEEP_NODE_BUDGET = 70000000;
// 直达块（无 preMove）单块节点帽：直达块可达 5,000 万级节点，不设帽会吞掉
// 全部预算；实测命中点可低于此帽（i008 的 17 步解在直达块内 5,769,857 节点处）。
const DEEP_DIRECT_CAP = 6500000;

// 跑一个 (length1, urf, 首个 preMove) 分块：probeMin=0 首命中即停；
// nodeCap 为本块节点帽（确定性计数）。返回解（若命中）与实际消耗节点数。
function deepChunk(
  facelets: string,
  target: number,
  l1: number,
  urf: number,
  pre: number,
  nodeCap: number,
): { sol: number[] | null; nodes: number } {
  const s = new M2PSearch();
  s.shardLength1 = l1;
  s.shardUrf = urf;
  s.shardPre = pre;
  s.nodeLimit = nodeCap;
  s.nodes = 0;
  const sol = s.solution(facelets, target, Number.MAX_SAFE_INTEGER, 0, 0);
  return { sol, nodes: s.nodes };
}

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
  // 第三遍 v6：分块深搜（成本分层调度）。仍 ≥18 步的实例按步数降序逐个以
  // 「当前最优−1」为上限搜索更短解。调度单元为 (length1, urf, 首个 preMove)
  // 块，顺序由离线全量分块扫描的实测成本结构决定（sprint5/6 账）：
  //   - 候选 length1 带：已证改进解的分裂 depth2 均为 3（两笔 17 步解同为
  //     (length1=目标−3, depth2=3)），近优解语料 depth2 集中 3–5；故先取
  //     depth2∈{3,4} 两个 length1 为候选带，其余按 depth2 偏好序垫后。
  //   - 块成本极不对称：分支块（带 preMove）单块约 1.4M–4.7M 节点，直达块
  //     单块 3.2M–63.6M（length1=14 实测：分支合计 493M/108 块、直达合计
  //     325M/6 块）。故候选带内先扫全部分支块（一档），再扫直达块（二档，
  //     单块帽 DEEP_DIRECT_CAP 防吞预算）；直达块体积随 length1 陡增，
  //     二档内按 length1 升序（先廉后贵）。
  //   - 一档内 length1 顺序：depth2=3 的 length1 在前（已证分裂所在），
  //     其次 depth2=4；length1 内按 pre 升序 × urf 升序（分支块之间无
  //     可先验区分信号，根剪枝实测相同）。
  //   - 三档：其余 length1 按 depth2 偏好序 [5,2,6,1,7,0,...]，每 length1
  //     内同样先分支后直达。
  //   - 全局节点预算 DEEP_NODE_BUDGET 耗尽即停（固定计数，确定性）。
  // 离线命中点（同调度复算）：i008 经二档在 12.27M 节点命中 17 步；
  // i009 经一档在 55.50M 节点命中 17 步。解法须 cubie 回代校验通过且
  // 严格更短才覆盖。
  let deepLeft = DEEP_NODE_BUDGET;
  const deepOrder = entries
    .filter((e) => e.moves.length >= DEEP_TRIGGER)
    .sort((a, b) => b.moves.length - a.moves.length || (a.id < b.id ? -1 : 1));
  const D2REST = [5, 2, 6, 1, 7, 0, 8, 9, 10, 11, 12];
  for (const e of deepOrder) {
    if (deepLeft <= 0) break;
    const target = e.moves.length - 1;
    // 候选带 length1（depth2=3 在前、depth2=4 在后）与三档 length1 列表
    const cand: number[] = [];
    for (const d2 of [3, 4]) {
      const l1 = target - d2;
      if (l1 >= 0 && l1 <= target) cand.push(l1);
    }
    const rest: number[] = [];
    for (const d2 of D2REST) {
      const l1 = target - d2;
      if (l1 >= 0 && l1 <= target && !cand.includes(l1)) rest.push(l1);
    }
    const candAsc = cand.slice().sort((a, b) => a - b); // 二档用：length1 升序
    let found: number[] | null = null;
    // 跑一个 length1 的全部分支块（pre 升序 × urf 升序）
    const runBranches = (l1: number): void => {
      for (let pre = 0; pre < 18 && deepLeft > 0 && found === null; pre++) {
        for (let urf = 0; urf < 6 && deepLeft > 0; urf++) {
          const { sol, nodes } = deepChunk(e.facelets, target, l1, urf, pre, deepLeft);
          deepLeft -= nodes;
          if (sol !== null && sol.length > 0 && sol.length < e.moves.length) { found = sol; return; }
        }
      }
    };
    // 跑一个 length1 的全部直达块（urf 升序，单块设帽）
    const runDirects = (l1: number): void => {
      for (let urf = 0; urf < 6 && deepLeft > 0 && found === null; urf++) {
        const cap = Math.min(DEEP_DIRECT_CAP, deepLeft);
        const { sol, nodes } = deepChunk(e.facelets, target, l1, urf, -1, cap);
        deepLeft -= nodes;
        if (sol !== null && sol.length > 0 && sol.length < e.moves.length) { found = sol; return; }
      }
    };
    // 一档：候选带分支块；二档：候选带直达块（length1 升序）；三档：其余 length1
    for (const l1 of cand) { if (found !== null || deepLeft <= 0) break; runBranches(l1); }
    for (const l1 of candAsc) { if (found !== null || deepLeft <= 0) break; runDirects(l1); }
    for (const l1 of rest) {
      if (found !== null || deepLeft <= 0) break;
      runBranches(l1);
      if (found === null && deepLeft > 0) runDirects(l1);
    }
    if (found === null) continue;
    const chk = faceletsToCubie(e.facelets);
    applyMoves(chk, found);
    const idc = identityCubie();
    let ok = true;
    for (let i = 0; i < 8; i++) if (chk.ca[i] !== idc.ca[i]) ok = false;
    for (let i = 0; i < 12; i++) if (chk.ea[i] !== idc.ea[i]) ok = false;
    if (!ok) continue;
    e.moves = found;
    fs.writeFileSync(
      path.join(outputDir, e.id, "solution.txt"),
      found.map(moveName).join(" "),
      "utf8",
    );
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
