// UIManager + GameManager（界面流程）+ SoundManager + StatisticsManager
import { MahjongGame } from './engine.js';
import { aiChooseDiscard, aiSelfAction, aiClaim, hintFor } from './ai.js';
import { CONFIG_LABELS, DEFAULT_CONFIG } from './config.js';
import { BAI, faceName, faceShort, rankOf, suitOf } from './tiles.js';
import { describeWin } from './win.js';
import { tileHTML, backHTML } from './tile-view.js';
import { VoiceManager } from './voice.js';

const $ = sel => document.querySelector(sel);
const app = $('#app');
const NAMES = ['你', '电脑·下家', '电脑·对家', '电脑·上家'];
const WINDS = ['东', '南', '西', '北'];

// ---------- 设置与战绩（localStorage） ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('yunxiao-mj-' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('yunxiao-mj-' + k, JSON.stringify(v)); } catch {} },
};
let settings = { difficulty: 'normal', speed: 650, sound: true, voice: true, voiceVol: 1, sfxVol: 0.9, ...store.get('settings', {}) };
const voiceMgr = new VoiceManager(() => settings);
let voiceSeq = 0; const vkey = (kind) => `${game ? game.handNumber : 0}-${kind}-${++voiceSeq}`;
let ruleConfig = { ...DEFAULT_CONFIG, ...store.get('ruleConfig', {}) };
let stats = store.get('stats', { hands: 0, wins: 0, selfHu: 0, discardHu: 0, dianpao: 0, draws: 0, seven: 0, totalScore: 0 });

// ---------- SoundManager（Web Audio 程序音效，可开关，不影响逻辑） ----------
let audioCtx = null;
function beep(freq, dur = 0.09, type = 'sine', gain = 0.12, when = 0) {
  if (!settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime + when;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain * (settings.sfxVol ?? 0.9), t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + dur);
  } catch {}
}
const sfx = {
  click: () => beep(660, 0.05, 'triangle', 0.06),
  dice: () => { for (let i = 0; i < 6; i++) beep(180 + Math.random() * 220, 0.05, 'square', 0.05, i * 0.09); },
  draw: () => beep(520, 0.06, 'triangle', 0.07),
  discard: () => { beep(240, 0.07, 'square', 0.09); beep(1200, 0.04, 'triangle', 0.05); },
  claim: () => { beep(784, 0.12, 'triangle', 0.12); beep(1046, 0.16, 'triangle', 0.12, 0.1); },
  hu: () => [523, 659, 784, 1046, 1318].forEach((f, i) => beep(f, 0.22, 'triangle', 0.13, i * 0.13)),
  lose: () => [392, 330, 262].forEach((f, i) => beep(f, 0.2, 'sine', 0.1, i * 0.15)),
};

// ---------- 游戏状态 ----------
let game = null;
let selectedId = -1, suggestedId = -1, hintText = '';
let bannerText = '', rolling = false, dealing = false, toastMsg = '';
let humanWaiter = null;   // {resolve, kind:'discard'|'claim'}
let runToken = 0;
let statsRecordedFor = -1;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function seatWind(p) { return WINDS[(p - game.dealer + 4) % 4]; }
function isGoldFace(face) { return game && face === game.goldFace; }

function meldsHTML(p) {
  const label = { chi: '吃', pong: '碰', minggang: '明杠', angang: '暗杠' };
  return game.players[p].melds.map(m =>
    `<div class="meld"><span class="mlabel">${label[m.kind]}</span>${m.faces.map(f => tileHTML(f, { size: 'mini', gold: isGoldFace(f) })).join('')}</div>`
  ).join('');
}
function poolHTML(p) {
  const discards = game.players[p].discards;
  return discards.map((id, i) => {
    const t = game.tileById.get(id);
    const last = game.pending && game.pending.tileId === id;
    return tileHTML(t.face, { size: 'small', gold: isGoldFace(t.face), cls: last ? 'lastdiscard' : '' });
  }).join('');
}
function playerHTML(p, posCls) {
  const pl = game.players[p];
  const turn = game.phase !== 'handEnd' && game.current === p && game.phase === 'discard';
  const backs = p === 0 ? '' :
    `<div class="backs ${posCls === 'p-left' || posCls === 'p-right' ? 'vert' : ''}">${backHTML('mini').repeat(Math.min(pl.hand.length, 14))}</div>`;
  return `<div class="player ${posCls} ${turn ? 'turn' : ''}">
    <div class="pinfo"><span class="avatar">${NAMES[p].slice(-1)}</span><span>${NAMES[p]}·${seatWind(p)}</span>${p === game.dealer ? '<span class="badge">庄</span>' : ''}
    <span class="score">${game.scores[p] >= 0 ? '+' : ''}${game.scores[p]}分</span><span>${pl.hand.length}张</span></div>
    ${backs}<div class="melds">${meldsHTML(p)}</div></div>`;
}

function actionBarHTML() {
  if (!game) return '';
  let btns = '', status = '';
  if (rolling) status = '掷骰定金中…';
  else if (game.phase === 'handEnd') status = '本局结束';
  else if (game.phase === 'discard' && game.current === 0) {
    const legal = game.legalSelf(0);
    status = legal.hu ? '<b>可以胡牌！</b>' : (game.afterClaim ? '吃/碰后请出牌' : '轮到你出牌，点选一张牌');
    if (legal.hu) btns += '<button class="actbtn hu" data-act="hu">胡</button>';
    legal.angang.forEach(f => btns += `<button class="actbtn" data-act="angang" data-face="${f}">暗杠${faceShort(f)}</button>`);
    btns += `<button class="actbtn" data-act="discard" ${selectedId < 0 ? 'disabled' : ''}>出牌</button>`;
    btns += '<button class="actbtn pass" data-act="hint">提示</button>';
  } else if (game.phase === 'claim') {
    const opts = game.claimOptions(0);
    const from = game.pending.from;
    status = `${NAMES[from]}打出 <b>${faceName(game.pending.face)}</b>`;
    if (opts && opts.any && humanWaiter?.kind === 'claim') {
      if (opts.hu) btns += '<button class="actbtn hu" data-act="claim-hu">胡</button>';
      if (opts.kong) btns += '<button class="actbtn" data-act="claim-kong">明杠</button>';
      if (opts.pong) btns += '<button class="actbtn" data-act="claim-pong">碰</button>';
      opts.chi.forEach((c, i) => btns += `<button class="actbtn" data-act="claim-chi" data-idx="${i}">吃 ${c.faces.map(faceShort).join('')}</button>`);
      btns += '<button class="actbtn pass" data-act="claim-pass">过</button>';
    }
  } else {
    status = `${NAMES[game.current]} 行动中…`;
  }
  if (hintText) status += `　<span style="color:#4dd0e1">${hintText}</span>`;
  return `<div class="status">${status}</div>${btns}`;
}

function render() {
  if (!game) { renderMenu(); return; }
  const prevPos = new Map();
  try {
    document.querySelectorAll('.hand [data-tile-id]').forEach(el => {
      const r = el.getBoundingClientRect();
      prevPos.set(el.dataset.tileId, r.left);
    });
  } catch {}
  const humanHand = game.players[0].hand
    .map(id => game.tileById.get(id))
    .sort((a, b) => a.face - b.face || a.id - b.id);
  // 摸到的牌放最右
  const drawnIdx = humanHand.findIndex(t => t.id === game.lastDrawnId);
  let drawn = null;
  if (drawnIdx >= 0 && game.current === 0 && game.phase === 'discard') drawn = humanHand.splice(drawnIdx, 1)[0];
  const handTiles = [...humanHand, ...(drawn ? [drawn] : [])];
  const diceHTML = game.dice.map(d => `<div class="die ${rolling ? 'rolling' : ''}">${rolling ? 1 + Math.floor(Math.random() * 6) : d}</div>`).join('');
  app.innerHTML = `
  <div class="rotatehint">请将手机横过来体验云霄麻将</div>
  <div class="topbar">
    <span class="title">云霄麻将</span>
    <span class="info">第${game.handNumber}局 · 庄家 ${NAMES[game.dealer]} · 剩余可摸 ${game.drawableCount()} 张 · 难度 ${{ easy: '简单', normal: '普通', hard: '困难' }[settings.difficulty]}</span>
    <button data-act="menu">主菜单</button>
    <button class="hide-m" data-act="rules">规则</button>
    <button class="hide-m" data-act="gallery">牌面图鉴</button>
    <button data-act="settings">设置</button>
    <button class="hide-m" data-act="stats">战绩</button>
    <button data-act="sound" class="${settings.sound ? 'on' : ''}">音效${settings.sound ? '开' : '关'}</button>
    <button class="hide-m" data-act="selfcheck">自检</button>
  </div>
  <div class="table">
    <div class="log">${game.log.slice(-6).map(l => `<div>${l.replace(/^[0-3]号位/, m => NAMES[+m[0]])}</div>`).join('')}</div>
    ${playerHTML(2, 'p-top')}
    ${playerHTML(3, 'p-left')}
    ${playerHTML(1, 'p-right')}
    ${playerHTML(0, 'p-bottom')}
    <div class="pool pool-top">${poolHTML(2)}</div>
    <div class="pool pool-left">${poolHTML(3)}</div>
    <div class="pool pool-right">${poolHTML(1)}</div>
    <div class="pool pool-bottom">${poolHTML(0)}</div>
    <div class="center">
      <div class="row"><div class="dice">${diceHTML}</div>
        <div class="${dealing ? 'flip' : ''}">${rolling ? backHTML('small') : tileHTML(game.goldFace, { size: 'small', gold: true })}</div></div>
      <div class="goldlabel">${rolling ? '双骰定金…' : `金牌：${faceName(game.goldFace)}（指示牌）`}</div>
      <div class="wallinfo">牌墙可摸 ${game.drawableCount()} 张 · 保留 ${game.config.reservedTail} 张</div>
    </div>
    ${bannerText ? `<div class="banner">${bannerText}</div>` : ''}
  </div>
  <div class="handbar">
    <div class="actionrow">${actionBarHTML()}</div>
    <div class="hand">${rolling ? '' : handTiles.map((t, i) => tileHTML(t.face, {
      id: t.id, gold: isGoldFace(t.face),
      style: dealing ? `animation-delay:${i * 45}ms` : '',
      cls: [t.id === selectedId ? 'selected' : '', t.id === suggestedId ? 'suggested' : '',
            drawn && t.id === drawn.id ? 'drawn just-drawn' : '', dealing ? 'deal' : ''].join(' '),
    })).join('')}</div>
  </div>
  ${toastMsg ? `<div class="toast">${toastMsg}</div>` : ''}
  <div id="modal"></div>`;
  // FLIP补位：剩余手牌从旧位置平滑滑到新位置（约150ms），不整体跳动
  if (prevPos.size && !dealing) {
    try {
      document.querySelectorAll('.hand [data-tile-id]').forEach(el => {
        const oldLeft = prevPos.get(el.dataset.tileId);
        if (oldLeft === undefined) return;
        const dx = oldLeft - el.getBoundingClientRect().left;
        if (!dx) return;
        const sel = el.classList.contains('selected');
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${sel ? -15 : 0}px)`;
        requestAnimationFrame(() => {
          el.style.transition = 'transform .15s ease';
          el.style.transform = sel ? 'translateY(-15px)' : '';
          setTimeout(() => { el.style.transition = ''; el.style.transform = ''; }, 170);
        });
      });
    } catch {}
  }
}
function toast(msg, ms = 2600) {
  document.querySelectorAll('.toast').forEach(el => el.remove());
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}
async function banner(text, ms = 750) {
  bannerText = text; render();
  await sleep(ms);
  bannerText = '';
}

// ---------- 主菜单与弹窗 ----------
function renderMenu() {
  app.innerHTML = `<div class="overlay" style="position:relative;flex:1;background:transparent">
    <div class="panel">
      <h1>云霄麻将</h1>
      <div class="sub">V1.0 · 四人麻将 · 双骰定金 · 金牌万能 · 白板映射<br>你与三名电脑AI对局，横屏体验最佳</div>
      <button class="menubtn" data-act="start">单机模式（电脑对战）</button>
      <button class="menubtn" data-act="online-create">创建房间（真人联机）</button>
      <button class="menubtn alt" data-act="online-join">加入房间</button>
      <button class="menubtn alt" data-act="online-match">快速匹配</button>
      <button class="menubtn alt" data-act="rules">游戏规则</button>
      <button class="menubtn alt" data-act="gallery">牌面图鉴</button>
      <button class="menubtn alt" data-act="stats">战绩记录</button>
      <button class="menubtn alt" data-act="settings">设置</button>
    </div></div><div id="modal"></div>`;
}
function showModal(html) {
  const m = $('#modal');
  if (m) m.innerHTML = `<div class="overlay"><div class="panel">${html}</div></div>`;
}
function closeModal() { const m = $('#modal'); if (m) m.innerHTML = ''; }


function galleryHTML() {
  const row = (label, faces) => `<p style="margin:12px 0 5px"><b>${label}</b></p>
    <div style="display:flex;gap:7px;flex-wrap:wrap">${faces.map(f =>
      `<div style="text-align:center">${tileHTML(f, { size: 'small' })}<div style="font-size:11px;margin-top:3px">${faceName(f)}</div></div>`).join('')}</div>`;
  const handDemo = [0, 1, 2, 10, 11, 12, 19, 20, 21, 27, 31, 32, 33, 4];
  return `<h2>牌面图鉴 · 实体牌模型</h2>
  ${row('万子 一万至九万', [0,1,2,3,4,5,6,7,8])}
  ${row('筒子 一筒至九筒', [18,19,20,21,22,23,24,25,26])}
  ${row('条子 一条至九条', [9,10,11,12,13,14,15,16,17])}
  ${row('字牌 东南西北中发白', [27,28,29,30,31,32,33])}
  <p style="margin:14px 0 5px"><b>正面 / 背面 / 立体厚度与倒角</b></p>
  <div style="display:flex;gap:26px;align-items:flex-end;padding:8px 4px">
    ${tileHTML(31, { size: 'large' })}${backHTML('large')}
    <div style="transform:perspective(520px) rotateY(-26deg) rotateX(7deg)">${tileHTML(8, { size: 'large', gold: true })}</div>
  </div>
  <p style="margin:14px 0 5px"><b>玩家手牌排列</b></p>
  <div style="display:flex;gap:4px;flex-wrap:wrap;padding:8px 2px">${handDemo.map(f => tileHTML(f, { size: 'small', gold: f === 4 })).join('')}</div>
  <p style="margin:14px 0 5px"><b>牌墙排列（双层墩）</b></p>
  <div style="padding:8px 2px">
    <div style="display:flex;gap:3px">${backHTML('small').repeat(12)}</div>
    <div style="display:flex;gap:3px;margin-top:-30px;margin-left:5px;opacity:.96">${backHTML('small').repeat(12)}</div>
  </div>
  <button class="menubtn" data-act="close-modal">关闭</button>`;
}
function rulesHTML() {
  return `<h2>云霄麻将规则</h2>
  <p><b>牌库</b>：136张无花牌（万/条/筒各36，东南西北中发白各4）。</p>
  <p><b>双骰定金</b>：每局按庄家方向掷双骰数墩，取目标墩上层牌为金牌指示牌并移出展示；同牌面另外3张为本局实体金牌。</p>
  <p><b>金牌</b>：手牌中可代替任意牌面参与普通胡牌，不能万能凑七对；可按真实牌面打出/碰/杠，打出或进入固定组合后失去万能能力；不能用万能能力凑吃碰杠。</p>
  <p><b>白板</b>：共4张。普通胡牌时可作普通白板，或映射为金牌牌面（二选一）；七对只能按原始牌面，四张白板可拆两个对子；可打出/碰/杠，本身不能组成顺子。</p>
  <p><b>发牌</b>：每人连续4张×三轮，再各补1张，庄家再补1张（庄14、闲13）。第一局庄家随机；胡者下局做庄，流局原庄继续。</p>
  <p><b>吃碰杠</b>：只有下家可吃；任意一家可碰；只允许明杠与暗杠，不允许补杠；杠后从牌墙尾部补摸。优先级：胡＞明杠＞碰＞吃；多人可胡时下家方向最近者胡，每局至多一人胡。吃/碰/杠补牌后满足胡牌条件可直接胡。</p>
  <p><b>胡牌</b>：普通胡4组面子+1对将；或七对（7组对子，四张相同可拆两对，有固定组合不能七对）。</p>
  <p><b>流局</b>：牌墙最后14张完全保留，正常摸牌与杠牌补牌都不能使用；可摸区域不足时流局。</p>
  <p><b>计分</b>：点炮胡——点炮者付2分、另两家各1分、胡者得4分；自摸——三家各付2分、胡者得6分。金牌/白板映射/七对/庄家均不额外加分，四家零和。</p>
  <p>标注<span class="unconf">未确认</span>的规则（发牌方向、数墩细节等）在「设置」中为独立配置项，默认值只是暂定，可修改，下一局生效。</p>
  <button class="menubtn" data-act="close-modal">知道了</button>`;
}
function statsHTML() {
  const rate = stats.hands ? (stats.wins / stats.hands * 100).toFixed(1) : '0.0';
  return `<h2>战绩记录（真人玩家）</h2>
  <table>
    <tr><td>总局数</td><td>${stats.hands}</td><td>胡牌</td><td>${stats.wins}（${rate}%）</td></tr>
    <tr><td>自摸</td><td>${stats.selfHu}</td><td>点炮胡</td><td>${stats.discardHu}</td></tr>
    <tr><td>七对胡</td><td>${stats.seven}</td><td>放炮</td><td>${stats.dianpao}</td></tr>
    <tr><td>流局</td><td>${stats.draws}</td><td>累计得分</td><td>${stats.totalScore}</td></tr>
  </table>
  <button class="menubtn alt" data-act="reset-stats">清空战绩</button>
  <button class="menubtn" data-act="close-modal">关闭</button>`;
}
function settingsHTML() {
  const cfgRows = Object.entries(CONFIG_LABELS).map(([key, meta]) => `
    <div class="cfgrow"><label>${meta.label}<span class="unconf">未确认·可配置</span></label>
    <select data-cfg="${key}">${Object.entries(meta.options).map(([v, label]) =>
      `<option value="${v}" ${ruleConfig[key] === v ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`).join('');
  return `<h2>设置</h2>
  <div class="cfgrow"><label>AI难度</label>
    <select data-setting="difficulty">
      <option value="easy" ${settings.difficulty === 'easy' ? 'selected' : ''}>简单</option>
      <option value="normal" ${settings.difficulty === 'normal' ? 'selected' : ''}>普通</option>
      <option value="hard" ${settings.difficulty === 'hard' ? 'selected' : ''}>困难</option>
    </select></div>
  <div class="cfgrow"><label>AI行动速度</label>
    <select data-setting="speed">
      <option value="950" ${settings.speed === 950 ? 'selected' : ''}>慢</option>
      <option value="650" ${settings.speed === 650 ? 'selected' : ''}>中</option>
      <option value="350" ${settings.speed === 350 ? 'selected' : ''}>快</option>
    </select></div>
  <div class="cfgrow"><label>音效</label>
    <select data-setting="sound">
      <option value="on" ${settings.sound ? 'selected' : ''}>开</option>
      <option value="off" ${!settings.sound ? 'selected' : ''}>关</option>
    </select></div>
  <div class="cfgrow"><label>语音播报</label>
    <select data-setting="voice">
      <option value="on" ${settings.voice ? 'selected' : ''}>开</option>
      <option value="off" ${!settings.voice ? 'selected' : ''}>关</option>
    </select></div>
  <div class="cfgrow"><label>语音音量</label>
    <input type="range" min="0" max="100" value="${Math.round((settings.voiceVol ?? 1) * 100)}" data-vol="voiceVol"></div>
  <div class="cfgrow"><label>麻将音效音量</label>
    <input type="range" min="0" max="100" value="${Math.round((settings.sfxVol ?? 0.9) * 100)}" data-vol="sfxVol"></div>
  <button class="menubtn alt" data-act="voice-test">测试语音（一万、九筒、六条、东风、红中、吃、碰、杠、胡了、自摸）</button>
  <h2 style="margin-top:18px">规则配置</h2>
  ${cfgRows}
  <p style="font-size:13px;opacity:.85">规则配置修改后下一局生效；已确认规则不可修改。</p>
  <button class="menubtn alt" data-act="restart-match">重新开始对局（清零分数）</button>
  <button class="menubtn" data-act="close-modal">完成</button>`;
}
function settlementHTML() {
  const r = game.result;
  let head, body = '';
  if (r.type === 'draw') {
    head = '流局';
    body = `<p style="text-align:center">${r.reason}，最后14张保留未动。<br>庄家 ${NAMES[game.dealer]} 继续做庄。</p>`;
  } else {
    const self = r.type === 'selfHu';
    head = `${NAMES[r.winner]} ${self ? '自摸' : '点炮'}胡牌！`;
    const hand = game.players[r.winner].hand.map(id => game.tileById.get(id)).sort((a, b) => a.face - b.face);
    body = `<div class="settlerow">${hand.map(t => tileHTML(t.face, { size: 'small', gold: isGoldFace(t.face) })).join('')}</div>
      ${game.players[r.winner].melds.length ? `<div class="settlerow">${meldsHTML(r.winner)}</div>` : ''}
      <div class="decomp">${describeWin(r.win, game.goldFace)}<br>
      ${self ? '自摸：三家各付2分' : `点炮：${NAMES[r.discarder]}付2分，另两家各1分`} · 下局庄家：${NAMES[r.nextDealer]}</div>`;
  }
  const rows = [0, 1, 2, 3].map(p => `<tr><td>${NAMES[p]}${p === game.dealer ? '（庄）' : ''}</td>
    <td class="${r.deltas[p] > 0 ? 'pos' : r.deltas[p] < 0 ? 'neg' : ''}">${r.deltas[p] > 0 ? '+' : ''}${r.deltas[p]}</td>
    <td>总分 ${game.scores[p]}</td></tr>`).join('');
  return `<h2 style="text-align:center">${head}</h2>${body}
    <table><tr><th>玩家</th><th>本局</th><th>累计</th></tr>${rows}</table>
    <button class="menubtn" data-act="next-hand">开始下一局</button>
    <button class="menubtn alt" data-act="menu">返回主菜单</button>`;
}

// ---------- 对局流程（GameManager） ----------
async function startMatch() {
  runToken++;
  game = new MahjongGame(ruleConfig);
  statsRecordedFor = -1;
  await startHandAnimated(runToken);
}
async function startHandAnimated(token) {
  selectedId = -1; suggestedId = -1; hintText = ''; bannerText = '';
  game.config = { ...ruleConfig };
  if (game.handNumber === 0) game.startHand(); // 首局在此开
  rolling = true; dealing = false; render(); sfx.dice();
  const rollTimer = setInterval(() => { if (rolling && token === runToken) render(); }, 130);
  await sleep(750); clearInterval(rollTimer);
  if (token !== runToken) return;
  rolling = false; dealing = true; render(); sfx.claim();
  await sleep(850);
  if (token !== runToken) return;
  dealing = false; render();
  runLoop(token);
}
async function nextHand() {
  const token = ++runToken;
  closeModal();
  game.config = { ...ruleConfig };
  game.nextHand();
  await startHandAnimated(token);
}
function waitHuman(kind) {
  return new Promise(resolve => { humanWaiter = { resolve, kind }; render(); });
}
function resolveHuman(value) {
  if (humanWaiter) { const w = humanWaiter; humanWaiter = null; w.resolve(value); }
}
async function runLoop(token) {
  while (token === runToken && game.phase !== 'handEnd') {
    if (game.phase === 'discard') {
      const p = game.current;
      if (p === 0) {
        render();
        await waitHuman('discard'); // 出牌/胡/暗杠由按钮处理，处理后 resolve
      } else {
        await sleep(settings.speed);
        if (token !== runToken) return;
        const view = game.publicView(p);
        const legal = game.legalSelf(p);
        const act = aiSelfAction(view, legal, settings.difficulty);
        if (act.action === 'hu') { game.declareSelfHu(p); sfx.hu(); voiceMgr.speakAction('selfHu', vkey('selfhu'+p)); await banner('胡'); }
        else if (act.action === 'angang') {
          game.declareAngang(p, act.face); sfx.claim(); voiceMgr.speakAction('angang', vkey('angang'+p)); render(); await banner('暗杠', 600);
        } else {
          const tileId = aiChooseDiscard(view, settings.difficulty);
          game.discard(p, tileId); sfx.discard(); voiceMgr.speakTile(game.tileById.get(tileId).face, vkey('discard'+p+'-'+tileId)); render();
          await sleep(Math.min(380, settings.speed * 0.6));
        }
        render();
      }
    } else if (game.phase === 'claim') {
      const humanOpts = game.claimOptions(0);
      let humanDecision = { action: 'pass' };
      if (humanOpts && humanOpts.any) {
        render();
        humanDecision = await waitHuman('claim');
        if (token !== runToken) return;
      } else {
        await sleep(Math.min(420, settings.speed * 0.65));
        if (token !== runToken) return;
      }
      const decisions = { 0: humanDecision };
      for (let p = 1; p < 4; p++) {
        if (p === game.pending.from) continue;
        decisions[p] = aiClaim(game.publicView(p), game.claimOptions(p), game.pending.face, settings.difficulty);
      }
      const before = game.pending.from;
      const res = game.resolveClaims(decisions);
      selectedId = -1; suggestedId = -1; hintText = '';
      if (res && res.type && ['chi', 'pong', 'kongDraw'].includes(res.type)) {
        sfx.claim(); voiceMgr.speakAction(res.type === 'kongDraw' ? 'kong' : res.type, vkey('claim'+res.type)); render();
        await banner(res.type === 'chi' ? '吃' : res.type === 'pong' ? '碰' : '杠', 650);
      } else if (res && (res.type === 'discardHu')) {
        sfx.hu(); voiceMgr.speakAction('hu', vkey('discardhu')); render(); await banner('胡', 800);
      } else if (res && res.type === 'draw') {
        sfx.draw();
      }
      render();
    }
  }
  if (token !== runToken) return;
  finishHand();
}
function finishHand() {
  render();
  if (statsRecordedFor !== game.handNumber) {
    statsRecordedFor = game.handNumber;
    const r = game.result;
    stats.hands++;
    if (r.type === 'draw') { stats.draws++; voiceMgr.speakAction('draw', vkey('draw')); }
    else {
      if (r.winner === 0) {
        stats.wins++;
        if (r.type === 'selfHu') stats.selfHu++; else stats.discardHu++;
        if (r.win.type === 'sevenPairs') stats.seven++;
      }
      if (r.discarder === 0) stats.dianpao++;
    }
    stats.totalScore += r.deltas[0];
    store.set('stats', stats);
    if (r.type !== 'draw' && r.winner !== 0) sfx.lose();
  }
  showModal(settlementHTML());
}

// ---------- 交互 ----------
app.addEventListener('click', async e => {
  if (Date.now() < suppressClickUntil) return;
  const tileEl = e.target.closest('[data-tile-id]');
  if (online.active && tileEl && tileEl.dataset.online) {
    const id = +tileEl.dataset.tileId;
    if (online.selected === id) { online.selected = -1; await onlinePost('/api/discard', { tileId: id }); }
    else { online.selected = id; renderOnline(); }
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (tileEl && game && game.phase === 'discard' && game.current === 0 && humanWaiter?.kind === 'discard') {
    const id = +tileEl.dataset.tileId;
    sfx.click();
    if (selectedId === id) { doHumanDiscard(id); return; }
    selectedId = id; suggestedId = -1;
    const t = game.tileById.get(id);
    hintText = isGoldFace(t.face) ? '这是金牌，打出后失去万能能力' : '';
    render(); return;
  }
  if (!btn) return;
  const act = btn.dataset.act;
  sfx.click();
  switch (act) {
    case 'start': await startMatch(); break;
    case 'online-create': await onlineCreate(); break;
    case 'online-join': onlineJoinPrompt(); break;
    case 'online-match': await onlineMatch(); break;
    case 'online-ready': await onlinePost('/api/ready', { ready: !(online.view.players[online.seat]||{}).ready }); break;
    case 'online-start': await onlinePost('/api/start', {}); break;
    case 'online-next': await onlinePost('/api/next', {}); break;
    case 'online-copy': navigator.clipboard && navigator.clipboard.writeText(online.code); toast('房间号已复制：' + online.code); break;
    case 'online-copy-link': navigator.clipboard && navigator.clipboard.writeText(location.origin + location.pathname + '?room=' + online.code); toast('邀请链接已复制'); break;
    case 'online-leave': onlineLeave(); break;
    case 'online-discard': if (online.selected >= 0) { const id = online.selected; online.selected = -1; await onlinePost('/api/discard', { tileId: id }); } break;
    case 'online-hu': await onlinePost('/api/hu', {}); break;
    case 'online-angang': await onlinePost('/api/angang', { face: +btn.dataset.face }); break;
    case 'online-claim': await onlinePost('/api/claim', { action: btn.dataset.claim, chiIndex: +(btn.dataset.idx||0) }); break;
    case 'menu': runToken++; humanWaiter = null; game = null; renderMenu(); break;
    case 'rules': if (!game) renderMenu(); showModal(rulesHTML()); break;
    case 'gallery': if (!game) renderMenu(); showModal(galleryHTML()); break;
    case 'stats': if (!game) renderMenu(); showModal(statsHTML()); break;
    case 'settings': if (!game) renderMenu(); showModal(settingsHTML()); break;
    case 'close-modal': closeModal(); if (game) render(); break;
    case 'reset-stats':
      stats = { hands: 0, wins: 0, selfHu: 0, discardHu: 0, dianpao: 0, draws: 0, seven: 0, totalScore: 0 };
      store.set('stats', stats); showModal(statsHTML()); break;
    case 'restart-match': closeModal(); await startMatch(); break;
    case 'voice-test': voiceMgr.test(); break;
    case 'sound':
      settings.sound = !settings.sound; store.set('settings', settings); render(); break;
    case 'selfcheck': {
      const errs = game.validate();
      toast(errs.length ? '自检发现问题：' + errs.join('；')
        : `自检通过：136张实体牌唯一，区域无重复，实体金牌3张，保留${game.config.reservedTail}张，可摸${game.drawableCount()}张`);
      break;
    }
    case 'next-hand': await nextHand(); break;
    case 'hu':
      game.declareSelfHu(0); sfx.hu(); voiceMgr.speakAction('selfHu', vkey('selfhu0')); await banner('胡', 800); resolveHuman('hu'); break;
    case 'angang': {
      const face = +btn.dataset.face;
      game.declareAngang(0, face); sfx.claim(); voiceMgr.speakAction('angang', vkey('angang0')); render(); await banner('暗杠', 650);
      resolveHuman('angang'); break;
    }
    case 'discard': if (selectedId >= 0) doHumanDiscard(selectedId); break;
    case 'hint': {
      const view = game.publicView(0);
      const { waits } = hintFor(view);
      if (waits.length) {
        hintText = '听牌：' + waits.map(f => faceName(f) + (f === game.goldFace ? '(金)' : '')).join('、');
        suggestedId = -1;
      } else {
        suggestedId = aiChooseDiscard(view, 'hard');
        const t = game.tileById.get(suggestedId);
        hintText = `建议打 ${faceName(t.face)}`;
      }
      render(); break;
    }
    case 'claim-hu': resolveHuman({ action: 'hu' }); break;
    case 'claim-kong': resolveHuman({ action: 'kong' }); break;
    case 'claim-pong': resolveHuman({ action: 'pong' }); break;
    case 'claim-chi': resolveHuman({ action: 'chi', chiIndex: +btn.dataset.idx }); break;
    case 'claim-pass': resolveHuman({ action: 'pass' }); break;
  }
});
let discarding = false;
async function doHumanDiscard(id) {
  if (discarding) return;
  discarding = true;
  const face = game.tileById.get(id).face;
  // 第一步：只有被打出的牌飞向中央弃牌区，其他手牌保持不动
  try {
    const el = document.querySelector(`.hand [data-tile-id="${id}"]`);
    if (el && el.getBoundingClientRect) {
      const r = el.getBoundingClientRect();
      const clone = el.cloneNode(true);
      clone.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:60;pointer-events:none;transition:all .24s ease;margin:0`;
      document.body.appendChild(clone);
      el.style.visibility = 'hidden';
      requestAnimationFrame(() => {
        clone.style.left = (window.innerWidth / 2 - r.width * 0.28) + 'px';
        clone.style.top = (window.innerHeight * 0.58) + 'px';
        clone.style.transform = 'scale(.55)';
      });
      await sleep(250);
      clone.remove();
    }
  } catch {}
  // 第二步：落桌音效+牌名语音，提交出牌，手牌FLIP平滑补位
  game.discard(0, id);
  sfx.discard();
  voiceMgr.speakTile(face, vkey('discard0-' + id));
  selectedId = -1; suggestedId = -1; hintText = '';
  render();
  discarding = false;
  resolveHuman('discard');
}
app.addEventListener('input', e => {
  const vol = e.target.dataset.vol;
  if (vol) { settings[vol] = e.target.value / 100; store.set('settings', settings); }
});
app.addEventListener('change', e => {
  const cfg = e.target.dataset.cfg, set = e.target.dataset.setting;
  if (cfg) { ruleConfig[cfg] = e.target.value; store.set('ruleConfig', ruleConfig); toast('规则配置已保存，下一局生效'); }
  if (set === 'difficulty') settings.difficulty = e.target.value;
  if (set === 'speed') settings.speed = +e.target.value;
  if (set === 'sound') settings.sound = e.target.value === 'on';
  if (set === 'voice') settings.voice = e.target.value === 'on';
  if (set) { store.set('settings', settings); if (game) render(), showModal(settingsHTML()); }
});


// ---------- 手机横屏适配：竖屏提示 / 尝试锁定横屏 / 滑动选牌 / 防滚动缩放 ----------
let suppressClickUntil = 0;
function tryLandscape() {
  // Android Chrome 等支持全屏+方向锁定；iOS/微信不支持时静默失败，靠竖屏提示手动旋转，绝不锁死游戏
  try {
    const el = document.documentElement;
    const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}) : Promise.resolve();
    Promise.resolve(p).then(() => {
      try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch {}
    });
  } catch {}
}
try {
  const ov = document.createElement('div');
  ov.id = 'rotateOverlay';
  ov.innerHTML = `<div class="phone"></div><div class="rt">请将手机横过来<br>体验云霄麻将</div>
    <div class="rs">横屏牌面更大、操作更顺手。<br>如果系统不允许自动旋转，请手动把手机横过来。</div>
    <button id="rotateGo">横屏进入游戏</button>
    <button class="alt" id="rotateSkip">继续竖屏进入</button>`;
  document.body.appendChild(ov);
  const go = ov.querySelector ? ov.querySelector('#rotateGo') : null;
  const skip = ov.querySelector ? ov.querySelector('#rotateSkip') : null;
  if (go && go.addEventListener) go.addEventListener('click', () => { document.body.classList.add('portrait-ok'); tryLandscape(); });
  if (skip && skip.addEventListener) skip.addEventListener('click', () => document.body.classList.add('portrait-ok'));
} catch {}
try { document.addEventListener('gesturestart', e => e.preventDefault()); } catch {}
try { document.addEventListener('touchmove', e => { if (!e.target.closest || !e.target.closest('.panel')) e.preventDefault(); }, { passive: false }); } catch {}
// 手指滑动选牌：滑过哪张选哪张（只选不打），松手后的 click 被抑制，避免误出牌
let swipeId = null, swipeMoved = false;
function swipeSelect(id, isOnline) {
  document.querySelectorAll('.hand [data-tile-id]').forEach(el =>
    el.classList.toggle('selected', +el.dataset.tileId === id));
  if (isOnline) online.selected = id;
  else {
    selectedId = id; suggestedId = -1;
    const b = document.querySelector('[data-act="discard"]'); if (b) b.disabled = false;
  }
}
app.addEventListener('pointerdown', e => {
  const t = e.target.closest && e.target.closest('.hand [data-tile-id]');
  swipeId = t ? +t.dataset.tileId : null; swipeMoved = false;
});
app.addEventListener('pointermove', e => {
  if (swipeId === null || !e.isPrimary) return;
  const el = document.elementFromPoint ? document.elementFromPoint(e.clientX, e.clientY) : null;
  const t = el && el.closest ? el.closest('.hand [data-tile-id]') : null;
  if (!t) return;
  const id = +t.dataset.tileId;
  if (id === swipeId) return;
  const isOnline = !!t.dataset.online;
  if (isOnline) { if (!(online.view && online.view.phase === 'discard' && online.view.current === online.seat)) return; }
  else if (!(game && game.phase === 'discard' && game.current === 0 && humanWaiter?.kind === 'discard')) return;
  swipeId = id; swipeMoved = true; sfx.click();
  swipeSelect(id, isOnline);
});
app.addEventListener('pointerup', () => { if (swipeMoved) suppressClickUntil = Date.now() + 350; swipeId = null; swipeMoved = false; });
app.addEventListener('pointercancel', () => { swipeId = null; swipeMoved = false; });

renderMenu();

// ---------- 真人联机（服务器权威，SSE实时推送） ----------
const online = { active: false, code: '', seat: -1, token: '', view: null, es: null, selected: -1, lastSeq: -1 };
function onlineBase() {
  if (/^https?:$/.test(location.protocol)) return location.origin;
  return store.get('serverUrl', '');
}
async function onlineApi(path, body) {
  const base = onlineBase();
  if (!base) { toast('未连接联机服务器：请通过服务器地址打开游戏（部署说明见README）', 4000); throw new Error('no server'); }
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { toast(data.error || '请求失败'); throw new Error(data.error); }
  return data;
}
async function onlinePost(path, extra) {
  try { await onlineApi(path, { code: online.code, seat: online.seat, token: online.token, ...extra }); } catch {}
}
function onlineEnter(code, seat, tokenValue) {
  online.active = true; online.code = code; online.seat = seat; online.token = tokenValue; online.lastSeq = -1;
  store.set('onlineSession', { code, seat, token: tokenValue });
  const base = onlineBase();
  online.es = new EventSource(`${base}/api/events?code=${code}&seat=${seat}&token=${tokenValue}`);
  online.es.onmessage = ev => {
    online.view = JSON.parse(ev.data);
    const v = online.view;
    if (v.eventSeq !== online.lastSeq) {
      online.lastSeq = v.eventSeq;
      const e = v.event;
      if (e) {
        if (e.type === 'discard') { sfx.discard(); voiceMgr.speakTile(e.face, 'on' + v.eventSeq); }
        else if (e.type === 'selfHu') { sfx.hu(); voiceMgr.speakAction('selfHu', 'on' + v.eventSeq); }
        else if (e.type === 'hu') { sfx.hu(); voiceMgr.speakAction('hu', 'on' + v.eventSeq); }
        else if (['chi','pong','kong','angang'].includes(e.type)) { sfx.claim(); voiceMgr.speakAction(e.type, 'on' + v.eventSeq); }
      }
    }
    renderOnline();
  };
  online.es.onerror = () => toast('连接中断，正在自动重连…座位已保留', 3000);
}
async function onlineCreate() {
  const name = prompt('输入你的昵称', '玩家') || '玩家';
  try { const d = await onlineApi('/api/create', { name }); onlineEnter(d.code, d.seat, d.token); } catch {}
}
function onlineJoinPrompt() {
  const code = prompt('输入6位房间号');
  if (!code) return;
  const name = prompt('输入你的昵称', '玩家') || '玩家';
  onlineApi('/api/join', { code: code.trim(), name })
    .then(d => onlineEnter(d.code, d.seat, d.token)).catch(() => {});
}
async function onlineMatch() {
  const name = prompt('输入你的昵称', '玩家') || '玩家';
  toast('正在快速匹配真人玩家…', 5000);
  try { const d = await onlineApi('/api/match', { name }); onlineEnter(d.code, d.seat, d.token); } catch {}
}
function onlineLeave() {
  if (online.es) online.es.close();
  online.active = false; online.view = null;
  renderMenu();
}
function renderOnline() {
  const v = online.view;
  if (!v) { app.innerHTML = '<div class="panel"><h2>连接中…</h2></div>'; return; }
  const seatName = p => v.players[p] ? v.players[p].name : '空座位';
  if (!v.started) {
    app.innerHTML = `<div class="overlay" style="position:relative;flex:1;background:transparent"><div class="panel">
      <h1>房间 ${v.code}</h1>
      <div class="sub">${v.players.filter(Boolean).length}/4 人 · ${online.seat === 0 ? '你是房主' : '等待房主开始'}</div>
      ${[0,1,2,3].map(p => `<div class="cfgrow"><label>${p === online.seat ? '👤 ' : ''}${seatName(p)}${p === 0 ? '（房主）' : ''}</label>
        <span>${v.players[p] ? (v.players[p].ready ? '✅ 已准备' : '未准备') + (v.players[p].connected ? '' : ' · 断线') : '等待加入…'}</span></div>`).join('')}
      <button class="menubtn" data-act="online-ready">${v.players[online.seat] && v.players[online.seat].ready ? '取消准备' : '准备'}</button>
      ${online.seat === 0 ? '<button class="menubtn" data-act="online-start">开始游戏（四人准备后）</button>' : ''}
      <button class="menubtn alt" data-act="online-copy">复制房间号</button>
      <button class="menubtn alt" data-act="online-copy-link">复制邀请链接</button>
      <button class="menubtn alt" data-act="online-leave">离开房间</button>
    </div></div><div id="modal"></div>`;
    return;
  }
  const rel = p => (p - online.seat + 4) % 4;
  const posCls = ['p-bottom', 'p-right', 'p-top', 'p-left'];
  const poolCls = ['pool-bottom', 'pool-right', 'pool-top', 'pool-left'];
  const seatHTML = p => {
    const s2 = v.seats[p], r = rel(p);
    const backs = r === 0 ? '' : `<div class="backs ${r === 1 || r === 3 ? 'vert' : ''}">${backHTML('mini').repeat(Math.min(s2.handCount, 14))}</div>`;
    const melds = s2.melds.map(m => `<div class="meld">${m.faces.map(f => tileHTML(f, { size: 'mini', gold: f === v.goldFace })).join('')}</div>`).join('');
    return `<div class="player ${posCls[r]} ${p === v.current && v.phase !== 'handEnd' ? 'turn' : ''}">
      <div class="pinfo"><span class="avatar">${seatName(p).slice(0, 1)}</span><span>${seatName(p)}</span>${p === v.dealer ? '<span class="badge">庄</span>' : ''}
      <span class="score">${v.scores[p] >= 0 ? '+' : ''}${v.scores[p]}分</span><span>${s2.handCount}张</span>${v.players[p] && !v.players[p].connected ? '<span>断线</span>' : ''}</div>
      ${backs}<div class="melds">${melds}</div></div>
    <div class="pool ${poolCls[r]}">${s2.discards.map(f => tileHTML(f, { size: 'small', gold: f === v.goldFace })).join('')}</div>`;
  };
  const myTurn = v.phase === 'discard' && v.current === online.seat;
  let actions = '';
  if (v.phase === 'handEnd') {
    const r = v.result;
    actions = `<b>${r.type === 'draw' ? '流局' : seatName(r.winner) + (r.type === 'selfHu' ? ' 自摸胡牌' : ' 点炮胡牌')}</b>
      ${v.winnerHand ? '<div>' + v.winnerHand.map(f => tileHTML(f, { size: 'small' })).join('') + '</div>' : ''}
      ${online.seat === 0 ? '<button class="actbtn" data-act="online-next">开始下一局</button>' : '<span>等待房主开始下一局</span>'}`;
  } else if (v.claim) {
    if (v.claim.hu) actions += '<button class="actbtn hu" data-act="online-claim" data-claim="hu">胡</button>';
    if (v.claim.kong) actions += '<button class="actbtn" data-act="online-claim" data-claim="kong">明杠</button>';
    if (v.claim.pong) actions += '<button class="actbtn" data-act="online-claim" data-claim="pong">碰</button>';
    v.claim.chi.forEach((faces, i) => actions += `<button class="actbtn" data-act="online-claim" data-claim="chi" data-idx="${i}">吃 ${faces.map(faceShort).join('')}</button>`);
    actions += '<button class="actbtn pass" data-act="online-claim" data-claim="pass">过</button>';
  } else if (myTurn) {
    if (v.legal && v.legal.hu) actions += '<button class="actbtn hu" data-act="online-hu">自摸胡</button>';
    if (v.legal) v.legal.angang.forEach(f => actions += `<button class="actbtn" data-act="online-angang" data-face="${f}">暗杠${faceName(f)}</button>`);
    actions += `<span>轮到你出牌：点选或滑动选牌，再点一次打出</span><button class="actbtn" data-act="online-discard" ${online.selected < 0 ? 'disabled' : ''}>出牌</button>`;
  } else actions = `<span>等待 ${seatName(v.current)} 行动…</span>`;
  const hand = [...v.myHand].sort((a, b) => a.face - b.face || a.id - b.id);
  app.innerHTML = `
  <div class="topbar"><span class="title">云霄麻将 · 联机</span>
    <span class="info">房间 ${v.code} · 第${v.handNumber}局 · 庄家 ${seatName(v.dealer)} · 剩余可摸 ${v.drawable} 张</span>
    <button data-act="online-leave">离开</button></div>
  <div class="table">${[0,1,2,3].map(p => seatHTML(p)).join('')}
    <div class="center"><div class="row">${tileHTML(v.goldFace, { size: 'small', gold: true })}</div>
      <div class="goldlabel">金牌：${faceName(v.goldFace)}（指示牌）</div>
      <div class="wallinfo">牌墙可摸 ${v.drawable} 张</div></div>
  </div>
  <div class="handbar"><div class="actionrow">${actions}</div>
    <div class="hand">${hand.map(t => tileHTML(t.face, { id: t.id, gold: t.face === v.goldFace,
      cls: t.id === online.selected ? 'selected' : '' }).replace('data-tile-id', 'data-online="1" data-tile-id')).join('')}</div>
  </div><div id="modal"></div>`;
}
// 邀请链接 ?room=123456 自动提示加入；断线重连恢复座位
try {
  const roomParam = new URLSearchParams(location.search).get('room');
  const saved = store.get('onlineSession', null);
  if (roomParam) setTimeout(() => {
    const name = prompt(`加入房间 ${roomParam}，输入昵称`, '玩家') || '玩家';
    onlineApi('/api/join', { code: roomParam, name }).then(d => onlineEnter(d.code, d.seat, d.token)).catch(() => {});
  }, 300);
  else if (saved && onlineBase()) { /* 有未完成联机时由用户从菜单重新进入，避免误连 */ }
} catch {}
