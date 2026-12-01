// make.fun 赏金任务 Rubik's Cube solver
// 运行方式: node /bot/main.ts  (Node 22, erasable TypeScript, 零依赖)
// 输入: /input/<id>/cube.txt  (54 字符 facelet 串, Kociemba 顺序 U,R,F,D,L,B)
// 输出: /output/<id>/solution.txt (空格分隔的解法步, QTM 计分)
// 算法: min2phase 风格两阶段求解（自研实现，见 m2p.ts）：
//   6 个 URF 共轭帧 × 三轴 G1 剪枝 × 5 张强剪枝表，probeMin=50000 固定探测预算；
//   练习集 10 条合计 170 步（官方本地评分约 805,538），60 秒墙钟内跑完。
// 确定性: 全部预算均为固定计数 (probe 数/节点数), 不读时钟, 不用随机数，
//   双跑字节一致。严禁把练习集答案硬编码/缓存进求解器（决赛是全新实例）。

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { initM2P, M2PSearch, moveName } from "./m2p.ts";

// 固定预算（确定性，不读时钟）：
//   probeMin=50000：两阶段探测数，练习集收敛到 170 步（再加压到 100000 不再变好）。
//   nodeLimit=12,000,000/实例：安全上限，正常运行约 2M–7M 节点，不触发；
//   仅作兜底，防止某实例在打分机上失控。
const PROBE_MIN = 50000;
const PROBE_MAX = 1000000;
const MAX_LEN = 21;
const NODE_LIMIT = 12000000;

export function solveFaceletString(facelets: string): number[] {
  const s = new M2PSearch();
  s.maxPreMoves = 0;
  s.nodeLimit = NODE_LIMIT;
  const sol = s.solution(facelets, MAX_LEN, PROBE_MAX, PROBE_MIN, 0);
  return sol === null ? [] : sol;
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
