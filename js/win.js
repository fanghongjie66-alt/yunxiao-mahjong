// 胡牌算法（递归回溯）
// 普通胡：4组面子+1对将。手牌中实体金牌（face===goldFace）可代替任意牌面；
// 白板可作普通白板，或映射为金牌牌面（一张只能选一种用途，不重复计算）。
// 七对：7组对子；金牌不能万能替代，白板只能按原始牌面；四张相同可拆两个对子；
// 已有吃/碰/杠固定组合时不能七对。
import { BAI, FACE_COUNT, suitOf, rankOf, countsOf, faceName } from './tiles.js';

// 在 counts 中找面子分解，wild 为可用金牌数。返回 melds 数组或 null。
// meld: {kind:'triplet'|'sequence', faces:[f,f,f], gold: 用金牌补的张数}
function solveMelds(counts, wild, memo) {
  let i = 0;
  while (i < FACE_COUNT && counts[i] === 0) i++;
  if (i === FACE_COUNT) {
    if (wild === 0) return [];
    if (wild % 3 === 0) {
      const out = [];
      for (let k = 0; k < wild / 3; k++) out.push({ kind: 'triplet', faces: [-1, -1, -1], gold: 3 });
      return out;
    }
    return null;
  }
  const key = counts.join(',') + '|' + wild;
  if (memo.has(key)) return null;

  const tries = [];
  // 刻子：用 r 张真实 i + (3-r) 张金牌，r 至少1（保证消费真实牌，完备性见下）
  for (let r = Math.min(3, counts[i]); r >= Math.max(1, 3 - wild); r--) {
    tries.push({ kind: 'triplet', faces: [i, i, i], gold: 3 - r, use: [[i, r]] });
  }
  // 顺子：包含真实 i 的顺子，另两张可真实可金牌补
  if (i < 27) {
    const suit = suitOf(i), rank = rankOf(i);
    for (let sRank = Math.max(1, rank - 2); sRank <= Math.min(7, rank); sRank++) {
      const s = suit * 9 + (sRank - 1);
      const pos = [s, s + 1, s + 2];
      const others = pos.filter(p => p !== i);
      // 枚举另两张中哪些用金牌补（先少用金牌）
      const masks = [0, 1, 2, 3].sort((a, b) =>
        ((a & 1) + (a >> 1)) - ((b & 1) + (b >> 1)));
      for (const mask of masks) {
        let goldNeed = 0; const use = [[i, 1]]; let ok = true;
        others.forEach((p, idx) => {
          if (mask & (1 << idx)) goldNeed++;
          else if (counts[p] > 0) use.push([p, 1]);
          else ok = false;
        });
        if (ok && goldNeed <= wild) {
          tries.push({ kind: 'sequence', faces: pos.slice(), gold: goldNeed, use });
        }
      }
    }
  }
  // 先试少用金牌的方案，分解更自然
  tries.sort((a, b) => a.gold - b.gold);
  for (const t of tries) {
    for (const [f, n] of t.use) counts[f] -= n;
    const rest = solveMelds(counts, wild - t.gold, memo);
    for (const [f, n] of t.use) counts[f] += n;
    if (rest) return [{ kind: t.kind, faces: t.faces, gold: t.gold }, ...rest];
  }
  memo.add(key);
  return null;
}

function solveNormal(countsIn, wild, meldsNeeded) {
  const counts = countsIn.slice();
  // 将牌候选：真实牌面（可金牌补一张）或两张金牌
  const pairTries = [];
  for (let f = 0; f < FACE_COUNT; f++) {
    if (counts[f] === 0) continue;
    for (let r = Math.min(2, counts[f]); r >= Math.max(1, 2 - wild); r--) {
      pairTries.push({ face: f, useReal: r, gold: 2 - r });
    }
  }
  if (wild >= 2) pairTries.push({ face: -1, useReal: 0, gold: 2 });
  pairTries.sort((a, b) => a.gold - b.gold);
  for (const p of pairTries) {
    if (p.face >= 0) counts[p.face] -= p.useReal;
    const melds = solveMelds(counts, wild - p.gold, new Set());
    if (p.face >= 0) counts[p.face] += p.useReal;
    if (melds && melds.length === meldsNeeded) {
      return { pair: { face: p.face, gold: p.gold }, melds };
    }
  }
  return null;
}

// faces: 暗手牌牌面数组（不含固定组合）；meldCount: 已固定组合数；goldFace: 本局金牌牌面
export function checkWin(faces, meldCount, goldFace) {
  const meldsNeeded = 4 - meldCount;
  if (meldsNeeded < 0) return null;
  // 七对
  if (meldCount === 0 && faces.length === 14) {
    const c = countsOf(faces);
    if (c.every(n => n % 2 === 0)) {
      const pairs = [];
      for (let f = 0; f < FACE_COUNT; f++) for (let k = 0; k < c[f] / 2; k++) pairs.push(f);
      if (pairs.length === 7) {
        return { type: 'sevenPairs', pairs, melds: [], pair: null, goldUsed: 0, baiMapped: 0 };
      }
    }
  }
  // 普通胡
  if (faces.length !== 3 * meldsNeeded + 2) return null;
  const counts = countsOf(faces);
  const gold = counts[goldFace];       // 手牌中实体金牌（指示牌已移出，最多3张）
  counts[goldFace] = 0;
  const baiCount = goldFace === BAI ? 0 : counts[BAI];
  // 白板映射张数 k 从少到多尝试；每张白板只选一种用途
  for (let k = 0; k <= baiCount; k++) {
    const c2 = counts.slice();
    if (k > 0) { c2[BAI] -= k; c2[goldFace] += k; }
    const sol = solveNormal(c2, gold, meldsNeeded);
    if (sol) {
      const goldUsed = sol.pair.gold + sol.melds.reduce((s, m) => s + m.gold, 0);
      return { type: 'normal', melds: sol.melds, pair: sol.pair, goldUsed, baiMapped: k };
    }
  }
  return null;
}

// 听牌：13张（或相应张数）时，摸到哪些牌面可胡
export function waitingFaces(faces, meldCount, goldFace) {
  const out = [];
  for (let f = 0; f < FACE_COUNT; f++) {
    if (checkWin([...faces, f], meldCount, goldFace)) out.push(f);
  }
  return out;
}

export function describeWin(win, goldFace) {
  if (!win) return '';
  if (win.type === 'sevenPairs') {
    return '七对：' + win.pairs.map(f => faceName(f) + '对').join('、');
  }
  const parts = win.melds.map(m => {
    const names = m.faces.map(f => f < 0 ? '金' : faceName(f)).join('');
    return (m.kind === 'triplet' ? '刻' : '顺') + '[' + names + ']' + (m.gold ? `(金补${m.gold})` : '');
  });
  const pairName = win.pair.face < 0 ? '金金' : faceName(win.pair.face) + faceName(win.pair.face);
  parts.push('将[' + pairName + ']' + (win.pair.gold ? `(金补${win.pair.gold})` : ''));
  if (win.baiMapped) parts.push(`白板映射${faceName(goldFace)}×${win.baiMapped}`);
  return '普通胡：' + parts.join(' ');
}
