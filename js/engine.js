// 对局引擎：牌墙/双骰定金/发牌/吃碰杠胡/流局/计分/庄家轮换
// 纯逻辑，不依赖 DOM；UI 与整局模拟测试共用同一引擎。
import { DEFAULT_CONFIG } from './config.js';
import { BAI, buildTiles, shuffle, countsOf, faceName, suitOf, rankOf } from './tiles.js';
import { checkWin } from './win.js';

export class MahjongGame {
  constructor(config = {}, rng = Math.random) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.rng = rng;
    this.scores = [0, 0, 0, 0];
    this.dealer = null;      // 第一局随机
    this.handNumber = 0;
    this.phase = 'idle';     // discard | claim | handEnd
    this.log = [];
  }

  next(p) { return (p + 1) % 4; }        // 下家
  distance(from, p) { return (p - from + 4) % 4; } // 下家方向距离 1..3

  // ---------- 开局：双骰定金 + 发牌 ----------
  startHand() {
    const cfg = this.config;
    if (this.dealer === null) this.dealer = Math.floor(this.rng() * 4);
    this.handNumber++;
    this.tiles = buildTiles();                       // 136张实体牌
    this.tileById = new Map(this.tiles.map(t => [t.id, t]));
    const shuffled = shuffle(this.tiles, this.rng);

    // 牌墙：4面 × 17墩 × 上下2张。座位0=南(真人) 1=下家(右) 2=对家 3=上家(左)，面与座位对应
    const stacks = []; // {side, index, top, bottom}
    let ptr = 0;
    for (let side = 0; side < 4; side++) {
      for (let j = 0; j < 17; j++) {
        stacks.push({ side, index: j, top: shuffled[ptr++], bottom: shuffled[ptr++] });
      }
    }
    // 双骰
    this.dice = [1 + Math.floor(this.rng() * 6), 1 + Math.floor(this.rng() * 6)];
    const sum = this.dice[0] + this.dice[1];
    // 数墩：从庄家对应方向的牌墙开始，按配置方向与起点排成数墩顺序（独立模块，不拿点数当数组下标）
    const ordered = this.orderedStacks(stacks);
    const targetIdx = cfg.diceCountMode === 'skip' ? sum : sum - 1;
    const target = ordered[targetIdx % ordered.length];
    this.wallInfo = { dealerSide: this.dealer, diceSum: sum, targetSide: target.side, targetIndex: target.index };
    // 取目标墩最上面一张作金牌指示牌，移出牌墙展示，不再参与发牌/摸牌/补牌
    this.indicator = target.top;
    this.indicator.zone = 'indicator';
    this.goldFace = this.indicator.face;

    // 剩余135张的摸牌顺序：目标墩之后依次绕墙，每墩先上后下
    const order = [];
    for (let k = 1; k <= ordered.length; k++) {
      const st = ordered[(targetIdx + k) % ordered.length];
      if (st === target) {
        if (cfg.indicatorStackBottom === 'next') order.push(st.bottom);
        continue;
      }
      order.push(st.top, st.bottom);
    }
    if (cfg.indicatorStackBottom === 'tail') order.push(target.bottom);
    this.wall = order; // 135
    // 最后14张完全保留
    this.front = 0;
    this.tail = this.wall.length - cfg.reservedTail - 1; // 最后一个可摸位置
    for (let i = this.tail + 1; i < this.wall.length; i++) this.wall[i].zone = 'reserved';

    // 发牌：每人连续4张 × 三轮 =12，庄家再补1张=14
    this.players = [0, 1, 2, 3].map(() => ({ hand: [], melds: [], discards: [] }));
    const step = cfg.dealDirection === 'next' ? 1 : 3;
    let p = this.dealer;
    for (let round = 0; round < 3; round++) {
      for (let k = 0; k < 4; k++) {
        for (let n = 0; n < 4; n++) this.giveTile(p, this.drawFromFront());
        p = (p + step) % 4;
      }
    }
    // 三轮后每家再补1张（13张），庄家再补1张（14张）——与规格最终张数一致
    p = this.dealer;
    for (let k = 0; k < 4; k++) { this.giveTile(p, this.drawFromFront()); p = (p + step) % 4; }
    this.lastDrawnId = this.giveTile(this.dealer, this.drawFromFront()).id;
    this.current = this.dealer;
    this.phase = 'discard';
    this.pending = null;
    this.result = null;
    this.afterClaim = false;
    this.turnCount = 0;
    this.addLog(`第${this.handNumber}局开始，庄家${this.dealer}号位，骰子${this.dice[0]}+${this.dice[1]}=${sum}，金牌指示${faceName(this.goldFace)}，本局金牌为${faceName(this.goldFace)}（3张）`);
    return this;
  }

  orderedStacks(stacks) {
    const cfg = this.config;
    const sideStep = cfg.wallCountDirection === 'next' ? 1 : 3;
    const out = [];
    let side = this.dealer;
    for (let s = 0; s < 4; s++) {
      const sideStacks = stacks.filter(st => st.side === side)
        .sort((a, b) => cfg.wallStackStart === 'right' ? a.index - b.index : b.index - a.index);
      out.push(...sideStacks);
      side = (side + sideStep) % 4;
    }
    return out;
  }

  drawableCount() { return Math.max(0, this.tail - this.front + 1); }
  drawFromFront() {
    if (this.front > this.tail) return null;
    return this.wall[this.front++];
  }
  drawFromTail() { // 杠牌补牌：牌墙尾部，但不碰最后14张保留区
    if (this.tail < this.front) return null;
    return this.wall[this.tail--];
  }
  giveTile(p, tile) {
    tile.zone = 'hand'; tile.owner = p;
    this.players[p].hand.push(tile.id);
    return tile;
  }

  handFaces(p) { return this.players[p].hand.map(id => this.tileById.get(id).face); }
  meldCount(p) { return this.players[p].melds.length; }
  isGoldTile(tile) { return tile.face === this.goldFace; }
  addLog(msg) { this.log.push(msg); if (this.log.length > 200) this.log.shift(); }

  // ---------- 自摸阶段合法操作 ----------
  legalSelf(p) {
    if (this.phase !== 'discard' || this.current !== p) return null;
    const faces = this.handFaces(p);
    const win = checkWin(faces, this.meldCount(p), this.goldFace);
    const counts = countsOf(faces);
    const angang = [];
    for (let f = 0; f < 34; f++) {
      if (counts[f] === 4) { // 四张相同真实牌面；金牌万能不能凑杠（且实体金最多3张）
        if (this.config.kongInsufficient === 'forbidKong' && this.drawableCount() === 0) continue;
        angang.push(f);
      }
    }
    return { hu: win, angang, canDiscard: true };
  }

  declareSelfHu(p) {
    const legal = this.legalSelf(p);
    if (!legal || !legal.hu) throw new Error('当前不能自摸胡牌');
    return this.settle(p, 'self', -1, legal.hu);
  }

  declareAngang(p, face) {
    const legal = this.legalSelf(p);
    if (!legal || !legal.angang.includes(face)) throw new Error('当前不能暗杠');
    const ids = this.players[p].hand.filter(id => this.tileById.get(id).face === face);
    this.players[p].hand = this.players[p].hand.filter(id => !ids.includes(id));
    const meld = { kind: 'angang', faces: [face, face, face, face], tileIds: ids, from: -1 };
    ids.forEach(id => { const t = this.tileById.get(id); t.zone = 'angang'; t.owner = p; });
    this.players[p].melds.push(meld);
    this.addLog(`${p}号位暗杠${faceName(face)}`);
    return this.afterKong(p);
  }

  // 杠后从牌墙尾部补摸；补牌后可胡/可再杠/正常出牌
  afterKong(p) {
    const tile = this.drawFromTail();
    if (!tile) return this.drawGame('杠牌补牌时可摸牌不足');
    this.giveTile(p, tile);
    this.lastDrawnId = tile.id;
    this.current = p;
    this.phase = 'discard';
    this.afterClaim = false;
    return { type: 'kongDraw', player: p, tileId: tile.id };
  }

  // ---------- 出牌与声明（吃/碰/杠/胡） ----------
  discard(p, tileId) {
    if (this.phase !== 'discard' || this.current !== p) throw new Error('还没轮到该玩家出牌');
    const hand = this.players[p].hand;
    const idx = hand.indexOf(tileId);
    if (idx < 0) throw new Error('手牌中没有这张牌');
    hand.splice(idx, 1);
    const tile = this.tileById.get(tileId);
    tile.zone = 'discard'; tile.owner = p; // 打出的金牌失去万能能力，按真实牌面被吃碰杠胡
    this.players[p].discards.push(tileId);
    this.lastDrawnId = -1;
    this.turnCount++;
    this.pending = { from: p, tileId, face: tile.face };
    this.phase = 'claim';
    this.addLog(`${p}号位打出${faceName(tile.face)}${tile.face === this.goldFace ? '（金牌）' : ''}`);
    return this.pending;
  }

  // 某玩家对当前弃牌可做的声明。金牌万能不能凑吃碰杠；白板映射范围按配置。
  claimOptions(p) {
    if (this.phase !== 'claim' || !this.pending || p === this.pending.from) return null;
    const { from, face } = this.pending;
    const faces = this.handFaces(p);
    const counts = countsOf(faces);
    const opts = { hu: null, kong: false, pong: false, chi: [] };
    opts.hu = checkWin([...faces, face], this.meldCount(p), this.goldFace);
    const baiCanMap = this.config.baiMappingScope === 'huAndMeld' && face === this.goldFace && face !== BAI;
    const realCount = counts[face] + (baiCanMap ? counts[BAI] : 0);
    if (realCount >= 3) opts.kong = true;   // 明杠：手里三张相同真实牌面
    if (realCount >= 2) opts.pong = true;   // 碰：手里两张相同真实牌面
    if (p === this.next(from) && face < 27) { // 吃：只有下家，合法顺子
      const suit = suitOf(face), rank = rankOf(face);
      for (let sRank = Math.max(1, rank - 2); sRank <= Math.min(7, rank); sRank++) {
        const seq = [suit * 9 + sRank - 1, suit * 9 + sRank, suit * 9 + sRank + 1];
        const need = seq.filter(f => f !== face);
        // need 两张须在手牌中以真实牌面存在（白板映射按配置）
        const used = [];
        let ok = true;
        const pool = this.players[p].hand.slice();
        for (const nf of need) {
          let id = pool.find(id2 => this.tileById.get(id2).face === nf);
          if (id === undefined && this.config.baiMappingScope === 'huAndMeld' && nf === this.goldFace && nf !== BAI) {
            id = pool.find(id2 => this.tileById.get(id2).face === BAI);
          }
          if (id === undefined) { ok = false; break; }
          used.push(id); pool.splice(pool.indexOf(id), 1);
        }
        if (ok) opts.chi.push({ faces: seq, tileIds: used });
      }
    }
    if (this.config.kongInsufficient === 'forbidKong' && this.drawableCount() === 0) opts.kong = false;
    opts.any = !!(opts.hu || opts.kong || opts.pong || opts.chi.length);
    return opts;
  }

  // decisions: {player: {action:'hu'|'kong'|'pong'|'chi'|'pass', chiIndex}}
  // 优先级：胡 > 明杠 > 碰 > 吃；多人胡取下家方向最近者，只一人胡。
  resolveClaims(decisions) {
    if (this.phase !== 'claim') throw new Error('当前没有待处理的弃牌');
    const { from, tileId, face } = this.pending;
    const want = action => [0, 1, 2, 3].filter(p =>
      p !== from && decisions[p] && decisions[p].action === action &&
      this.claimOptions(p) && this.claimOptions(p)[action === 'chi' ? 'chi' : action] &&
      (action !== 'chi' || this.claimOptions(p).chi.length));
    const byDistance = arr => arr.sort((a, b) => this.distance(from, a) - this.distance(from, b));
    const pickCompetition = arr => this.config.kongPongCompetition === 'nearest'
      ? byDistance(arr)[0] : byDistance(arr)[arr.length - 1];

    const huPlayers = byDistance(want('hu'));
    if (huPlayers.length) {
      const winner = huPlayers[0];
      const win = this.claimOptions(winner).hu;
      // 胡牌者获得这张牌进入手牌展示
      this.players[from].discards.pop();
      this.giveTile(winner, this.tileById.get(tileId));
      this.pending = null;
      return this.settle(winner, 'discard', from, win);
    }
    for (const action of ['kong', 'pong']) {
      const cands = want(action);
      if (cands.length) {
        const p = pickCompetition(cands);
        return this.applyMeldClaim(p, action);
      }
    }
    const chiCands = want('chi');
    if (chiCands.length) {
      const p = chiCands[0]; // 只有下家能吃，至多一人
      return this.applyMeldClaim(p, 'chi', decisions[p].chiIndex || 0);
    }
    // 无人声明：下家摸牌
    this.pending = null;
    return this.advanceTurn();
  }

  applyMeldClaim(p, action, chiIndex = 0) {
    const { from, tileId, face } = this.pending;
    const opts = this.claimOptions(p);
    let handIds, meldFaces;
    if (action === 'chi') {
      const chi = opts.chi[Math.min(chiIndex, opts.chi.length - 1)];
      handIds = chi.tileIds; meldFaces = chi.faces;
    } else {
      const need = action === 'kong' ? 3 : 2;
      const real = this.players[p].hand.filter(id => this.tileById.get(id).face === face);
      handIds = real.slice(0, need);
      if (handIds.length < need && this.config.baiMappingScope === 'huAndMeld') {
        const bais = this.players[p].hand.filter(id => this.tileById.get(id).face === BAI);
        handIds = handIds.concat(bais.slice(0, need - handIds.length));
      }
      meldFaces = new Array(need + 1).fill(face);
    }
    this.players[p].hand = this.players[p].hand.filter(id => !handIds.includes(id));
    this.players[from].discards.pop(); // 弃牌被拿走
    const tileIds = [...handIds, tileId];
    const kind = action === 'chi' ? 'chi' : action === 'pong' ? 'pong' : 'minggang';
    tileIds.forEach(id => { const t = this.tileById.get(id); t.zone = kind; t.owner = p; });
    this.players[p].melds.push({ kind, faces: meldFaces, tileIds, from, claimedTileId: tileId });
    this.pending = null;
    this.current = p;
    this.addLog(`${p}号位${kind === 'chi' ? '吃' : kind === 'pong' ? '碰' : '明杠'}${faceName(face)}`);
    if (action === 'kong') return this.afterKong(p);
    // 吃/碰后不摸牌，直接进入出牌阶段（legalSelf 会验胡，吃碰后可直接胡）
    this.phase = 'discard';
    this.afterClaim = true;
    this.lastDrawnId = -1;
    return { type: action, player: p };
  }

  advanceTurn() {
    // current 在出牌后仍是出牌者，下家摸牌
    const np = this.next(this.current);
    const tile = this.drawFromFront();
    if (!tile) return this.drawGame('牌墙可摸区域摸完');
    this.giveTile(np, tile);
    this.current = np;
    this.lastDrawnId = tile.id;
    this.phase = 'discard';
    this.afterClaim = false;
    return { type: 'draw', player: np, tileId: tile.id };
  }

  // ---------- 结算 ----------
  settle(winner, type, discarder, win) {
    // 点炮：点炮者2分，另两家各1分，胡者+4；自摸：三家各2分，胡者+6。零和。
    const deltas = [0, 0, 0, 0];
    if (type === 'self') {
      for (let p = 0; p < 4; p++) if (p !== winner) deltas[p] = -2;
      deltas[winner] = 6;
    } else {
      for (let p = 0; p < 4; p++) if (p !== winner) deltas[p] = p === discarder ? -2 : -1;
      deltas[winner] = 4;
    }
    deltas.forEach((d, p) => this.scores[p] += d);
    this.phase = 'handEnd';
    this.result = {
      type: type === 'self' ? 'selfHu' : 'discardHu',
      winner, discarder, win, deltas,
      nextDealer: winner, // 胡牌者下局做庄
    };
    this.addLog(`${winner}号位${type === 'self' ? '自摸' : '点炮'}胡牌（${win.type === 'sevenPairs' ? '七对' : '普通胡'}），得分变化${deltas.join('/')}`);
    return this.result;
  }

  drawGame(reason) {
    this.phase = 'handEnd';
    this.result = { type: 'draw', reason, deltas: [0, 0, 0, 0], nextDealer: this.dealer }; // 流局原庄继续
    this.addLog(`流局：${reason}，庄家继续做庄`);
    return this.result;
  }

  nextHand() {
    if (this.phase !== 'handEnd') throw new Error('本局未结束');
    this.dealer = this.result.nextDealer;
    return this.startHand();
  }

  // AI/提示只能看的公开信息（不含其他玩家隐藏手牌）
  publicView(p) {
    return {
      me: p,
      handFaces: this.handFaces(p),
      handIds: this.players[p].hand.slice(),
      myMelds: this.players[p].melds,
      goldFace: this.goldFace,
      indicatorFace: this.indicator.face,
      dealer: this.dealer,
      scores: this.scores.slice(),
      discards: this.players.map(pl => pl.discards.map(id => this.tileById.get(id).face)),
      melds: this.players.map(pl => pl.melds.map(m => ({ kind: m.kind, faces: m.faces.slice() }))),
      handCounts: this.players.map(pl => pl.hand.length),
      drawable: this.drawableCount(),
    };
  }

  // 全局自检：136张唯一、区域一致、牌面每种≤4、指示牌不在牌墙、手牌张数合法
  validate() {
    const errors = [];
    if (this.tiles.length !== 136) errors.push('实体牌总数不是136');
    const ids = new Set(this.tiles.map(t => t.id));
    if (ids.size !== 136) errors.push('实体牌ID不唯一');
    const faceCounts = countsOf(this.tiles.map(t => t.face));
    if (faceCounts.some(n => n > 4)) errors.push('某牌面超过4张');
    const seen = new Map();
    const mark = (id, where) => {
      if (seen.has(id)) errors.push(`牌${id}同时出现在${seen.get(id)}与${where}`);
      seen.set(id, where);
    };
    mark(this.indicator.id, 'indicator');
    this.players.forEach((pl, p) => {
      pl.hand.forEach(id => mark(id, `hand${p}`));
      pl.discards.forEach(id => mark(id, `discard${p}`));
      pl.melds.forEach(m => m.tileIds.forEach(id => mark(id, `meld${p}`)));
    });
    for (let i = this.front; i <= this.tail; i++) mark(this.wall[i].id, 'wallDrawable');
    // tail 与保留区之间是已被杠牌补摸取走的位置，不再属于牌墙
    for (let i = this.wall.length - this.config.reservedTail; i < this.wall.length; i++) {
      mark(this.wall[i].id, 'reserved');
      if (this.wall[i].zone !== 'reserved') errors.push('保留区牌zone不正确');
    }
    if (seen.size !== 136) errors.push(`区域内牌数${seen.size}≠136`);
    const goldInPlay = this.tiles.filter(t => t.face === this.goldFace && t.id !== this.indicator.id).length;
    if (goldInPlay !== 3) errors.push(`实体金牌应为3张，实际${goldInPlay}`);
    return errors;
  }
}
