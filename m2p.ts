// min2phase 风格求解器 —— 自研 TypeScript 实现（算法思路参考公开的 min2phase，
// 代码为重新组织实现，不逐字复制）。用途：make.fun 魔方赛的最优/两阶段求解。
// 约定与主仓库 main.ts 一致：角块 URF UFL ULB UBR DFR DLF DBL DRB；
// 棱块 UR UF UL UB DR DF DL DB FR FL BL BR；面 U=0 R=1 F=2 D=3 L=4 B=5；
// move = face*3 + power（0=顺时针90，1=180，2=逆时针90）；facelet 串 Kociemba 顺序。
// 内部 cubie 采用打包编码：ca[i] = (ori<<3)|piece，ea[i] = (piece<<1)|flip。


// ---------------- 基础常量 ----------------
export const N_MOVES = 18;
export const N_MOVES2 = 10;
export const N_SLICE = 495;
export const N_TWIST = 2187;
export const N_TWIST_SYM = 324;
export const N_FLIP = 2048;
export const N_FLIP_SYM = 336;
export const N_PERM = 40320;
export const N_PERM_SYM = 2768;
export const N_MPERM = 24;
export const N_COMB = 140; // USE_COMBP_PRUN = true
export const P2_PARITY_MOVE = 0xa5;

export const FACE_NAMES = ["U", "R", "F", "D", "L", "B"];
export function moveName(mv: number): string {
  const p = mv % 3;
  return FACE_NAMES[(mv / 3) | 0] + (p === 1 ? "2" : p === 2 ? "'" : "");
}

// ud 编号（phase-2 的 10 个转动）与 std 编号互转
export const UD2STD = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16, 3, 5, 6, 8, 12, 14, 15, 17];
export const STD2UD: number[] = new Array(18);
for (let i = 0; i < 18; i++) STD2UD[UD2STD[i]] = i;
// ckmv2bit：phase-2 里与上一转动同轴/同面系的掩码（按 min2phase 的定义）
export const CKMV2BIT: number[] = new Array(11).fill(0);
for (let i = 0; i < 10; i++) {
  const ix = UD2STD[i] / 3 | 0;
  let m = 0;
  for (let j = 0; j < 10; j++) {
    const jx = UD2STD[j] / 3 | 0;
    if (ix === jx || (ix % 3 === jx % 3 && ix >= jx)) m |= 1 << j;
  }
  CKMV2BIT[i] = m;
}

export const CNK: number[][] = [];
for (let i = 0; i < 13; i++) {
  CNK.push(new Array(13).fill(0));
  CNK[i][0] = CNK[i][i] = 1;
  for (let j = 1; j < i; j++) CNK[i][j] = CNK[i - 1][j - 1] + CNK[i - 1][j];
}

// 角块/棱块的面块位置（facelet 下标），与 Util.java 的 cornerFacelet/edgeFacelet 一致
export const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
export const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];

// ---------------- cubie（打包编码） ----------------
export type Cubie = { ca: number[]; ea: number[] };

export function identityCubie(): Cubie {
  return { ca: [0, 1, 2, 3, 4, 5, 6, 7], ea: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22] };
}
export function copyCubie(c: Cubie): Cubie {
  return { ca: c.ca.slice(), ea: c.ea.slice() };
}
export function copyInto(dst: Cubie, src: Cubie): void {
  for (let i = 0; i < 8; i++) dst.ca[i] = src.ca[i];
  for (let i = 0; i < 12; i++) dst.ea[i] = src.ea[i];
}
// prod = a * b：先作用 a 再作用 b（与主仓库 multiply 一致）
export function cornMult(a: Cubie, b: Cubie, prod: Cubie): void {
  for (let c = 0; c < 8; c++) {
    const oriA = a.ca[b.ca[c] & 7] >> 3;
    const oriB = b.ca[c] >> 3;
    prod.ca[c] = (a.ca[b.ca[c] & 7] & 7) | (((oriA + oriB) % 3) << 3);
  }
}
export function edgeMult(a: Cubie, b: Cubie, prod: Cubie): void {
  for (let e = 0; e < 12; e++) {
    prod.ea[e] = a.ea[b.ea[e] >> 1] ^ (b.ea[e] & 1);
  }
}
// 含镜像的角块乘法（用于对称群构造）
export function cornMultFull(a: Cubie, b: Cubie, prod: Cubie): void {
  for (let c = 0; c < 8; c++) {
    const oriA = a.ca[b.ca[c] & 7] >> 3;
    const oriB = b.ca[c] >> 3;
    let ori = oriA + (oriA < 3 ? oriB : 6 - oriB);
    ori = (ori % 3) + ((oriA < 3) === (oriB < 3) ? 0 : 3);
    prod.ca[c] = (a.ca[b.ca[c] & 7] & 7) | (ori << 3);
  }
}
export function invCubie(c: Cubie): Cubie {
  const t = identityCubie();
  for (let e = 0; e < 12; e++) t.ea[c.ea[e] >> 1] = (e << 1) | (c.ea[e] & 1);
  for (let n = 0; n < 8; n++) {
    t.ca[c.ca[n] & 7] = n | ((0x20 >> (c.ca[n] >> 3)) & 0x18);
  }
  return t;
}
// b = S_idx^-1 * a * S_idx（角块部分）
export function cornConjugate(a: Cubie, idx: number, b: Cubie): void {
  const sinv = CubeSym[SymMultInv[0][idx]];
  const s = CubeSym[idx];
  for (let c = 0; c < 8; c++) {
    const oriA = sinv.ca[a.ca[s.ca[c] & 7] & 7] >> 3;
    const oriB = a.ca[s.ca[c] & 7] >> 3;
    const ori = oriA < 3 ? oriB : (3 - oriB) % 3;
    b.ca[c] = (sinv.ca[a.ca[s.ca[c] & 7] & 7] & 7) | (ori << 3);
  }
}
export function edgeConjugate(a: Cubie, idx: number, b: Cubie): void {
  const sinv = CubeSym[SymMultInv[0][idx]];
  const s = CubeSym[idx];
  for (let e = 0; e < 12; e++) {
    b.ea[e] = sinv.ea[a.ea[s.ea[e] >> 1] >> 1] ^ (a.ea[s.ea[e] >> 1] & 1) ^ (s.ea[e] & 1);
  }
}
// URF 共轭：this = S_urf^-1 * this * S_urf（角块与棱块分字段写回，禁止全量复制）
export function urfConjugate(c: Cubie): void {
  const t = identityCubie();
  const t2 = identityCubie();
  cornMult(URF2, c, t);
  cornMult(t, URF1, t2);
  for (let i = 0; i < 8; i++) c.ca[i] = t2.ca[i];
  edgeMult(URF2, c, t);
  edgeMult(t, URF1, t2);
  for (let i = 0; i < 12; i++) c.ea[i] = t2.ea[i];
}

// ---------------- 排列/组合坐标 ----------------
export function getNParity(idx: number, n: number): number {
  let p = 0;
  for (let i = n - 2; i >= 0; i--) {
    p ^= idx % (n - i);
    idx = (idx / (n - i)) | 0;
  }
  return p & 1;
}
function getVal(v: number, isEdge: boolean): number {
  return isEdge ? v >> 1 : v & 7;
}
function setVal(v0: number, v: number, isEdge: boolean): number {
  return isEdge ? (v << 1) | (v0 & 1) : v | (v0 & ~7);
}
export function getNPerm(arr: number[], n: number, isEdge: boolean): number {
  let idx = 0;
  let seen = 0;
  for (let i = 0; i < n - 1; i++) {
    const v = getVal(arr[i], isEdge);
    let cnt = 0;
    for (let j = 0; j < v; j++) if (((seen >> j) & 1) === 0) cnt++;
    idx = (n - i) * idx + cnt;
    seen |= 1 << v;
  }
  return idx;
}
export function setNPerm(arr: number[], idx: number, n: number, isEdge: boolean): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const digits: number[] = new Array(n).fill(0);
  for (let p = 2; p <= n; p++) {
    digits[n - p] = idx % p;
    idx = (idx / p) | 0;
  }
  for (let i = 0; i < n; i++) {
    const d = digits[i];
    arr[i] = setVal(arr[i], avail.splice(d, 1)[0], isEdge);
  }
}
export function getComb(arr: number[], mask: number, isEdge: boolean): number {
  const end = arr.length - 1;
  let idxC = 0;
  let r = 4;
  for (let i = end; i >= 0; i--) {
    const perm = getVal(arr[i], isEdge);
    if ((perm & 0xc) === mask) idxC += CNK[i][r--];
  }
  return idxC;
}
export function setComb(arr: number[], idxC: number, mask: number, isEdge: boolean): void {
  const end = arr.length - 1;
  let r = 4;
  let fill = end;
  for (let i = end; i >= 0; i--) {
    if (idxC >= CNK[i][r]) {
      idxC -= CNK[i][r--];
      arr[i] = setVal(arr[i], r | mask, isEdge);
    } else {
      if ((fill & 0xc) === mask) fill -= 4;
      arr[i] = setVal(arr[i], fill--, isEdge);
    }
  }
}

// ---------------- 坐标读写 ----------------
export function getFlip(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = (idx << 1) | (c.ea[i] & 1);
  return idx;
}
export function setFlip(c: Cubie, idx: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const val = idx & 1;
    idx >>= 1;
    parity ^= val;
    c.ea[i] = (c.ea[i] & ~1) | val;
  }
  c.ea[11] = (c.ea[11] & ~1) | parity;
}
export function getTwist(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx += (idx << 1) + (c.ca[i] >> 3);
  return idx;
}
export function setTwist(c: Cubie, idx: number): void {
  let twst = 15;
  for (let i = 6; i >= 0; i--) {
    const val = idx % 3;
    idx = (idx / 3) | 0;
    twst -= val;
    c.ca[i] = (c.ca[i] & 0x7) | (val << 3);
  }
  c.ca[7] = (c.ca[7] & 0x7) | ((twst % 3) << 3);
}
export function getUDSlice(c: Cubie): number {
  return 494 - getComb(c.ea, 8, true);
}
export function setUDSlice(c: Cubie, idx: number): void {
  setComb(c.ea, 494 - idx, 8, true);
}
export function getCPerm(c: Cubie): number {
  return getNPerm(c.ca, 8, false);
}
export function setCPerm(c: Cubie, idx: number): void {
  setNPerm(c.ca, idx, 8, false);
}
export function getEPerm(c: Cubie): number {
  return getNPerm(c.ea, 8, true);
}
export function setEPerm(c: Cubie, idx: number): void {
  setNPerm(c.ea, idx, 8, true);
}
export function getMPerm(c: Cubie): number {
  return getNPerm(c.ea, 12, true) % 24;
}
export function setMPerm(c: Cubie, idx: number): void {
  setNPerm(c.ea, idx, 12, true);
}
export function getCComb(c: Cubie): number {
  return getComb(c.ca, 0, false);
}
export function setCComb(c: Cubie, idx: number): void {
  setComb(c.ca, idx, 0, false);
}
export function getFlipSym(c: Cubie): number {
  return FlipR2S[getFlip(c)];
}
export function getTwistSym(c: Cubie): number {
  return TwistR2S[getTwist(c)];
}
export function getCPermSym(c: Cubie): number {
  return ESym2CSym(EPermR2S[getCPerm(c)]);
}
export function getEPermSym(c: Cubie): number {
  return EPermR2S[getEPerm(c)];
}

// facelet 串 -> cubie（Kociemba 顺序 U,R,F,D,L,B）
export function faceletsToCubie(f: string): Cubie {
  const cc = identityCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    for (; ori < 3; ori++) {
      const col = f[CORNER_FACELET[i][ori]];
      if (col === "U" || col === "D") break;
    }
    const col1 = f[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = f[CORNER_FACELET[i][(ori + 2) % 3]];
    for (let j = 0; j < 8; j++) {
      if (col1 === FACE_NAMES[CORNER_FACELET[j][1] / 9 | 0] && col2 === FACE_NAMES[CORNER_FACELET[j][2] / 9 | 0]) {
        cc.ca[i] = ((ori % 3) << 3) | j;
        break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      if (f[EDGE_FACELET[i][0]] === FACE_NAMES[EDGE_FACELET[j][0] / 9 | 0] &&
          f[EDGE_FACELET[i][1]] === FACE_NAMES[EDGE_FACELET[j][1] / 9 | 0]) {
        cc.ea[i] = j << 1;
        break;
      }
      if (f[EDGE_FACELET[i][0]] === FACE_NAMES[EDGE_FACELET[j][1] / 9 | 0] &&
          f[EDGE_FACELET[i][1]] === FACE_NAMES[EDGE_FACELET[j][0] / 9 | 0]) {
        cc.ea[i] = (j << 1) | 1;
        break;
      }
    }
  }
  return cc;
}
// cubie -> facelet 串（faceletsToCubie 的逆映射；用于构造逆问题等派生位置）
export function cubieToFacelets(c: Cubie): string {
  const f = new Array(54).fill("");
  for (let k = 0; k < 6; k++) f[4 + 9 * k] = FACE_NAMES[k];
  for (let i = 0; i < 8; i++) {
    const j = c.ca[i] & 7, o = c.ca[i] >> 3;
    f[CORNER_FACELET[i][o]] = FACE_NAMES[(CORNER_FACELET[j][0] / 9) | 0];
    f[CORNER_FACELET[i][(o + 1) % 3]] = FACE_NAMES[(CORNER_FACELET[j][1] / 9) | 0];
    f[CORNER_FACELET[i][(o + 2) % 3]] = FACE_NAMES[(CORNER_FACELET[j][2] / 9) | 0];
  }
  for (let i = 0; i < 12; i++) {
    const j = c.ea[i] >> 1, b = c.ea[i] & 1;
    f[EDGE_FACELET[i][0]] = FACE_NAMES[(EDGE_FACELET[j][b] / 9) | 0];
    f[EDGE_FACELET[i][1]] = FACE_NAMES[(EDGE_FACELET[j][1 - b] / 9) | 0];
  }
  return f.join("");
}
export function verifyCubie(c: Cubie): number {
  let sum = 0;
  let edgeMask = 0;
  for (let e = 0; e < 12; e++) {
    edgeMask |= 1 << (c.ea[e] >> 1);
    sum ^= c.ea[e] & 1;
  }
  if (edgeMask !== 0xfff) return -2;
  if (sum !== 0) return -3;
  let cornMask = 0;
  sum = 0;
  for (let n = 0; n < 8; n++) {
    cornMask |= 1 << (c.ca[n] & 7);
    sum += c.ca[n] >> 3;
  }
  if (cornMask !== 0xff) return -4;
  if (sum % 3 !== 0) return -5;
  if ((getNParity(getNPerm(c.ea, 12, true), 12) ^ getNParity(getCPerm(c), 8)) !== 0) return -6;
  return 0;
}
// 对 cubie 施加一串 std 转动（原地）
export function applyMoves(c: Cubie, moves: number[]): Cubie {
  const t = identityCubie();
  for (const m of moves) {
    cornMult(c, MoveCube[m], t);
    edgeMult(c, MoveCube[m], t);
    copyInto(c, t);
  }
  return c;
}

// ---------------- 18 个转动 cubie 与 URF 常量 ----------------
function cubieFromQuad(cperm: number, twist: number, eperm: number, flip: number): Cubie {
  const c = identityCubie();
  setCPerm(c, cperm);
  setTwist(c, twist);
  // 注意：构造器里的 eperm 是 12 条边的全排列序号（n=12），与 setEPerm（8 边）不同
  setNPerm(c.ea, eperm, 12, true);
  setFlip(c, flip);
  return c;
}
export const MoveCube: Cubie[] = [];
export const URF1: Cubie = cubieFromQuad(2531, 1373, 67026819, 1367);
export const URF2: Cubie = cubieFromQuad(2089, 1906, 322752913, 2040);
export const URFMOVE: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  [6, 7, 8, 0, 1, 2, 3, 4, 5, 15, 16, 17, 9, 10, 11, 12, 13, 14],
  [3, 4, 5, 6, 7, 8, 0, 1, 2, 12, 13, 14, 15, 16, 17, 9, 10, 11],
  [2, 1, 0, 5, 4, 3, 8, 7, 6, 11, 10, 9, 14, 13, 12, 17, 16, 15],
  [8, 7, 6, 2, 1, 0, 5, 4, 3, 17, 16, 15, 11, 10, 9, 14, 13, 12],
  [5, 4, 3, 8, 7, 6, 2, 1, 0, 14, 13, 12, 17, 16, 15, 11, 10, 9],
];
function initMove(): void {
  MoveCube[0] = cubieFromQuad(15120, 0, 119750400, 0);
  MoveCube[3] = cubieFromQuad(21021, 1494, 323403417, 0);
  MoveCube[6] = cubieFromQuad(8064, 1236, 29441808, 550);
  MoveCube[9] = cubieFromQuad(9, 0, 5880, 0);
  MoveCube[12] = cubieFromQuad(1230, 412, 2949660, 0);
  MoveCube[15] = cubieFromQuad(224, 137, 328552, 137);
  for (let a = 0; a < 18; a += 3) {
    for (let p = 0; p < 2; p++) {
      const c = identityCubie();
      edgeMult(MoveCube[a + p], MoveCube[a], c);
      cornMult(MoveCube[a + p], MoveCube[a], c);
      MoveCube[a + p + 1] = c;
    }
  }
}

// ---------------- 对称群 ----------------
export const CubeSym: Cubie[] = new Array(16);
export const MoveCubeSym: bigint[] = new Array(18).fill(0n);
// 性能等价表示：生产搜索路径中 ssym 恒被掩到低 16 位（见 search() 的入口掩码），
// 故另存一份 number 版掩码与「跳步集合」预计算表，热循环里免去 BigInt 运算；
// 与 BigInt 版逐位等价（验收：改前改后输出逐字节相同）。phase1opt 仍用 BigInt 版。
export const MoveCubeSymLow: number[] = new Array(18).fill(0);
export const SkipMovesTable: number[] = new Array(65536).fill(0);
export const FirstMoveSym: number[] = new Array(48).fill(0);
export const SymMult: number[][] = [];
export const SymMultInv: number[][] = [];
export const SymMove: number[][] = [];
export const Sym8Move: number[] = new Array(8 * 18).fill(0);
export const SymMoveUD: number[][] = [];
export const SYM_E2C_MAGIC = 0x00dddd00;
export function ESym2CSym(idx: number): number {
  return idx ^ ((SYM_E2C_MAGIC >> ((idx & 0xf) << 1)) & 3);
}
export const FlipS2R: number[] = new Array(N_FLIP_SYM).fill(0);
export const TwistS2R: number[] = new Array(N_TWIST_SYM).fill(0);
export const EPermS2R: number[] = new Array(N_PERM_SYM).fill(0);
export const Perm2CombP: number[] = new Array(N_PERM_SYM).fill(0);
export const PermInvEdgeSym: number[] = new Array(N_PERM_SYM).fill(0);
export const MPermInv: number[] = new Array(N_MPERM).fill(0);
export const FlipR2S: number[] = new Array(N_FLIP).fill(0);
export const TwistR2S: number[] = new Array(N_TWIST).fill(0);
export const EPermR2S: number[] = new Array(N_PERM).fill(0);
export const FlipS2RF: number[] = new Array(N_FLIP_SYM * 8).fill(0);
export const SymStateTwist: number[] = new Array(N_TWIST_SYM).fill(0);
export const SymStateFlip: number[] = new Array(N_FLIP_SYM).fill(0);
export const SymStatePerm: number[] = new Array(N_PERM_SYM).fill(0);

export function getPermSymInv(idx: number, sym: number, isCorner: boolean): number {
  let idxi = PermInvEdgeSym[idx];
  if (isCorner) idxi = ESym2CSym(idxi);
  return (idxi & 0xfff0) | SymMult[idxi & 0xf][sym];
}
export function getSkipMoves(ssym: bigint): number {
  let ret = 0;
  let s = ssym;
  for (let i = 1; (s >>= 1n) !== 0n; i++) {
    if ((s & 1n) === 1n) ret |= FirstMoveSym[i];
  }
  return ret;
}
function selfSymmetry(c: Cubie): bigint {
  const cc = copyCubie(c);
  const d = identityCubie();
  const cperm = getCPermSym(cc) >> 4;
  let sym = 0n;
  for (let urfInv = 0; urfInv < 6; urfInv++) {
    const cpermx = getCPermSym(cc) >> 4;
    if (cperm === cpermx) {
      for (let i = 0; i < 16; i++) {
        cornConjugate(cc, SymMultInv[0][i], d);
        if (d.ca.join(",") === cc.ca.join(",")) {
          edgeConjugate(cc, SymMultInv[0][i], d);
          if (d.ea.join(",") === cc.ea.join(",")) {
            sym |= 1n << BigInt(Math.min((urfInv << 4) | i, 48));
          }
        }
      }
    }
    urfConjugate(cc);
    if (urfInv % 3 === 2) copyInto(cc, invCubie(cc));
  }
  return sym;
}
function initSym(): void {
  const c = identityCubie();
  const d = identityCubie();
  let t: Cubie;
  const f2 = cubieFromQuad(28783, 0, 259268407, 0);
  const u4 = cubieFromQuad(15138, 0, 119765538, 7);
  const lr2 = cubieFromQuad(5167, 0, 83473207, 0);
  for (let i = 0; i < 8; i++) lr2.ca[i] |= 3 << 3;
  for (let i = 0; i < 16; i++) {
    CubeSym[i] = copyCubie(c);
    cornMultFull(c, u4, d);
    edgeMult(c, u4, d);
    t = d; const tmp = c; copyInto(c, t); copyInto(d, tmp);
    if (i % 4 === 3) {
      cornMultFull(c, lr2, d);
      edgeMult(c, lr2, d);
      const t2 = d; const tmp2 = c; copyInto(c, t2); copyInto(d, tmp2);
    }
    if (i % 8 === 7) {
      cornMultFull(c, f2, d);
      edgeMult(c, f2, d);
      const t3 = d; const tmp3 = c; copyInto(c, t3); copyInto(d, tmp3);
    }
  }
  for (let i = 0; i < 16; i++) {
    if (!SymMult[i]) SymMult[i] = new Array(16).fill(0);
    if (!SymMultInv[i]) SymMultInv[i] = new Array(16).fill(0);
  }
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      const cc = identityCubie();
      cornMultFull(CubeSym[i], CubeSym[j], cc);
      for (let k = 0; k < 16; k++) {
        if (CubeSym[k].ca.join(",") === cc.ca.join(",")) {
          SymMult[i][j] = k;
          SymMultInv[k][j] = i;
          break;
        }
      }
    }
  }
  for (let j = 0; j < 18; j++) {
    SymMove.push(new Array(18).fill(0));
    SymMoveUD.push(new Array(18).fill(0));
  }
  for (let j = 0; j < 18; j++) {
    for (let s = 0; s < 16; s++) {
      const cc = identityCubie();
      cornConjugate(MoveCube[j], SymMultInv[0][s], cc);
      for (let m = 0; m < 18; m++) {
        if (MoveCube[m].ca.join(",") === cc.ca.join(",")) {
          SymMove[s][j] = m;
          SymMoveUD[s][STD2UD[j]] = STD2UD[m];
          break;
        }
      }
      if (s % 2 === 0) Sym8Move[(j << 3) | (s >> 1)] = SymMove[s][j];
    }
  }
  for (let i = 0; i < 18; i++) {
    MoveCubeSym[i] = selfSymmetry(MoveCube[i]);
    MoveCubeSymLow[i] = Number(MoveCubeSym[i] & 0xffffn);
    let j = i;
    for (let s = 0; s < 48; s++) {
      if (SymMove[s % 16][j] < i) FirstMoveSym[s] |= 1 << i;
      if (s % 16 === 15) j = URFMOVE[2][j];
    }
  }
  // SkipMovesTable[v] = getSkipMoves(BigInt(v)) 的等价预计算（bit i≥1 置位 → 并入 FirstMoveSym[i]）
  for (let v = 1; v < 65536; v++) {
    const b = v & -v;
    const i = 31 - Math.clz32(b);
    SkipMovesTable[v] = SkipMovesTable[v ^ b] | (i >= 1 ? FirstMoveSym[i] : 0);
  }
}
// coord: 0=flip, 1=twist, 2=eperm；返回类别数
function initSym2Raw(nRaw: number, sym2Raw: number[], raw2Sym: number[], symState: number[], coord: number): number {
  const symInc = coord >= 2 ? 1 : 2;
  const isEdge = coord !== 1;
  const c = identityCubie();
  const d = identityCubie();
  let count = 0;
  for (let i = 0; i < nRaw; i++) {
    if (raw2Sym[i] !== 0) continue;
    if (coord === 0) setFlip(c, i);
    else if (coord === 1) setTwist(c, i);
    else setEPerm(c, i);
    for (let s = 0; s < 16; s += symInc) {
      if (isEdge) edgeConjugate(c, s, d);
      else cornConjugate(c, s, d);
      let idx: number;
      if (coord === 0) idx = getFlip(d);
      else if (coord === 1) idx = getTwist(d);
      else idx = getEPerm(d);
      if (coord === 0) FlipS2RF[(count << 3) | (s >> 1)] = idx;
      if (idx === i) symState[count] |= 1 << (s / symInc);
      const symIdx = ((count << 4) | s) / symInc;
      raw2Sym[idx] = symIdx;
    }
    sym2Raw[count++] = i;
  }
  return count;
}
function initFlipSym2Raw(): void {
  initSym2Raw(N_FLIP, FlipS2R, FlipR2S, SymStateFlip, 0);
}
function initTwistSym2Raw(): void {
  initSym2Raw(N_TWIST, TwistS2R, TwistR2S, SymStateTwist, 1);
}
function initPermSym2Raw(): void {
  initSym2Raw(N_PERM, EPermS2R, EPermR2S, SymStatePerm, 2);
  const cc = identityCubie();
  for (let i = 0; i < N_PERM_SYM; i++) {
    setEPerm(cc, EPermS2R[i]);
    Perm2CombP[i] = getComb(cc.ea, 0, true) + getNParity(EPermS2R[i], 8) * 70;
    copyInto(cc, invCubie(cc));
    PermInvEdgeSym[i] = getEPermSym(cc);
  }
  for (let i = 0; i < N_MPERM; i++) {
    setMPerm(cc, i);
    copyInto(cc, invCubie(cc));
    MPermInv[i] = getMPerm(cc);
  }
}

// ---------------- 转动表 ----------------
export const UDSliceMove: number[][] = [];
export const TwistMove: number[][] = [];
export const FlipMove: number[][] = [];
export const UDSliceConj: number[][] = [];
export const CPermMove: number[][] = [];
export const EPermMove: number[][] = [];
export const MPermMove: number[][] = [];
export const MPermConj: number[][] = [];
export const CCombPMove: number[][] = [];
export const CCombPConj: number[][] = [];

function initUDSliceMoveConj(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_SLICE; i++) {
    setUDSlice(c, i);
    UDSliceMove.push(new Array(N_MOVES).fill(0));
    UDSliceConj.push(new Array(8).fill(0));
    for (let j = 0; j < N_MOVES; j += 3) {
      edgeMult(c, MoveCube[j], d);
      UDSliceMove[i][j] = getUDSlice(d);
    }
    for (let j = 0; j < 16; j += 2) {
      edgeConjugate(c, SymMultInv[0][j], d);
      UDSliceConj[i][j >> 1] = getUDSlice(d);
    }
  }
  for (let i = 0; i < N_SLICE; i++) {
    for (let j = 0; j < N_MOVES; j += 3) {
      let udslice = UDSliceMove[i][j];
      for (let k = 1; k < 3; k++) {
        udslice = UDSliceMove[udslice][j];
        UDSliceMove[i][j + k] = udslice;
      }
    }
  }
}
function initFlipMove(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_FLIP_SYM; i++) {
    setFlip(c, FlipS2R[i]);
    FlipMove.push(new Array(N_MOVES).fill(0));
    for (let j = 0; j < N_MOVES; j++) {
      edgeMult(c, MoveCube[j], d);
      FlipMove[i][j] = getFlipSym(d);
    }
  }
}
function initTwistMove(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_TWIST_SYM; i++) {
    setTwist(c, TwistS2R[i]);
    TwistMove.push(new Array(N_MOVES).fill(0));
    for (let j = 0; j < N_MOVES; j++) {
      cornMult(c, MoveCube[j], d);
      TwistMove[i][j] = getTwistSym(d);
    }
  }
}
function initCPermMove(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_PERM_SYM; i++) {
    setCPerm(c, EPermS2R[i]);
    CPermMove.push(new Array(N_MOVES2).fill(0));
    for (let j = 0; j < N_MOVES2; j++) {
      cornMult(c, MoveCube[UD2STD[j]], d);
      CPermMove[i][j] = getCPermSym(d);
    }
  }
}
function initEPermMove(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_PERM_SYM; i++) {
    setEPerm(c, EPermS2R[i]);
    EPermMove.push(new Array(N_MOVES2).fill(0));
    for (let j = 0; j < N_MOVES2; j++) {
      edgeMult(c, MoveCube[UD2STD[j]], d);
      EPermMove[i][j] = getEPermSym(d);
    }
  }
}
function initMPermMoveConj(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_MPERM; i++) {
    setMPerm(c, i);
    MPermMove.push(new Array(N_MOVES2).fill(0));
    MPermConj.push(new Array(16).fill(0));
    for (let j = 0; j < N_MOVES2; j++) {
      edgeMult(c, MoveCube[UD2STD[j]], d);
      MPermMove[i][j] = getMPerm(d);
    }
    for (let j = 0; j < 16; j++) {
      edgeConjugate(c, SymMultInv[0][j], d);
      MPermConj[i][j] = getMPerm(d);
    }
  }
}
function initCombPMoveConj(): void {
  const c = identityCubie();
  const d = identityCubie();
  for (let i = 0; i < N_COMB; i++) {
    setCComb(c, i % 70);
    CCombPMove.push(new Array(N_MOVES2).fill(0));
    CCombPConj.push(new Array(16).fill(0));
    for (let j = 0; j < N_MOVES2; j++) {
      cornMult(c, MoveCube[UD2STD[j]], d);
      CCombPMove[i][j] = getCComb(d) + 70 * (((P2_PARITY_MOVE >> j) & 1) ^ ((i / 70) | 0));
    }
    for (let j = 0; j < 16; j++) {
      cornConjugate(c, SymMultInv[0][j], d);
      CCombPConj[i][j] = getCComb(d) + 70 * ((i / 70) | 0);
    }
  }
}

// ---------------- 剪枝表（4 位打包） ----------------
export const UDSliceTwistPrun = new Int32Array((N_SLICE * N_TWIST_SYM / 8 | 0) + 1);
export const UDSliceFlipPrun = new Int32Array((N_SLICE * N_FLIP_SYM / 8 | 0) + 1);
export const TwistFlipPrun = new Int32Array((N_FLIP * N_TWIST_SYM / 8 | 0) + 1);
export const MCPermPrun = new Int32Array((N_MPERM * N_PERM_SYM / 8 | 0) + 1);
export const EPermCCombPPrun = new Int32Array((N_COMB * N_PERM_SYM / 8 | 0) + 1);

// ---------------- 扁平热路径表（与 number[][] 版逐项等价，init 时转换） ----------------
export const SliceMoveF = new Uint16Array(N_SLICE * 18);
export const TwistMoveF = new Uint16Array(N_TWIST_SYM * 18);
export const FlipMoveF = new Uint16Array(N_FLIP_SYM * 18);
export const SliceConjF = new Uint16Array(N_SLICE * 8);
export const FlipS2RFF = new Uint16Array(N_FLIP_SYM * 8);
export const Sym8MoveF = new Uint8Array(18 * 8);
export const SymMoveF = new Uint8Array(16 * 18);
export const SymMoveUDF = new Uint8Array(16 * 18);
export const SymMultF = new Uint8Array(16 * 16);
export const SymMultInvF = new Uint8Array(16 * 16);
export const CPermMoveF = new Uint16Array(N_PERM_SYM * 10);
export const EPermMoveF = new Uint16Array(N_PERM_SYM * 10);
export const MPermMoveF = new Uint8Array(N_MPERM * 10);
export const MPermConjF = new Uint8Array(N_MPERM * 16);
export const CCombPMoveF = new Uint16Array(N_COMB * 10);
export const CCombPConjF = new Uint8Array(N_COMB * 16);
export const Perm2CombPF = new Uint16Array(N_PERM_SYM);
export const PermInvEdgeSymF = new Uint16Array(N_PERM_SYM);
export const SkipMovesF = new Int32Array(65536);
export const MoveCubeSymLowF = new Int32Array(18);
let flatBuilt = false;
export function buildFlatTables(): void {
  if (flatBuilt) return;
  flatBuilt = true;
  for (let i = 0; i < N_SLICE; i++) {
    for (let j = 0; j < 18; j++) SliceMoveF[i * 18 + j] = UDSliceMove[i][j];
    for (let j = 0; j < 8; j++) SliceConjF[i * 8 + j] = UDSliceConj[i][j];
  }
  for (let i = 0; i < N_TWIST_SYM; i++) for (let j = 0; j < 18; j++) TwistMoveF[i * 18 + j] = TwistMove[i][j];
  for (let i = 0; i < N_FLIP_SYM; i++) for (let j = 0; j < 18; j++) FlipMoveF[i * 18 + j] = FlipMove[i][j];
  for (let i = 0; i < N_FLIP_SYM * 8; i++) FlipS2RFF[i] = FlipS2RF[i];
  for (let i = 0; i < 18 * 8; i++) Sym8MoveF[i] = Sym8Move[i];
  for (let s = 0; s < 16; s++) {
    for (let j = 0; j < 18; j++) { SymMoveF[s * 18 + j] = SymMove[s][j]; SymMoveUDF[s * 18 + j] = SymMoveUD[s][j]; }
    for (let j = 0; j < 16; j++) { SymMultF[s * 16 + j] = SymMult[s][j]; SymMultInvF[s * 16 + j] = SymMultInv[s][j]; }
  }
  for (let i = 0; i < N_PERM_SYM; i++) {
    for (let j = 0; j < 10; j++) { CPermMoveF[i * 10 + j] = CPermMove[i][j]; EPermMoveF[i * 10 + j] = EPermMove[i][j]; }
    Perm2CombPF[i] = Perm2CombP[i];
    PermInvEdgeSymF[i] = PermInvEdgeSym[i];
  }
  for (let i = 0; i < N_MPERM; i++) {
    for (let j = 0; j < 10; j++) MPermMoveF[i * 10 + j] = MPermMove[i][j];
    for (let j = 0; j < 16; j++) MPermConjF[i * 16 + j] = MPermConj[i][j];
  }
  for (let i = 0; i < N_COMB; i++) {
    for (let j = 0; j < 10; j++) CCombPMoveF[i * 10 + j] = CCombPMove[i][j];
    for (let j = 0; j < 16; j++) CCombPConjF[i * 16 + j] = CCombPConj[i][j];
  }
  for (let i = 0; i < 65536; i++) SkipMovesF[i] = SkipMovesTable[i];
  for (let i = 0; i < 18; i++) MoveCubeSymLowF[i] = MoveCubeSymLow[i];
  for (let i = 0; i < SliceTwistPrunB.length; i++) SliceTwistPrunB[i] = (UDSliceTwistPrun[i >> 3] >> ((i & 7) << 2)) & 0xf;
  for (let i = 0; i < SliceFlipPrunB.length; i++) SliceFlipPrunB[i] = (UDSliceFlipPrun[i >> 3] >> ((i & 7) << 2)) & 0xf;
  for (let i = 0; i < TwistFlipPrunB.length; i++) TwistFlipPrunB[i] = (TwistFlipPrun[i >> 3] >> ((i & 7) << 2)) & 0xf;
  for (let i = 0; i < MCPermPrunB.length; i++) MCPermPrunB[i] = (MCPermPrun[i >> 3] >> ((i & 7) << 2)) & 0xf;
  for (let i = 0; i < EPermCCombPPrunB.length; i++) EPermCCombPPrunB[i] = (EPermCCombPPrun[i >> 3] >> ((i & 7) << 2)) & 0xf;
  for (let p = 0; p < 2592; p++) {
    const cls = p >> 3, sym = p & 7;
    for (let m = 0; m < 18; m++) {
      TwistTransF[p * 18 + m] = TwistMoveF[cls * 18 + Sym8MoveF[(m << 3) | sym]];
      const mm = SymMoveF[3 * 18 + m];
      ConjTwistTransF[p * 18 + m] = TwistMoveF[cls * 18 + Sym8MoveF[(mm << 3) | sym]] ^ sym;
    }
  }
  for (let p = 0; p < 2688; p++) {
    const cls = p >> 3, sym = p & 7;
    for (let m = 0; m < 18; m++) {
      FlipTransF[p * 18 + m] = FlipMoveF[cls * 18 + Sym8MoveF[(m << 3) | sym]];
      const mm = SymMoveF[3 * 18 + m];
      ConjFlipTransF[p * 18 + m] = FlipMoveF[cls * 18 + Sym8MoveF[(mm << 3) | sym]] ^ sym;
    }
  }
}
// 字节版剪枝表（每项 1 字节，热路径单次载入；由半字节表解包，值逐项一致）
export const SliceTwistPrunB = new Uint8Array(N_SLICE * N_TWIST_SYM);
export const SliceFlipPrunB = new Uint8Array(N_SLICE * N_FLIP_SYM);
export const TwistFlipPrunB = new Uint8Array(N_FLIP * N_TWIST_SYM);
export const MCPermPrunB = new Uint8Array(N_MPERM * N_PERM_SYM);
export const EPermCCombPPrunB = new Uint8Array(N_COMB * N_PERM_SYM);
// 合并转移表：以打包坐标 (class<<3|sym) 为键，一级查找完成「对称映射+转动」两步
// TwistTransF[(twistPacked)*18+m] = TwistMove[twist][Sym8Move[(m<<3)|tsym]]（打包值）
export const TwistTransF = new Uint16Array(2592 * 18);
export const FlipTransF = new Uint16Array(2688 * 18);
export const ConjTwistTransF = new Uint16Array(2592 * 18);
export const ConjFlipTransF = new Uint16Array(2688 * 18);
// 内联版剪枝读取（与 getPruning 等价）
export function prunAt(table: Int32Array, index: number): number {
  return (table[index >> 3] >> ((index & 7) << 2)) & 0xf;
}
// 内联版 getPermSymInv
export function permSymInvF(idx: number, sym: number, isCorner: boolean): number {
  let idxi = PermInvEdgeSymF[idx];
  if (isCorner) idxi ^= (0x00dddd00 >> ((idxi & 0xf) << 1)) & 3;
  return (idxi & 0xfff0) | SymMultF[(idxi & 0xf) * 16 + sym];
}

export function setPruning(table: Int32Array, index: number, value: number): void {
  table[index >> 3] ^= value << ((index & 7) << 2);
}
export function getPruning(table: Int32Array, index: number): number {
  return (table[index >> 3] >> ((index & 7) << 2)) & 0xf;
}
function hasZero(val: number): boolean {
  return (((val - 0x11111111) & ~val & 0x88888888) | 0) !== 0;
}
// 对称约简剪枝表的通用 BFS（按公开算法的位运算实现重写）
function initRawSymPrun(
  prunTable: Int32Array,
  rawMove: number[][] | null, rawConj: number[][] | null,
  symMove: number[][], symState: number[],
  prunFlag: number, fullInit: boolean
): void {
  const SYM_SHIFT = prunFlag & 0xf;
  const SYM_E2C = ((prunFlag >> 4) & 1) === 1 ? SYM_E2C_MAGIC : 0;
  const IS_PHASE2 = ((prunFlag >> 5) & 1) === 1;
  const INV_DEPTH = (prunFlag >> 8) & 0xf;
  const MAX_DEPTH = (prunFlag >> 12) & 0xf;
  const MIN_DEPTH = (prunFlag >> 16) & 0xf;
  const SEARCH_DEPTH = fullInit ? MAX_DEPTH : MIN_DEPTH;
  const SYM_MASK = (1 << SYM_SHIFT) - 1;
  const ISTFP = rawMove === null;
  const N_RAW = ISTFP ? N_FLIP : rawMove!.length;
  const N_SIZE = N_RAW * symMove.length;
  const N_MV = IS_PHASE2 ? 10 : 18;
  const NEXT_AXIS_MAGIC = N_MV === 10 ? 0x42 : 0x92492;

  let depth = getPruning(prunTable, N_SIZE) - 1;
  if (depth === -1) {
    for (let i = 0; i < (N_SIZE / 8 | 0) + 1; i++) prunTable[i] = 0x11111111;
    setPruning(prunTable, 0, 0 ^ 1);
    depth = 0;
  }
  while (depth < SEARCH_DEPTH) {
    const mask = (((depth + 1) * 0x11111111) ^ 0xffffffff) | 0;
    for (let i = 0; i < prunTable.length; i++) {
      let val = (prunTable[i] ^ mask) | 0;
      val = (val & (val >> 1)) | 0;
      prunTable[i] = (prunTable[i] + ((val & (val >> 2) & 0x11111111) | 0)) | 0;
    }
    const inv = depth > INV_DEPTH;
    const select = inv ? depth + 2 : depth;
    const selArrMask = (select * 0x11111111) | 0;
    const check = inv ? depth : depth + 2;
    depth++;
    const xorVal = depth ^ (depth + 1);
    let val = 0;
    for (let i = 0; i < N_SIZE; i++, val >>= 4) {
      if ((i & 7) === 0) {
        val = prunTable[i >> 3];
        if (!hasZero((val ^ selArrMask) | 0)) {
          i += 7;
          continue;
        }
      }
      if ((val & 0xf) !== select) continue;
      const raw = i % N_RAW;
      const sym = (i / N_RAW) | 0;
      let flip = 0;
      let fsym = 0;
      if (ISTFP) {
        flip = FlipR2S[raw];
        fsym = flip & 7;
        flip >>= 3;
      }
      for (let m = 0; m < N_MV; m++) {
        const symx0 = symMove[sym][m];
        let rawx: number;
        if (ISTFP) {
          rawx = FlipS2RF[FlipMove[flip][Sym8Move[(m << 3) | fsym]] ^ fsym ^ (symx0 & SYM_MASK)];
        } else {
          rawx = rawConj![rawMove![raw][m]][symx0 & SYM_MASK];
        }
        const symx = symx0 >> SYM_SHIFT;
        const idx = symx * N_RAW + rawx;
        const prun = getPruning(prunTable, idx);
        if (prun !== check) {
          if (prun < depth - 1) m += (NEXT_AXIS_MAGIC >> m) & 3;
          continue;
        }
        if (inv) {
          setPruning(prunTable, i, xorVal);
          break;
        }
        setPruning(prunTable, idx, xorVal);
        let ss = symState[symx];
        for (let j = 1; (ss >>= 1) !== 0; j++) {
          if ((ss & 1) !== 1) continue;
          let idxx = symx * N_RAW;
          if (ISTFP) {
            idxx += FlipS2RF[FlipR2S[rawx] ^ j];
          } else {
            idxx += rawConj![rawx][j ^ ((SYM_E2C >> (j << 1)) & 3)];
          }
          if (getPruning(prunTable, idxx) === check) setPruning(prunTable, idxx, xorVal);
        }
      }
    }
  }
}
function initTwistFlipPrun(fullInit: boolean): void {
  initRawSymPrun(TwistFlipPrun, null, null, TwistMove, SymStateTwist, 0x19603, fullInit);
}
function initSliceTwistPrun(fullInit: boolean): void {
  initRawSymPrun(UDSliceTwistPrun, UDSliceMove, UDSliceConj, TwistMove, SymStateTwist, 0x69603, fullInit);
}
function initSliceFlipPrun(fullInit: boolean): void {
  initRawSymPrun(UDSliceFlipPrun, UDSliceMove, UDSliceConj, FlipMove, SymStateFlip, 0x69603, fullInit);
}
function initMCPermPrun(fullInit: boolean): void {
  initRawSymPrun(MCPermPrun, MPermMove, MPermConj, CPermMove, SymStatePerm, 0x8ea34, fullInit);
}
function initPermCombPPrun(fullInit: boolean): void {
  initRawSymPrun(EPermCCombPPrun, CCombPMove, CCombPConj, EPermMove, SymStatePerm, 0x7d824, fullInit);
}

let m2pInitLevel = 0;
export function initM2P(fullInit = true): void {
  if (m2pInitLevel === 2 || (m2pInitLevel === 1 && !fullInit)) return;
  if (m2pInitLevel === 0) {
    initMove();
    initSym();
    initPermSym2Raw();
    initCPermMove();
    initEPermMove();
    initMPermMoveConj();
    initCombPMoveConj();
    initFlipSym2Raw();
    initTwistSym2Raw();
    initFlipMove();
    initTwistMove();
    initUDSliceMoveConj();
  }
  initMCPermPrun(fullInit);
  initPermCombPPrun(fullInit);
  initSliceTwistPrun(fullInit);
  initSliceFlipPrun(fullInit);
  initTwistFlipPrun(fullInit);
  buildFlatTables();
  m2pInitLevel = fullInit ? 2 : 1;
}

// ---------------- 坐标状态 ----------------
export class Coord {
  twist = 0; tsym = 0; flip = 0; fsym = 0; slice = 0; prun = 0;
  twistc = 0; flipc = 0;
  set(o: Coord): void {
    this.twist = o.twist; this.tsym = o.tsym; this.flip = o.flip; this.fsym = o.fsym;
    this.slice = o.slice; this.prun = o.prun; this.twistc = o.twistc; this.flipc = o.flipc;
  }
  calcPruning(): void {
    this.prun = Math.max(
      Math.max(
        getPruning(UDSliceTwistPrun, this.twist * N_SLICE + UDSliceConj[this.slice][this.tsym]),
        getPruning(UDSliceFlipPrun, this.flip * N_SLICE + UDSliceConj[this.slice][this.fsym])),
      Math.max(
        getPruning(TwistFlipPrun, (this.twistc >> 3) * 2048 + FlipS2RF[this.flipc ^ (this.twistc & 7)]),
        getPruning(TwistFlipPrun, this.twist * 2048 + FlipS2RF[(this.flip << 3) | (this.fsym ^ this.tsym)])));
  }
  setWithPrun(cc: Cubie, depth: number): boolean {
    const tw = getTwistSym(cc);
    const fl = getFlipSym(cc);
    this.tsym = tw & 7;
    this.twist = tw >> 3;
    this.prun = getPruning(TwistFlipPrun, this.twist * 2048 + FlipS2RF[fl ^ this.tsym]);
    if (this.prun > depth) return false;
    this.fsym = fl & 7;
    this.flip = fl >> 3;
    this.slice = getUDSlice(cc);
    this.prun = Math.max(this.prun, Math.max(
      getPruning(UDSliceTwistPrun, this.twist * N_SLICE + UDSliceConj[this.slice][this.tsym]),
      getPruning(UDSliceFlipPrun, this.flip * N_SLICE + UDSliceConj[this.slice][this.fsym])));
    if (this.prun > depth) return false;
    const pc = identityCubie();
    cornConjugate(cc, 1, pc);
    edgeConjugate(cc, 1, pc);
    this.twistc = getTwistSym(pc);
    this.flipc = getFlipSym(pc);
    this.prun = Math.max(this.prun,
      getPruning(TwistFlipPrun, (this.twistc >> 3) * 2048 + FlipS2RF[this.flipc ^ (this.twistc & 7)]));
    return this.prun <= depth;
  }
  // 从父节点 cc 施加转动 m，写入本节点，返回剪枝值
  doMovePrun(cc: Coord, m: number): number {
    this.slice = UDSliceMove[cc.slice][m];
    const fl = FlipMove[cc.flip][Sym8Move[(m << 3) | cc.fsym]];
    this.fsym = (fl & 7) ^ cc.fsym;
    this.flip = fl >> 3;
    const tw = TwistMove[cc.twist][Sym8Move[(m << 3) | cc.tsym]];
    this.tsym = (tw & 7) ^ cc.tsym;
    this.twist = tw >> 3;
    this.prun = Math.max(
      Math.max(
        getPruning(UDSliceTwistPrun, this.twist * N_SLICE + UDSliceConj[this.slice][this.tsym]),
        getPruning(UDSliceFlipPrun, this.flip * N_SLICE + UDSliceConj[this.slice][this.fsym])),
      getPruning(TwistFlipPrun, this.twist * 2048 + FlipS2RF[(this.flip << 3) | (this.fsym ^ this.tsym)]));
    return this.prun;
  }
  doMovePrunConj(cc: Coord, m: number): number {
    const mm = SymMove[3][m];
    const fl = FlipMove[cc.flipc >> 3][Sym8Move[(mm << 3) | (cc.flipc & 7)]] ^ (cc.flipc & 7);
    const tw = TwistMove[cc.twistc >> 3][Sym8Move[(mm << 3) | (cc.twistc & 7)]] ^ (cc.twistc & 7);
    this.flipc = fl;
    this.twistc = tw;
    return getPruning(TwistFlipPrun, (tw >> 3) * 2048 + FlipS2RF[fl ^ (tw & 7)]);
  }
}

// ---------------- 解法收集（合并同面/对面转动） ----------------
export class Solution {
  length = 0;
  depth1 = 0;
  verbose = 0;
  urfIdx = 0;
  moves: number[] = new Array(31).fill(0);
  setArgs(verbose: number, urfIdx: number, depth1: number): void {
    this.verbose = verbose; this.urfIdx = urfIdx; this.depth1 = depth1;
  }
  appendSolMove(curMove: number): void {
    if (this.length === 0) {
      this.moves[this.length++] = curMove;
      return;
    }
    const axisCur = (curMove / 3) | 0;
    const axisLast = (this.moves[this.length - 1] / 3) | 0;
    if (axisCur === axisLast) {
      const pow = (curMove % 3 + this.moves[this.length - 1] % 3 + 1) % 4;
      if (pow === 3) this.length--;
      else this.moves[this.length - 1] = axisCur * 3 + pow;
      return;
    }
    if (this.length > 1 && axisCur % 3 === axisLast % 3 && axisCur === ((this.moves[this.length - 2] / 3) | 0)) {
      const pow = (curMove % 3 + this.moves[this.length - 2] % 3 + 1) % 4;
      if (pow === 3) {
        this.moves[this.length - 2] = this.moves[this.length - 1];
        this.length--;
      } else {
        this.moves[this.length - 2] = axisCur * 3 + pow;
      }
      return;
    }
    this.moves[this.length++] = curMove;
  }
  // 映射回原始朝向，返回 std 转动序列
  toMoves(): number[] {
    const urf = (this.verbose & 2) !== 0 ? (this.urfIdx + 3) % 6 : this.urfIdx;
    const out: number[] = [];
    if (urf < 3) {
      for (let s = 0; s < this.length; s++) out.push(URFMOVE[urf][this.moves[s]]);
    } else {
      for (let s = this.length - 1; s >= 0; s--) out.push(URFMOVE[urf][this.moves[s]]);
    }
    return out;
  }
}

// ---------------- 搜索 ----------------
export const MAX_PRE_MOVES = 20;
export const MIN_P1LENGTH_PRE = 7;
export const MAX_DEPTH2 = 12;

export class M2PSearch {
  move: number[] = new Array(31).fill(0);
  // 一阶段热路径扁平栈（按 maxl+1 索引父槽位、maxl 为子槽位；与 Coord 版逐项等价）
  fSlice = new Uint16Array(26);
  fTwist = new Uint16Array(26);
  fTsym = new Uint8Array(26);
  fFlip = new Uint16Array(26);
  fFsym = new Uint8Array(26);
  fPrun = new Uint8Array(26);
  fTwc = new Uint16Array(26);
  fFlc = new Uint16Array(26);
  nodeUD: Coord[] = [];
  nodeRL: Coord[] = [];
  nodeFB: Coord[] = [];
  selfSym = 0n;
  selfSymLow = 0;
  conjMask = 0;
  urfIdx = 0;
  length1 = 0;
  depth1 = 0;
  maxDep2 = 0;
  solLen = 0;
  curSolution: Solution | null = null;
  probe = 0;
  probeMax = 0;
  probeMin = 0;
  verbose = 0;
  valid1 = 0;
  allowShorter = false;
  cc: Cubie = identityCubie();
  urfCubieCube: Cubie[] = [];
  urfCoordCube: Coord[] = [];
  phase1Cubie: Cubie[] = [];
  preMoveCubes: Cubie[] = [];
  preMoves: number[] = new Array(MAX_PRE_MOVES).fill(0);
  preMoveLen = 0;
  maxPreMoves = 0;
  nodes = 0; // 统计：搜索节点数（用于预算）
  nodeLimit = 0; // >0 时超限抛错（确定性预算）
  // 可选：search() 的 length1 迭代顺序（置换数组）。null 时为升序（默认，
  // 与历史行为逐字一致）。深搜时按近优解的典型 (length1, depth2) 分布
  // 重排，使可能的命中点提前；集合不变，完备性与确定性不受影响。
  length1Order: Int32Array | null = null;
  // [sprint5 lab] 分片与记录钩子（默认值与生产行为逐字一致，仅供离线扫描/测量）
  shardLength1 = -1; // >=0 时 search() 只跑该 length1
  shardUrf = -1; // >=0 时只跑该 urfIdx
  shardPre = -2; // -2 不限；-1 仅直达分支（无 preMove）；0..17 仅首个 preMove 等于该值
  urfOrder: Int32Array | null = null; // search() 的 urf 迭代顺序（null=0..5 升序）
  hitLog: { l1: number; urf: number; len: number; nodes: number; probe: number }[] = [];

  constructor() {
    for (let i = 0; i < 21; i++) {
      this.nodeUD.push(new Coord());
      this.nodeRL.push(new Coord());
      this.nodeFB.push(new Coord());
      this.phase1Cubie.push(identityCubie());
    }
    for (let i = 0; i < 6; i++) {
      this.urfCubieCube.push(identityCubie());
      this.urfCoordCube.push(new Coord());
    }
    for (let i = 0; i < MAX_PRE_MOVES; i++) this.preMoveCubes.push(identityCubie());
    this.preMoveCubes.push(identityCubie());
  }

  // Coord.setWithPrun 的扁平版：把根坐标写进 slot=depth+1，返回值与 setWithPrun 一致
  fillRootFlat(cc: Cubie, depth: number): boolean {
    const tw = getTwistSym(cc);
    const fl = getFlipSym(cc);
    const tsym = tw & 7;
    const twist = tw >> 3;
    let prun = prunAt(TwistFlipPrun, twist * 2048 + FlipS2RFF[fl ^ tsym]);
    if (prun > depth) return false;
    const fsym = fl & 7;
    const flip = fl >> 3;
    const slice = getUDSlice(cc);
    prun = Math.max(prun, Math.max(
      prunAt(UDSliceTwistPrun, twist * N_SLICE + SliceConjF[slice * 8 + tsym]),
      prunAt(UDSliceFlipPrun, flip * N_SLICE + SliceConjF[slice * 8 + fsym])));
    if (prun > depth) return false;
    const pc = identityCubie();
    cornConjugate(cc, 1, pc);
    edgeConjugate(cc, 1, pc);
    const twc = getTwistSym(pc);
    const flc = getFlipSym(pc);
    prun = Math.max(prun,
      prunAt(TwistFlipPrun, (twc >> 3) * 2048 + FlipS2RFF[flc ^ (twc & 7)]));
    const slot = depth + 1;
    this.fSlice[slot] = slice;
    this.fTwist[slot] = tw;
    this.fFlip[slot] = fl;
    this.fPrun[slot] = prun;
    this.fTwc[slot] = twc; this.fFlc[slot] = flc;
    return prun <= depth;
  }

  // [sprint6] fillRootFlat 的返回值版：根坐标以普通数值返回（不写 f* 槽位），
  // 计算口径与 fillRootFlat 逐项一致；prun>depth 时返回 null（与 fillRootFlat
  // 返回 false 等价，此时原版也不会进入 phase1）。
  rootFlatVals(cc: Cubie, depth: number): [number, number, number, number, number, number] | null {
    const tw = getTwistSym(cc);
    const fl = getFlipSym(cc);
    const tsym = tw & 7;
    const twist = tw >> 3;
    let prun = prunAt(TwistFlipPrun, twist * 2048 + FlipS2RFF[fl ^ tsym]);
    if (prun > depth) return null;
    const fsym = fl & 7;
    const flip = fl >> 3;
    const slice = getUDSlice(cc);
    prun = Math.max(prun, Math.max(
      prunAt(UDSliceTwistPrun, twist * N_SLICE + SliceConjF[slice * 8 + tsym]),
      prunAt(UDSliceFlipPrun, flip * N_SLICE + SliceConjF[slice * 8 + fsym])));
    if (prun > depth) return null;
    const pc = identityCubie();
    cornConjugate(cc, 1, pc);
    edgeConjugate(cc, 1, pc);
    const twc = getTwistSym(pc);
    const flc = getFlipSym(pc);
    prun = Math.max(prun,
      prunAt(TwistFlipPrun, (twc >> 3) * 2048 + FlipS2RFF[flc ^ (twc & 7)]));
    if (prun > depth) return null;
    return [slice, tw, fl, prun, twc, flc];
  }

  // [sprint6] phase1 的参数传递版：父状态（slice/打包 twist/打包 flip/共轭打包
  // 坐标/prun）经参数下传，不再经 f* 实例数组中转。遍历顺序、剪枝门控
  // （ST→SF→TF 早退、prunC 的 break/continue）、回溯语义与 phase1 逐项等价：
  // 原版子状态写 slot=maxl、父状态在 slot=maxl+1 且在子调用期间不被改写，
  // 故按值传递与原版读写等价。fPrun[slot] 即传入的 pPrun（根为 fillRootFlat
  // 存入值、子为父算出的 prun，均不含 prunC，与原版存入值一致）。
  phase1Fast(ssym: number, maxl: number, lm: number,
             pSlice: number, pTwistP: number, pFlipP: number,
             pTwc: number, pFlc: number, pPrun: number): number {
    this.nodes++;
    if (this.nodeLimit > 0 && this.nodes > this.nodeLimit) throw new Error("nodeLimit");
    if (pPrun === 0 && maxl < 5) {
      if (this.allowShorter || maxl === 0) {
        this.depth1 -= maxl;
        const ret = this.initPhase2Pre();
        this.depth1 += maxl;
        return ret;
      } else {
        return 1;
      }
    }
    const slBase = pSlice * 18;
    const twBase = pTwistP * 18;
    const flBase = pFlipP * 18;
    const twcBase = pTwc * 18;
    const flcBase = pFlc * 18;
    const pTsym = pTwistP & 7;
    const pFsym = pFlipP & 7;
    const skipMoves = SkipMovesF[ssym];
    for (let axis = 0; axis < 18; axis += 3) {
      if (axis === lm || axis === lm - 9) continue;
      for (let power = 0; power < 3; power++) {
        const m = axis + power;
        if (skipMoves !== 0 && (skipMoves & (1 << m)) !== 0) continue;
        const slice1 = SliceMoveF[slBase + m];
        const tw1 = TwistTransF[twBase + m];
        const tsym1 = (tw1 & 7) ^ pTsym;
        const twist1 = tw1 >> 3;
        const scBase = slice1 * 8;
        let prun = SliceTwistPrunB[twist1 * N_SLICE + SliceConjF[scBase + tsym1]];
        if (prun > maxl) break;
        const fl1 = FlipTransF[flBase + m];
        const fsym1 = (fl1 & 7) ^ pFsym;
        const flip1 = fl1 >> 3;
        const prunSF = SliceFlipPrunB[flip1 * N_SLICE + SliceConjF[scBase + fsym1]];
        if (prunSF > maxl) break;
        if (prunSF > prun) prun = prunSF;
        const prunTF = TwistFlipPrunB[twist1 * 2048 + FlipS2RFF[(flip1 << 3) | (fsym1 ^ tsym1)]];
        if (prunTF > maxl) break;
        if (prunTF > prun) prun = prunTF;
        if (prun === maxl) continue;
        const flc1 = ConjFlipTransF[flcBase + m];
        const twc1 = ConjTwistTransF[twcBase + m];
        const prunC = TwistFlipPrunB[(twc1 >> 3) * 2048 + FlipS2RFF[flc1 ^ (twc1 & 7)]];
        if (prunC > maxl) break;
        else if (prunC === maxl) continue;
        this.move[this.depth1 - maxl] = m;
        this.valid1 = Math.min(this.valid1, this.depth1 - maxl);
        const ret = this.phase1Fast(ssym & MoveCubeSymLowF[m], maxl - 1, axis,
          slice1, (twist1 << 3) | tsym1, (flip1 << 3) | fsym1, twc1, flc1, prun);
        if (ret === 0) return 0;
        else if (ret >= 2) break;
      }
    }
    return 1;
  }

  // [sprint5 lab] 计算某 (urf 帧, 首个 preMove) 块的根剪枝值（不搜索）：
  // 与 phase1PreMoves 在该块入口对 fillRootFlat 的调用逐项同口径（pre<0 为直达块）。
  probeRootPrun(urf: number, pre: number, depth1: number): number {
    let cc = this.urfCubieCube[urf];
    if (pre >= 0) {
      const tmp = identityCubie();
      cornMult(MoveCube[pre], cc, tmp);
      edgeMult(MoveCube[pre], cc, tmp);
      cc = tmp;
    }
    const tw = getTwistSym(cc);
    const fl = getFlipSym(cc);
    const tsym = tw & 7;
    const twist = tw >> 3;
    let prun = prunAt(TwistFlipPrun, twist * 2048 + FlipS2RFF[fl ^ tsym]);
    const fsym = fl & 7;
    const flip = fl >> 3;
    const slice = getUDSlice(cc);
    prun = Math.max(prun, Math.max(
      prunAt(UDSliceTwistPrun, twist * N_SLICE + SliceConjF[slice * 8 + tsym]),
      prunAt(UDSliceFlipPrun, flip * N_SLICE + SliceConjF[slice * 8 + fsym])));
    const pc = identityCubie();
    cornConjugate(cc, 1, pc);
    edgeConjugate(cc, 1, pc);
    const twc = getTwistSym(pc);
    const flc = getFlipSym(pc);
    prun = Math.max(prun,
      prunAt(TwistFlipPrun, (twc >> 3) * 2048 + FlipS2RFF[flc ^ (twc & 7)]));
    return prun;
  }

  initSearch(): void {
    this.conjMask = 0;
    this.selfSym = selfSymmetry(this.cc);
    if (((this.selfSym >> 16n) & 0xffffn) !== 0n) this.conjMask |= 0x12;
    if (((this.selfSym >> 32n) & 0xffffn) !== 0n) this.conjMask |= 0x24;
    if (((this.selfSym >> 48n) & 0xffffn) !== 0n) this.conjMask |= 0x38;
    this.selfSym &= 0xffffffffffffn;
    this.selfSymLow = Number(this.selfSym & 0xffffn);
    this.maxPreMoves = this.conjMask > 7 ? 0 : MAX_PRE_MOVES;
    const work = copyCubie(this.cc);
    for (let i = 0; i < 6; i++) {
      copyInto(this.urfCubieCube[i], work);
      this.urfCoordCube[i].setWithPrun(this.urfCubieCube[i], 20);
      urfConjugate(work);
      if (i % 3 === 2) copyInto(work, invCubie(work));
    }
  }

  verify(facelets: string): number {
    const f = new Array(54).fill(-1);
    const centers = [facelets.charAt(4), facelets.charAt(13), facelets.charAt(22),
      facelets.charAt(31), facelets.charAt(40), facelets.charAt(49)];
    let count = 0;
    for (let i = 0; i < 54; i++) {
      const idx = centers.indexOf(facelets.charAt(i));
      if (idx === -1) return -1;
      f[i] = idx;
      count += 1 << (idx << 2);
    }
    if (count !== 0x999999) return -1;
    this.cc = faceletsToCubie(facelets);
    return verifyCubie(this.cc);
  }

  // 两阶段搜索：maxDepth=21，probeMax/ probeMin 控制找到解后继续找更短的程度
  solution(facelets: string, maxDepth: number, probeMax: number, probeMin: number, verbose: number): number[] | null {
    if (this.verify(facelets) !== 0) return null;
    this.solLen = maxDepth + 1;
    this.probe = 0;
    this.probeMax = probeMax;
    this.probeMin = Math.min(probeMin, probeMax);
    this.verbose = verbose;
    this.curSolution = null;
    this.valid1 = 0;
    this.initSearch();
    try {
      return this.search();
    } catch (e) {
      // 节点预算耗尽：返回当前已找到的最优解（确定性截断，不用墙钟）
      if ((e as Error).message === "nodeLimit") {
        return this.curSolution === null ? null : this.curSolution.toMoves();
      }
      throw e;
    }
  }

  // 最优搜索：返回真最优解（若在预算内完成）
  solutionOpt(facelets: string, maxDepth: number, verbose: number): number[] | null {
    if (this.verify(facelets) !== 0) return null;
    this.solLen = maxDepth + 1;
    this.probe = 0;
    this.probeMax = 1e9;
    this.probeMin = 0;
    this.verbose = verbose;
    this.curSolution = null;
    this.valid1 = 0;
    this.initSearch();
    return this.searchopt();
  }

  protected phase1PreMoves(maxl: number, lm: number, cc: Cubie, ssym: number): number {
    const topLevel = maxl === this.maxPreMoves; // [sprint5 lab] 分片钩子用
    this.preMoveLen = this.maxPreMoves - maxl;
    if (this.preMoveLen === 0 || (((0x36fb7 >> lm) & 1) === 0)) {
      // [sprint5 lab] shardPre>=0 时跳过顶层直达分支（该分片只含带 preMove 的路径）
      if (!(topLevel && this.shardPre >= 0)) {
        this.depth1 = this.length1 - this.preMoveLen;
        this.phase1Cubie[0] = copyCubie(cc);
        this.allowShorter = this.depth1 === MIN_P1LENGTH_PRE && this.preMoveLen !== 0;
        const root = this.rootFlatVals(cc, this.depth1);
        if (root !== null &&
            this.phase1Fast(ssym, this.depth1, -1, root[0], root[1], root[2], root[4], root[5], root[3]) === 0) {
          return 0;
        }
      }
    }
    if (maxl === 0 || this.preMoveLen + MIN_P1LENGTH_PRE >= this.length1) return 1;
    let skipMoves = SkipMovesTable[ssym];
    if (maxl === 1 || this.preMoveLen + 1 + MIN_P1LENGTH_PRE >= this.length1) skipMoves |= 0x36fb7;
    lm = ((lm / 3) | 0) * 3;
    for (let m = 0; m < 18; m++) {
      // [sprint5 lab] 顶层按首个 preMove 分片：shardPre=-1 时全部跳过（仅直达分片）
      if (topLevel && this.shardPre !== -2 && m !== this.shardPre) continue;
      if (m === lm || m === lm - 9 || m === lm + 9) {
        m += 2;
        continue;
      }
      if ((skipMoves & (1 << m)) !== 0) continue;
      cornMult(MoveCube[m], cc, this.preMoveCubes[maxl]);
      edgeMult(MoveCube[m], cc, this.preMoveCubes[maxl]);
      this.preMoves[this.maxPreMoves - maxl] = m;
      const ret = this.phase1PreMoves(maxl - 1, m, this.preMoveCubes[maxl], ssym & MoveCubeSymLow[m]);
      if (ret === 0) return 0;
    }
    return 1;
  }

  protected search(): number[] | null {
    for (let oi = 0; oi < this.solLen; oi++) {
      this.length1 = this.length1Order !== null && oi < this.length1Order.length
        ? this.length1Order[oi]
        : oi;
      if (this.shardLength1 >= 0 && this.length1 !== this.shardLength1) continue; // [sprint5 lab]
      if (this.length1 >= this.solLen) continue;
      this.maxDep2 = Math.min(MAX_DEPTH2, this.solLen - this.length1 - 1);
      for (let uo = 0; uo < 6; uo++) {
        this.urfIdx = this.urfOrder !== null ? this.urfOrder[uo] : uo; // [sprint5 lab] urfOrder 默认 null 时与原版一致
        if (this.shardUrf >= 0 && this.urfIdx !== this.shardUrf) continue; // [sprint5 lab]
        if ((this.conjMask & (1 << this.urfIdx)) !== 0) continue;
        if (this.phase1PreMoves(this.maxPreMoves, -30, this.urfCubieCube[this.urfIdx], this.selfSymLow) === 0) {
          return this.curSolution === null ? null : this.curSolution.toMoves();
        }
      }
    }
    return this.curSolution === null ? null : this.curSolution.toMoves();
  }

  protected initPhase2Pre(): number {
    if (this.probe >= (this.curSolution === null ? this.probeMax : this.probeMin)) return 0;
    ++this.probe;
    for (let i = this.valid1; i < this.depth1; i++) {
      cornMult(this.phase1Cubie[i], MoveCube[this.move[i]], this.phase1Cubie[i + 1]);
      edgeMult(this.phase1Cubie[i], MoveCube[this.move[i]], this.phase1Cubie[i + 1]);
    }
    this.valid1 = this.depth1;
    let p2corn = getCPermSym(this.phase1Cubie[this.depth1]);
    let p2csym = p2corn & 0xf;
    p2corn >>= 4;
    let p2edge = getEPermSym(this.phase1Cubie[this.depth1]);
    let p2esym = p2edge & 0xf;
    p2edge >>= 4;
    let p2mid = getMPerm(this.phase1Cubie[this.depth1]);
    let edgei = permSymInvF(p2edge, p2esym, false);
    let corni = permSymInvF(p2corn, p2csym, true);
    const lastMove = this.depth1 === 0 ? -1 : this.move[this.depth1 - 1];
    const lastPre = this.preMoveLen === 0 ? -1 : this.preMoves[this.preMoveLen - 1];
    let ret = 0;
    const p2switchMax = (this.preMoveLen === 0 ? 1 : 2) * (this.depth1 === 0 ? 1 : 2);
    for (let p2switch = 0, p2switchMask = (1 << p2switchMax) - 1; p2switch < p2switchMax; p2switch++) {
      if (((p2switchMask >> p2switch) & 1) !== 0) {
        p2switchMask &= ~(1 << p2switch);
        ret = this.initPhase2(p2corn, p2csym, p2edge, p2esym, p2mid, edgei, corni);
        if (ret === 0 || ret > 2) break;
        else if (ret === 2) p2switchMask &= 0x4 << p2switch;
      }
      if (p2switchMask === 0) break;
      if ((p2switch & 1) === 0 && this.depth1 > 0) {
        const m = STD2UD[((lastMove / 3) | 0) * 3 + 1];
        this.move[this.depth1 - 1] = UD2STD[m] * 2 - this.move[this.depth1 - 1];
        p2mid = MPermMoveF[p2mid * 10 + m];
        p2corn = CPermMoveF[p2corn * 10 + SymMoveUDF[p2csym * 18 + m]];
        p2csym = SymMultF[(p2corn & 0xf) * 16 + p2csym];
        p2corn >>= 4;
        p2edge = EPermMoveF[p2edge * 10 + SymMoveUDF[p2esym * 18 + m]];
        p2esym = SymMultF[(p2edge & 0xf) * 16 + p2esym];
        p2edge >>= 4;
        corni = getPermSymInv(p2corn, p2csym, true);
        edgei = getPermSymInv(p2edge, p2esym, false);
      } else if (this.preMoveLen > 0) {
        const m = STD2UD[((lastPre / 3) | 0) * 3 + 1];
        this.preMoves[this.preMoveLen - 1] = UD2STD[m] * 2 - this.preMoves[this.preMoveLen - 1];
        p2mid = MPermInv[MPermMoveF[MPermInv[p2mid] * 10 + m]];
        p2corn = CPermMoveF[(corni >> 4) * 10 + SymMoveUDF[(corni & 0xf) * 18 + m]];
        corni = (p2corn & ~0xf) | SymMultF[(p2corn & 0xf) * 16 + (corni & 0xf)];
        p2corn = permSymInvF(corni >> 4, corni & 0xf, true);
        p2csym = p2corn & 0xf;
        p2corn >>= 4;
        p2edge = EPermMoveF[(edgei >> 4) * 10 + SymMoveUDF[(edgei & 0xf) * 18 + m]];
        edgei = (p2edge & ~0xf) | SymMultF[(p2edge & 0xf) * 16 + (edgei & 0xf)];
        p2edge = permSymInvF(edgei >> 4, edgei & 0xf, false);
        p2esym = p2edge & 0xf;
        p2edge >>= 4;
      }
    }
    if (this.depth1 > 0) this.move[this.depth1 - 1] = lastMove;
    if (this.preMoveLen > 0) this.preMoves[this.preMoveLen - 1] = lastPre;
    return ret === 0 ? 0 : 2;
  }

  protected initPhase2(p2corn: number, p2csym: number, p2edge: number, p2esym: number, p2mid: number, edgei: number, corni: number): number {
    const prun = Math.max(
      prunAt(EPermCCombPPrun, (edgei >> 4) * N_COMB + CCombPConjF[(Perm2CombPF[corni >> 4] & 0xff) * 16 + SymMultInvF[(edgei & 0xf) * 16 + (corni & 0xf)]]),
      Math.max(
        prunAt(EPermCCombPPrun, p2edge * N_COMB + CCombPConjF[(Perm2CombPF[p2corn] & 0xff) * 16 + SymMultInvF[p2esym * 16 + p2csym]]),
        prunAt(MCPermPrun, p2corn * N_MPERM + MPermConjF[p2mid * 16 + p2csym])));
    if (prun > this.maxDep2) return prun - this.maxDep2;
    let depth2: number;
    for (depth2 = this.maxDep2; depth2 >= prun; depth2--) {
      const ret = this.phase2(p2edge, p2esym, p2corn, p2csym, p2mid, depth2, this.depth1, 10);
      if (ret < 0) break;
      depth2 -= ret;
      this.solLen = 0;
      this.curSolution = new Solution();
      this.curSolution.setArgs(this.verbose, this.urfIdx, this.depth1);
      for (let i = 0; i < this.depth1 + depth2; i++) this.curSolution.appendSolMove(this.move[i]);
      for (let i = this.preMoveLen - 1; i >= 0; i--) this.curSolution.appendSolMove(this.preMoves[i]);
      this.solLen = this.curSolution.length;
      // [sprint5 lab] 记录每次解更新（分片扫描取首条、语料收集取末条）
      this.hitLog.push({ l1: this.length1, urf: this.urfIdx, len: this.solLen, nodes: this.nodes, probe: this.probe });
    }
    if (depth2 !== this.maxDep2) {
      this.maxDep2 = Math.min(MAX_DEPTH2, this.solLen - this.length1 - 1);
      return this.probe >= this.probeMin ? 0 : 1;
    }
    return 1;
  }

  // 扁平热路径版 phase1：遍历顺序、剪枝门控、回溯语义与 Coord 版逐行等价。
  // 父状态在 slot=maxl+1，子状态写 slot=maxl；父字段先提升为局部变量。
  protected phase1(ssym: number, maxl: number, lm: number): number {
    this.nodes++;
    if (this.nodeLimit > 0 && this.nodes > this.nodeLimit) throw new Error("nodeLimit");
    const slot = maxl + 1;
    if (this.fPrun[slot] === 0 && maxl < 5) {
      if (this.allowShorter || maxl === 0) {
        this.depth1 -= maxl;
        const ret = this.initPhase2Pre();
        this.depth1 += maxl;
        return ret;
      } else {
        return 1;
      }
    }
    const pSlice = this.fSlice[slot];
    const pTwistP = this.fTwist[slot];
    const pFlipP = this.fFlip[slot];
    const pTwc = this.fTwc[slot];
    const pFlc = this.fFlc[slot];
    const slBase = pSlice * 18;
    const twBase = pTwistP * 18;
    const flBase = pFlipP * 18;
    const twcBase = pTwc * 18;
    const flcBase = pFlc * 18;
    const pTsym = pTwistP & 7;
    const pFsym = pFlipP & 7;
    const skipMoves = SkipMovesF[ssym];
    for (let axis = 0; axis < 18; axis += 3) {
      if (axis === lm || axis === lm - 9) continue;
      for (let power = 0; power < 3; power++) {
        const m = axis + power;
        if (skipMoves !== 0 && (skipMoves & (1 << m)) !== 0) continue;
        // doMovePrun 等价展开（父 slot -> 子 slot maxl）；剪枝按 ST->SF->TF 顺序早退：
        // 任一项 > maxl 则 max 必 > maxl（break），三项算完才有 == maxl 的 continue 判定，
        // 与原版先算 max 再比较的决策逐项一致。子坐标的 sym 已按 ^parentSym 折回，
        // 与 Coord 版 (packedMove & 7) ^ parentSym 逐项相同。
        const slice1 = SliceMoveF[slBase + m];
        const tw1 = TwistTransF[twBase + m];
        const tsym1 = (tw1 & 7) ^ pTsym;
        const twist1 = tw1 >> 3;
        const scBase = slice1 * 8;
        let prun = SliceTwistPrunB[twist1 * N_SLICE + SliceConjF[scBase + tsym1]];
        if (prun > maxl) break;
        const fl1 = FlipTransF[flBase + m];
        const fsym1 = (fl1 & 7) ^ pFsym;
        const flip1 = fl1 >> 3;
        const prunSF = SliceFlipPrunB[flip1 * N_SLICE + SliceConjF[scBase + fsym1]];
        if (prunSF > maxl) break;
        if (prunSF > prun) prun = prunSF;
        const prunTF = TwistFlipPrunB[twist1 * 2048 + FlipS2RFF[(flip1 << 3) | (fsym1 ^ tsym1)]];
        if (prunTF > maxl) break;
        if (prunTF > prun) prun = prunTF;
        if (prun === maxl) continue;
        // doMovePrunConj 等价展开（父的打包共轭坐标，一级转移表）
        const flc1 = ConjFlipTransF[flcBase + m];
        const twc1 = ConjTwistTransF[twcBase + m];
        const prunC = TwistFlipPrunB[(twc1 >> 3) * 2048 + FlipS2RFF[flc1 ^ (twc1 & 7)]];
        if (prunC > maxl) break;
        else if (prunC === maxl) continue;
        // 接受：写子 slot（twist/flip 存打包值）
        this.fSlice[maxl] = slice1;
        this.fTwist[maxl] = (twist1 << 3) | tsym1;
        this.fFlip[maxl] = (flip1 << 3) | fsym1;
        this.fPrun[maxl] = prun;
        this.fTwc[maxl] = twc1; this.fFlc[maxl] = flc1;
        this.move[this.depth1 - maxl] = m;
        this.valid1 = Math.min(this.valid1, this.depth1 - maxl);
        const ret = this.phase1(ssym & MoveCubeSymLowF[m], maxl - 1, axis);
        if (ret === 0) return 0;
        else if (ret >= 2) break;
      }
    }
    return 1;
  }

  protected searchopt(): number[] | null {
    let maxprun1 = 0;
    let maxprun2 = 0;
    for (let i = 0; i < 6; i++) {
      this.urfCoordCube[i].calcPruning();
      if (i < 3) maxprun1 = Math.max(maxprun1, this.urfCoordCube[i].prun);
      else maxprun2 = Math.max(maxprun2, this.urfCoordCube[i].prun);
    }
    this.urfIdx = maxprun2 > maxprun1 ? 3 : 0;
    copyInto(this.phase1Cubie[0], this.urfCubieCube[this.urfIdx]);
    for (this.length1 = 0; this.length1 < this.solLen; this.length1++) {
      const ud = this.urfCoordCube[0 + this.urfIdx];
      const rl = this.urfCoordCube[1 + this.urfIdx];
      const fb = this.urfCoordCube[2 + this.urfIdx];
      if (ud.prun <= this.length1 && rl.prun <= this.length1 && fb.prun <= this.length1 &&
          this.phase1opt(ud, rl, fb, this.selfSym, this.length1, -1) === 0) {
        return this.curSolution === null ? null : this.curSolution.toMoves();
      }
    }
    return this.curSolution === null ? null : this.curSolution.toMoves();
  }

  protected phase1opt(ud: Coord, rl: Coord, fb: Coord, ssym: bigint, maxl: number, lm: number): number {
    this.nodes++;
    if (this.nodeLimit > 0 && this.nodes > this.nodeLimit) throw new Error("nodeLimit");
    if (ud.prun === 0 && rl.prun === 0 && fb.prun === 0 && maxl < 5) {
      this.maxDep2 = maxl;
      this.depth1 = this.length1 - maxl;
      return this.initPhase2Pre() === 0 ? 0 : 1;
    }
    const skipMoves = getSkipMoves(ssym);
    for (let axis = 0; axis < 18; axis += 3) {
      if (axis === lm || axis === lm - 9) continue;
      for (let power = 0; power < 3; power++) {
        let m = axis + power;
        if (skipMoves !== 0 && (skipMoves & (1 << m)) !== 0) continue;
        let prunUd = Math.max(
          this.nodeUD[maxl].doMovePrun(ud, m),
          this.nodeUD[maxl].doMovePrunConj(ud, m));
        if (prunUd > maxl) break;
        else if (prunUd === maxl) continue;
        m = URFMOVE[2][m];
        const prunRl = Math.max(
          this.nodeRL[maxl].doMovePrun(rl, m),
          this.nodeRL[maxl].doMovePrunConj(rl, m));
        if (prunRl > maxl) break;
        else if (prunRl === maxl) continue;
        m = URFMOVE[2][m];
        let prunFb = Math.max(
          this.nodeFB[maxl].doMovePrun(fb, m),
          this.nodeFB[maxl].doMovePrunConj(fb, m));
        if (prunUd === prunRl && prunRl === prunFb && prunFb !== 0) prunFb++;
        if (prunFb > maxl) break;
        else if (prunFb === maxl) continue;
        m = URFMOVE[2][m];
        this.move[this.length1 - maxl] = m;
        this.valid1 = Math.min(this.valid1, this.length1 - maxl);
        const ret = this.phase1opt(this.nodeUD[maxl], this.nodeRL[maxl], this.nodeFB[maxl], ssym & MoveCubeSym[m], maxl - 1, axis);
        if (ret === 0) return 0;
      }
    }
    return 1;
  }

  // -1: 未找到；>=0: 比预期短的步数
  protected phase2(edge: number, esym: number, corn: number, csym: number, mid: number, maxl: number, depth: number, lm: number): number {
    this.nodes++;
    if (this.nodeLimit > 0 && this.nodes > this.nodeLimit) throw new Error("nodeLimit");
    if (edge === 0 && corn === 0 && mid === 0) return maxl;
    const moveMask = CKMV2BIT[lm];
    for (let m = 0; m < 10; m++) {
      if (((moveMask >> m) & 1) !== 0) {
        m += (0x42 >> m) & 3;
        continue;
      }
      const midx = MPermMoveF[mid * 10 + m];
      const cornx0 = CPermMoveF[corn * 10 + SymMoveUDF[csym * 18 + m]];
      const csymx = SymMultF[(cornx0 & 0xf) * 16 + csym];
      const cornx = cornx0 >> 4;
      const edgex0 = EPermMoveF[edge * 10 + SymMoveUDF[esym * 18 + m]];
      const esymx = SymMultF[(edgex0 & 0xf) * 16 + esym];
      const edgex = edgex0 >> 4;
      const edgei = permSymInvF(edgex, esymx, false);
      const corni = permSymInvF(cornx, csymx, true);
      let prun = prunAt(EPermCCombPPrun,
        (edgei >> 4) * N_COMB + CCombPConjF[(Perm2CombPF[corni >> 4] & 0xff) * 16 + SymMultInvF[(edgei & 0xf) * 16 + (corni & 0xf)]]);
      if (prun > maxl + 1) {
        return maxl - prun + 1;
      } else if (prun >= maxl) {
        m += ((0x42 >> m) & 3) & (maxl - prun);
        continue;
      }
      prun = Math.max(
        prunAt(MCPermPrun, cornx * N_MPERM + MPermConjF[midx * 16 + csymx]),
        prunAt(EPermCCombPPrun, edgex * N_COMB + CCombPConjF[(Perm2CombPF[cornx] & 0xff) * 16 + SymMultInvF[esymx * 16 + csymx]]));
      if (prun >= maxl) {
        m += ((0x42 >> m) & 3) & (maxl - prun);
        continue;
      }
      const ret = this.phase2(edgex, esymx, cornx, csymx, midx, maxl - 1, depth + 1, m);
      if (ret >= 0) {
        this.move[depth] = UD2STD[m];
        return ret;
      }
      if (ret < -2) break;
      if (ret < -1) m += (0x42 >> m) & 3;
    }
    return -1;
  }
}
