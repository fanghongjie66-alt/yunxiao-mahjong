// 云霄麻将联机服务器（零依赖 Node：HTTP + SSE 实时推送）
// 服务器统一管理牌局：洗牌/发牌/摸牌/胡牌验证全部走现有规则引擎；
// 每位玩家只收到自己的手牌，其他玩家只有张数（防作弊）。
// 运行：node server/server.mjs [端口]  然后浏览器打开 http://服务器地址:端口/
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { MahjongGame } from '../js/engine.js';

const PORT = process.argv[2] || process.env.PORT || 8788;
const rooms = new Map();       // code -> room
const matchQueue = [];         // 快速匹配等待者 {name, resolve}
const token = () => randomBytes(16).toString('hex');
const roomCode = () => { let c; do { c = String(100000 + Math.floor(Math.random() * 900000)); } while (rooms.has(c)); return c; };

function makeRoom(hostName) {
  const code = roomCode();
  const room = { code, players: [null, null, null, null], game: null, started: false,
    claimDecisions: null, claimTimer: null, lastEvent: null, eventSeq: 0 };
  rooms.set(code, room);
  return room;
}
function seatPlayer(room, name) {
  const seat = room.players.findIndex(p => !p);
  if (seat < 0) return null;
  const player = { name: name || `玩家${seat + 1}`, token: token(), ready: false, connected: false, res: null };
  room.players[seat] = player;
  return { seat, player };
}
function viewFor(room, seat) {
  const g = room.game;
  const base = {
    code: room.code, seat, started: room.started,
    players: room.players.map(p => p ? { name: p.name, ready: p.ready, connected: p.connected } : null),
    event: room.lastEvent, eventSeq: room.eventSeq,
  };
  if (!g) return base;
  const tile = id => { const t = g.tileById.get(id); return { id: t.id, face: t.face }; };
  return {
    ...base,
    handNumber: g.handNumber, dealer: g.dealer, current: g.current, phase: g.phase,
    goldFace: g.goldFace, dice: g.dice, scores: g.scores, drawable: g.drawableCount(),
    pending: g.pending ? { from: g.pending.from, face: g.pending.face } : null,
    afterClaim: !!g.afterClaim,
    myHand: g.players[seat].hand.map(tile),
    lastDrawnId: g.current === seat ? g.lastDrawnId : -1,
    seats: g.players.map((pl, p) => ({
      handCount: pl.hand.length,
      discards: pl.discards.map(id => g.tileById.get(id).face),
      melds: pl.melds.map(m => ({ kind: m.kind, faces: m.faces })),
    })),
    legal: g.legalSelf(seat) ? { hu: !!g.legalSelf(seat).hu, angang: g.legalSelf(seat).angang } : null,
    claim: (() => { const o = g.claimOptions(seat); return o && (o.hu || o.kong || o.pong || o.chi.length)
      ? { hu: !!o.hu, kong: o.kong, pong: o.pong, chi: o.chi.map(c => c.faces) } : null; })(),
    result: g.phase === 'handEnd' ? g.result : null,
    winnerHand: g.phase === 'handEnd' && g.result && g.result.winner !== undefined
      ? g.players[g.result.winner].hand.map(id => g.tileById.get(id).face) : null,
    log: g.log.slice(-6),
  };
}
function broadcast(room, event) {
  if (event) { room.lastEvent = event; room.eventSeq++; }
  room.players.forEach((p, seat) => {
    if (p && p.res) p.res.write(`data: ${JSON.stringify(viewFor(room, seat))}\n\n`);
  });
}
function maybeResolveClaims(room) {
  const g = room.game;
  if (!g || g.phase !== 'claim') return;
  const need = [0, 1, 2, 3].filter(p => {
    const o = g.claimOptions(p);
    return o && (o.hu || o.kong || o.pong || o.chi.length);
  });
  if (!need.length) { finishClaims(room, {}); return; }
  if (!room.claimDecisions) {
    room.claimDecisions = {};
    room.claimTimer = setTimeout(() => finishClaims(room, room.claimDecisions), 20000); // 20秒未操作自动过
  }
  if (need.every(p => room.claimDecisions[p])) finishClaims(room, room.claimDecisions);
}
function finishClaims(room, decisions) {
  clearTimeout(room.claimTimer);
  room.claimDecisions = null;
  const res = room.game.resolveClaims(decisions);
  const ev = res && res.type === 'discardHu' ? { type: 'hu', seat: res.winner }
    : res && ['chi', 'pong', 'kongDraw'].includes(res.type)
      ? { type: res.type === 'kongDraw' ? 'kong' : res.type, seat: res.player } : null;
  broadcast(room, ev);
  maybeResolveClaims(room);
}
function auth(room, seat, tok) {
  const p = room && room.players[seat];
  return p && p.token === tok ? p : null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST' }); return res.end(); }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    const file = new URL('../dist/yunxiao-mahjong.html', import.meta.url);
    if (existsSync(file)) { res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }); return res.end(readFileSync(file)); }
    return send(404, { error: '先运行 node build-single.mjs 生成游戏文件' });
  }
  let body = {};
  if (req.method === 'POST') {
    const chunks = []; for await (const c of req) chunks.push(c);
    try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch {}
  }
  try {
    if (url.pathname === '/api/create') {
      const room = makeRoom(body.name);
      const { seat, player } = seatPlayer(room, body.name);
      return send(200, { code: room.code, seat, token: player.token });
    }
    if (url.pathname === '/api/join') {
      const room = rooms.get(String(body.code || ''));
      if (!room) return send(404, { error: '房间不存在' });
      if (room.started) return send(409, { error: '房间已经开始，不能加入' });
      const s = seatPlayer(room, body.name);
      if (!s) return send(409, { error: '房间已满（4人）' });
      broadcast(room);
      return send(200, { code: room.code, seat: s.seat, token: s.player.token });
    }
    if (url.pathname === '/api/match') { // 快速匹配：凑满4人自动开房
      return await new Promise(resolve => {
        const entry = { name: body.name, resolve };
        matchQueue.push(entry);
        setTimeout(() => {
          const i = matchQueue.indexOf(entry);
          if (i >= 0) { matchQueue.splice(i, 1); resolve(send(408, { error: '匹配超时，请重试或创建房间' })); }
        }, 60000);
        if (matchQueue.length >= 4) {
          const four = matchQueue.splice(0, 4);
          const room = makeRoom();
          four.forEach(e => {
            const s = seatPlayer(room, e.name);
            room.players[s.seat].ready = true;
            e.resolve(send(200, { code: room.code, seat: s.seat, token: s.player.token, matched: true }));
          });
        }
      });
    }
    if (url.pathname === '/api/events') { // SSE 实时推送 + 断线重连（凭token恢复座位）
      const room = rooms.get(url.searchParams.get('code'));
      const seat = +url.searchParams.get('seat');
      const player = auth(room, seat, url.searchParams.get('token'));
      if (!player) return send(403, { error: '身份验证失败' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
        Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      player.res = res; player.connected = true;
      res.write(`data: ${JSON.stringify(viewFor(room, seat))}\n\n`);
      broadcast(room);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); player.connected = false; player.res = null; broadcast(room); });
      return;
    }
    // 以下操作全部经服务器验证
    const room = rooms.get(String(body.code || ''));
    const player = auth(room, body.seat, body.token);
    if (!player) return send(403, { error: '身份验证失败' });
    const seat = body.seat, g = room.game;
    switch (url.pathname) {
      case '/api/ready':
        player.ready = !!body.ready; broadcast(room); return send(200, { ok: true });
      case '/api/start': {
        if (seat !== 0) return send(403, { error: '只有房主可以开始' });
        if (room.players.some(p => !p)) return send(409, { error: '未满4人' });
        if (room.players.some(p => !p.ready)) return send(409, { error: '还有玩家未准备' });
        room.game = new MahjongGame({});
        room.game.startHand();
        room.started = true;
        broadcast(room, { type: 'start' });
        return send(200, { ok: true });
      }
      case '/api/next': {
        if (!g || g.phase !== 'handEnd') return send(409, { error: '本局未结束' });
        if (seat !== 0) return send(403, { error: '只有房主可以开始下一局' });
        g.nextHand(); broadcast(room, { type: 'start' });
        return send(200, { ok: true });
      }
      case '/api/discard': {
        const pending = g.discard(seat, body.tileId); // 引擎验证回合与手牌
        broadcast(room, { type: 'discard', seat, face: pending.face });
        maybeResolveClaims(room);
        return send(200, { ok: true });
      }
      case '/api/hu':
        g.declareSelfHu(seat); broadcast(room, { type: 'selfHu', seat });
        return send(200, { ok: true });
      case '/api/angang':
        g.declareAngang(seat, body.face); broadcast(room, { type: 'angang', seat });
        return send(200, { ok: true });
      case '/api/claim': {
        if (!g || g.phase !== 'claim') return send(409, { error: '当前不能声明' });
        if (!room.claimDecisions) room.claimDecisions = {};
        room.claimDecisions[seat] = { action: body.action, chiIndex: body.chiIndex || 0 };
        maybeResolveClaims(room);
        return send(200, { ok: true });
      }
      default: return send(404, { error: '未知接口' });
    }
  } catch (e) { return send(400, { error: e.message }); }
});
server.listen(PORT, () => console.log(`云霄麻将联机服务器已启动: http://localhost:${PORT}/`));
