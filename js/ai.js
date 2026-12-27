// 电脑AI：只根据自己的手牌、公开弃牌、公开固定组合与金牌信息决策，不读隐藏手牌。
// 难度：easy 简单 / normal 普通 / hard 困难
import { BAI, countsOf, suitOf, rankOf } from './tiles.js';
import { checkWin, waitingFaces } from './win.js';

// 手牌价值评估（启发式）：对子/刻子/搭子/顺子潜力，金牌与白板特殊价值
export function evaluateHand(faces, goldFace, meldCount = 0) {
  const counts = countsOf(faces);
  let score = 0;
  const gold = counts[goldFace];
  score += gold * 26;                       // 实体金牌万能，极高保留价值
  if (goldFace !== BAI) score += counts[BAI] * 11; // 白板可映射金牌面
  let pairs = 0;
  for (let f = 0; f < 34; f++) {
    if (f === goldFace) continue;
    const n = counts[f];
    if (n === 0) continue;
    if (n >= 2) { pairs++; score += 7 + (n - 2) * 6; }       // 对子/刻子/四张
    if (f >= 27) { if (n === 1) score -= 4; }                 // 孤张字牌
    else {
      const r = rankOf(f);
      if (n === 1 && (r === 1 || r === 9)) score -= 1.5;      // 孤张边张
      if (r <= 8 && counts[f + 1] > 0) score += 4.5;          // 两面/边搭
      if (r <= 7 && counts[f + 2] > 0) score += 2.5;          // 嵌搭
      if (r <= 7 && counts[f + 1] > 0 && counts[f + 2] > 0) score += 6; // 顺子
    }
  }
  if (meldCount === 0) score += Math.max(0, pairs - 2) * 3;   // 七对潜力
  return score;
}

function visibleCounts(view) {
  const c = new Array(34).fill(0);
  c[view.indicatorFace]++;
  view.discards.flat().forEach(f => c[f]++);
  view.melds.flat().forEach(m => m.faces.forEach(f => { if (f >= 0) c[f]++; }));
  return c;
}

// 选择出牌：返回 tileId
export function aiChooseDiscard(view, difficulty, rng = Math.random) {
  const faces = view.handFaces, goldFace = view.goldFace;
  const meldCount = view.myMelds.length;
  const vis = visibleCounts(view);
  const candidates = [];
  const seenFace = new Set();
  view.handIds.forEach((id, i) => {
    const f = faces[i];
    if (seenFace.has(f)) return;
    seenFace.add(f);
    const rest = faces.slice(); rest.splice(i, 1);
    let s = evaluateHand(rest, goldFace, meldCount);
    // 听牌奖励：打出后听牌大幅加分（真实胡牌算法验证）
    const waits = waitingFaces(rest, meldCount, goldFace);
    if (waits.length) {
      s += 40;
      if (difficulty === 'hard') {
        // 按公开信息估算剩余听牌张数
        const myCounts = countsOf(rest);
        s += waits.reduce((sum, w) => sum + Math.max(0, 4 - vis[w] - (myCounts[w] || 0)), 0) * 2;
      }
    }
    if (f === goldFace) s -= 200;                 // 几乎不打金牌
    if (difficulty === 'hard') {
      if (vis[f] >= 2) s += 2.5;                  // 已公开多张相对安全
      if (f >= 27 && vis[f] >= 1) s += 2;
    }
    candidates.push({ id, face: f, score: s });
  });
  candidates.sort((a, b) => b.score - a.score);
  if (difficulty === 'easy') {
    // 简单：常在前几名里随机，偶尔打错；仍不主动打金牌
    const pool = candidates.filter(c => c.face !== goldFace);
    const top = pool.slice(0, Math.min(5, pool.length));
    if (rng() < 0.45) return top[Math.floor(rng() * top.length)].id;
    return (pool[0] || candidates[0]).id;
  }
  if (difficulty === 'normal' && rng() < 0.12 && candidates.length > 2) {
    const pool = candidates.filter(c => c.face !== goldFace);
    return pool[Math.min(1, pool.length - 1)].id;
  }
  return candidates[0].id;
}

// 自摸阶段：返回 {action:'hu'|'angang'|'discard', face?}
export function aiSelfAction(view, legal, difficulty, rng = Math.random) {
  if (legal.hu) return { action: 'hu' };
  if (legal.angang.length) {
    // 七对型（对子多）不暗杠拆对
    const counts = countsOf(view.handFaces);
    const pairs = counts.filter(n => n >= 2).length;
    const sevenShape = view.myMelds.length === 0 && pairs >= 5;
    if (!sevenShape && (difficulty !== 'easy' || rng() < 0.7)) {
      return { action: 'angang', face: legal.angang[0] };
    }
  }
  return { action: 'discard' };
}

// 声明阶段：options 来自引擎 claimOptions；返回 {action, chiIndex?}
export function aiClaim(view, options, discardFace, difficulty, rng = Math.random) {
  if (!options || !options.any) return { action: 'pass' };
  if (options.hu) return { action: 'hu' };
  if (options.kong) return { action: 'kong' };
  const faces = view.handFaces, goldFace = view.goldFace;
  const meldCount = view.myMelds.length;
  const before = evaluateHand(faces, goldFace, meldCount);
  if (options.pong) {
    // 碰后手牌（去掉两张）+ 多一组固定组合的价值
    const rest = faces.slice();
    for (let k = 0; k < 2; k++) {
      let idx = rest.indexOf(discardFace);
      if (idx < 0) idx = rest.indexOf(BAI);
      if (idx >= 0) rest.splice(idx, 1);
    }
    const after = evaluateHand(rest, goldFace, meldCount + 1) + 14; // 固定刻子价值
    const valuable = discardFace >= 27 || discardFace === goldFace || discardFace === BAI;
    const threshold = difficulty === 'easy' ? -6 : difficulty === 'normal' ? 0 : 2;
    if (valuable || after >= before + threshold) {
      if (difficulty !== 'easy' || rng() < 0.8) return { action: 'pong' };
    }
  }
  if (options.chi.length) {
    let best = -1, bestScore = -Infinity;
    options.chi.forEach((chi, i) => {
      const rest = faces.slice();
      chi.faces.filter(f => f !== discardFace).forEach(f => {
        let idx = rest.indexOf(f);
        if (idx < 0) idx = rest.indexOf(BAI);
        if (idx >= 0) rest.splice(idx, 1);
      });
      const s = evaluateHand(rest, goldFace, meldCount + 1) + 12;
      if (s > bestScore) { bestScore = s; best = i; }
    });
    const threshold = difficulty === 'easy' ? -8 : difficulty === 'normal' ? 1 : 3;
    // 手里有金牌时更倾向门清等自摸，困难AI吃牌更克制
    const goldPenalty = difficulty === 'hard' && faces.includes(goldFace) ? 4 : 0;
    if (bestScore >= before + threshold + goldPenalty) {
      if (difficulty !== 'easy' || rng() < 0.7) return { action: 'chi', chiIndex: best };
    }
  }
  return { action: 'pass' };
}

// 给真人玩家的提示：听牌列表 + 建议出牌
export function hintFor(view) {
  const waits = view.handFaces.length % 3 === 1
    ? waitingFaces(view.handFaces, view.myMelds.length, view.goldFace) : [];
  return { waits };
}
export { checkWin };
