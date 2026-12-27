// Tile 组件：统一生成所有麻将牌（传统实体牌面，SVG矢量雕刻）
// 视觉标准：参考传统中国麻将牌——万子黑字红萬、筒子绿黑红圆环、
// 条子红绿竹节（一条为鸟、八条W/M形）、字牌東南西北中發白。
// 只负责视觉，不含任何牌局逻辑。face: 0-8万 9-17条 18-26筒 27-33东南西北中发白
import { BAI, faceName, rankOf, suitOf } from './tiles.js';

const NUM_WAN = ['一', '二', '三', '四', '伍', '六', '七', '八', '九']; // 参考图五作「伍」
const HONOR_CN = ['東', '南', '西', '北', '中', '發', '白'];
const SERIF = "'STKaiti','KaiTi','Noto Serif SC','Songti SC',serif";
const INK = '#1b1b1b', RED = '#b42318', GREEN = '#14663c', DARKGREEN = '#0b4d2a';

// 雕刻字：浅色偏移底 + 深色字面
function engravedText(text, x, y, size, color) {
  return `<text x="${x}" y="${y + 2}" font-size="${size}" font-family="${SERIF}" font-weight="900" text-anchor="middle" fill="rgba(255,255,255,.9)">${text}</text>`
    + `<text x="${x}" y="${y}" font-size="${size}" font-family="${SERIF}" font-weight="900" text-anchor="middle" fill="${color}">${text}</text>`;
}

// 一根竹子（实色填充，无渐变引用）：筒身 + 两道竹节 + 高光
function bamboo(cx, cy, w, h, color = GREEN, rotate = 0) {
  // 一根完整细长竹节：单轮廓、两端圆润、侧面微凸，表面刻两道竹节线（无串珠、无叠加）
  const dark = color === RED ? '#7c1d14' : DARKGREEN;
  const hw = w / 2, hh = h / 2;
  const d = `M${cx - hw * 0.72} ${cy - hh}`
    + `Q${cx} ${cy - hh - w * 0.22} ${cx + hw * 0.72} ${cy - hh}`
    + `Q${cx + hw} ${cy} ${cx + hw * 0.72} ${cy + hh}`
    + `Q${cx} ${cy + hh + w * 0.22} ${cx - hw * 0.72} ${cy + hh}`
    + `Q${cx - hw} ${cy} ${cx - hw * 0.72} ${cy - hh}Z`;
  const node = (ny) => `<path d="M${cx - hw * 0.88} ${ny} Q${cx} ${ny + h * 0.045} ${cx + hw * 0.88} ${ny}" fill="none" stroke="${dark}" stroke-width="2"/>`;
  return `<g class="bamboo" transform="rotate(${rotate} ${cx} ${cy})">`
    + `<path d="${d}" fill="${color}" stroke="${dark}" stroke-width="1.8"/>`
    + node(cy - h / 6) + node(cy + h / 6)
    + `<path d="M${cx - hw * 0.42} ${cy - hh * 0.82} Q${cx - hw * 0.55} ${cy} ${cx - hw * 0.42} ${cy + hh * 0.82}" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="${w * 0.16}" stroke-linecap="round"/>`
    + `</g>`;
}
// 条子布局与配色（按参考图）：[x,y,颜色]
const G = GREEN, R = RED;
const BAMBOO_LAYOUTS = {
  2: [[50, 40, G], [50, 100, G]],
  3: [[50, 34, R], [31, 94, G], [69, 94, G]],
  4: [[31, 42, G], [69, 42, G], [31, 98, G], [69, 98, G]],
  5: [[29, 38, G], [71, 38, G], [50, 70, R], [29, 102, G], [71, 102, G]],
  6: [[31, 32, G], [69, 32, G], [31, 70, G], [69, 70, G], [31, 108, G], [69, 108, G]],
  7: [[50, 24, R], [29, 60, G], [50, 60, G], [71, 60, G], [29, 98, G], [50, 98, G], [71, 98, G]],
  9: [[25, 34, G], [50, 34, R], [75, 34, G], [25, 70, G], [50, 70, R], [75, 70, G], [25, 106, G], [50, 106, R], [75, 106, G]],
};
function birdSVG() { // 一条：传统鸟图（幺鸡）
  return `<g class="bamboo bird" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linecap="round">
    <path d="M50 118 Q44 92 46 68 Q47 50 58 40" stroke="${GREEN}" stroke-width="4"/>
    <path d="M50 118 Q58 94 60 72" stroke="${GREEN}" stroke-width="3.4"/>
    <ellipse cx="50" cy="66" rx="17" ry="24" fill="#fdf6df" transform="rotate(-14 50 66)"/>
    <path d="M38 52 Q50 44 62 54 Q58 74 46 80 Q36 68 38 52Z" fill="${GREEN}"/>
    <circle cx="63" cy="36" r="11" fill="#fdf6df"/>
    <circle cx="66" cy="34" r="3.4" fill="${INK}"/>
    <path d="M73 36 L88 41 L73 46Z" fill="${RED}"/>
    <path d="M56 26 Q58 14 68 12 M62 25 Q68 15 76 16" stroke="${RED}" stroke-width="3"/>
    <path d="M42 88 Q30 104 20 108 M46 92 Q38 110 30 118" stroke="${INK}" stroke-width="2.6"/>
    <path d="M52 90 L50 108 M58 88 L60 106" stroke="${RED}" stroke-width="2.6"/>
  </g>`;
}
function tiaoSVG(rank) {
  if (rank === 1) return birdSVG();
  if (rank === 8) { // 八条：上下W/M波浪折线竹纹，边缘波浪凸起+白色内线（参考图特写）
    const pts = (arr) => arr.map(p => p.join(' ')).join(' L');
    const scallops = (arr) => {
      let out = '';
      for (let s = 0; s < arr.length - 1; s++) {
        const [x1, y1] = arr[s], [x2, y2] = arr[s + 1];
        const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(2, Math.round(len / 11));
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          out += `<circle cx="${(x1 + (x2 - x1) * t).toFixed(1)}" cy="${(y1 + (y2 - y1) * t).toFixed(1)}" r="8.6" fill="${DARKGREEN}"/>`;
        }
      }
      return out;
    };
    const wm = (arr) => `<g class="bamboo">${scallops(arr)}`
      + `<path d="M${pts(arr)}" fill="none" stroke="${DARKGREEN}" stroke-width="13" stroke-linejoin="round" stroke-linecap="round"/>`
      + `<path d="M${pts(arr)}" fill="none" stroke="#fffdf2" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/></g>`;
    return wm([[18, 24], [34, 56], [50, 34], [66, 56], [82, 24]])
         + wm([[18, 116], [34, 84], [50, 106], [66, 84], [82, 116]]);
  }
  const size = rank <= 3 ? [20, 60] : rank <= 6 ? [18, 46] : [15.5, 36];
  return BAMBOO_LAYOUTS[rank].map(([x, y, c]) => bamboo(x, y, size[0], size[1], c)).join('');
}

// 一个筒子：外环/内环/中心，传统绿黑红
function tongCircle(cx, cy, r, color) {
  return `<g class="tong">`
    + `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fdf6df" stroke="${color}" stroke-width="${r * 0.34}"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${r * 0.62}" fill="none" stroke="${color}" stroke-width="${r * 0.22}"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${r * 0.3}" fill="${color}"/>`
    + `</g>`;
}
const K = INK;
// 筒子布局与配色（按参考图）
const TONG_LAYOUTS = {
  2: [[50, 40, G], [50, 100, G]],
  3: [[29, 34, G], [50, 70, R], [71, 106, K]],
  4: [[31, 42, G], [69, 42, G], [31, 98, G], [69, 98, G]],
  5: [[29, 38, G], [71, 38, K], [50, 70, R], [29, 102, K], [71, 102, G]],
  6: [[31, 32, G], [69, 32, G], [31, 70, R], [69, 70, R], [31, 108, R], [69, 108, R]],
  7: [[24, 28, G], [47, 42, G], [70, 56, G], [28, 90, R], [64, 90, R], [36, 118, R], [72, 118, R]],
  8: [[31, 27, K], [69, 27, K], [31, 56, G], [69, 56, G], [31, 85, G], [69, 85, G], [31, 114, K], [69, 114, K]],
  9: [[25, 34, G], [50, 34, G], [75, 34, G], [25, 70, R], [50, 70, R], [75, 70, R], [25, 106, G], [50, 106, G], [75, 106, G]],
};
function tongSVG(rank) {
  if (rank === 1) {
    return `<g class="tong">`
      + `<circle cx="50" cy="70" r="42" fill="#fdf6df" stroke="${GREEN}" stroke-width="8"/>`
      + `<circle cx="50" cy="70" r="31" fill="none" stroke="${INK}" stroke-width="4" stroke-dasharray="5 4"/>`
      + `<circle cx="50" cy="70" r="22" fill="none" stroke="${GREEN}" stroke-width="6"/>`
      + `<circle cx="50" cy="70" r="12" fill="${RED}"/>`
      + `<circle cx="50" cy="70" r="5" fill="#fdf6df"/></g>`;
  }
  const r = rank <= 3 ? 22 : rank <= 6 ? 19 : 16;
  return TONG_LAYOUTS[rank].map(([x, y, c]) => tongCircle(x, y, r, c)).join('');
}

function wanSVG(rank) { // 黑字数字 + 红萬（参考图）
  return engravedText(NUM_WAN[rank - 1], 50, 62, 64, INK)
       + engravedText('萬', 50, 130, 68, RED);
}
function honorSVG(face) {
  if (face === BAI) { // 白板：黑色双框（参考图）
    return `<rect x="17" y="15" width="66" height="110" rx="6" fill="none" stroke="${INK}" stroke-width="5.5"/>`
      + `<rect x="26" y="24" width="48" height="92" rx="4" fill="none" stroke="${INK}" stroke-width="2.6"/>`;
  }
  const ch = HONOR_CN[face - 27];
  const color = face === 31 ? RED : face === 32 ? GREEN : INK;
  return engravedText(ch, 50, 108, 94, color);
}

export function faceSVG(face) {
  const suit = suitOf(face), rank = rankOf(face);
  const body = suit === 0 ? wanSVG(rank) : suit === 1 ? tiaoSVG(rank)
    : suit === 2 ? tongSVG(rank) : honorSVG(face);
  return `<svg class="tile-svg" viewBox="0 0 100 140" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-label="${faceName(face)}">${body}</svg>`;
}

// 牌背：深绿 + 几何浮雕纹样 + 中央纹章 + 金色细线（实色绘制，无渐变引用，全牌统一）
export function backSVG() {
  let lattice = '';
  for (let i = -7; i <= 7; i++) {
    lattice += `<path d="M${i * 16} 0 L${i * 16 + 70} 140" stroke="rgba(255,217,112,.16)" stroke-width="1.6"/>`
      + `<path d="M${i * 16 + 70} 0 L${i * 16} 140" stroke="rgba(255,217,112,.16)" stroke-width="1.6"/>`;
  }
  return `<svg class="tile-svg" viewBox="0 0 100 140" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-label="牌背">`
    + `<rect x="0" y="0" width="100" height="140" fill="#0d4d33"/>`
    + lattice
    + `<rect x="7" y="7" width="86" height="126" rx="8" fill="none" stroke="#c9a227" stroke-width="2.4"/>`
    + `<rect x="12" y="12" width="76" height="116" rx="6" fill="none" stroke="rgba(255,217,112,.6)" stroke-width="1.2"/>`
    + `<g transform="translate(50 70)">`
    + `<rect x="-27" y="-27" width="54" height="54" fill="#083322" stroke="#e8c95a" stroke-width="2.6" transform="rotate(45)"/>`
    + `<rect x="-19" y="-19" width="38" height="38" fill="none" stroke="rgba(255,217,112,.85)" stroke-width="1.8" transform="rotate(45)"/>`
    + `<circle r="17" fill="#0a3d29" stroke="#e8c95a" stroke-width="2.4"/>`
    + `<circle r="11.5" fill="none" stroke="rgba(255,217,112,.8)" stroke-width="1.4" stroke-dasharray="3 2.4"/>`
    + `<path d="M0 -9 L3.2 -3.2 L9 0 L3.2 3.2 L0 9 L-3.2 3.2 L-9 0 L-3.2 -3.2 Z" fill="#e8c95a"/>`
    + `<circle r="2.6" fill="#0a3d29"/></g>`
    + `<g fill="#e8c95a"><circle cx="20" cy="20" r="2.6"/><circle cx="80" cy="20" r="2.6"/>`
    + `<circle cx="20" cy="120" r="2.6"/><circle cx="80" cy="120" r="2.6"/></g></svg>`;
}

// 统一 Tile 组件：分层牌体（侧面厚度由 CSS 多层阴影/倒角实现，正面为雕刻牌面）
export function tileHTML(face, opts = {}) {
  const cls = ['tile', opts.size || '', opts.gold ? 'gold' : '', opts.cls || ''].join(' ');
  const badge = opts.gold ? '<span class="goldbadge">金</span>' : '';
  const data = opts.id !== undefined ? `data-tile-id="${opts.id}"` : '';
  const style = opts.style ? `style="${opts.style}"` : '';
  return `<div class="${cls}" ${data} ${style} title="${faceName(face)}">`
    + `<div class="tile-face">${faceSVG(face)}</div>${badge}</div>`;
}
export function backHTML(size = '', cls = '') {
  return `<div class="tile back ${size} ${cls}"><div class="tile-face back-face">${backSVG()}</div></div>`;
}
