// 牌面定义：0-8 万，9-17 条，18-26 筒，27-33 东南西北中发白。白板=33。
export const BAI = 33;
export const FACE_COUNT = 34;
const NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR = ['东', '南', '西', '北', '中', '发', '白'];

export function suitOf(face) { return face < 27 ? Math.floor(face / 9) : 3; } // 0万 1条 2筒 3字
export function rankOf(face) { return face < 27 ? (face % 9) + 1 : face - 26; }
export function isSuited(face) { return face < 27; }
export function faceName(face) {
  if (face < 9) return NUM[face] + '万';
  if (face < 18) return NUM[face - 9] + '条';
  if (face < 27) return NUM[face - 18] + '筒';
  return HONOR[face - 27] + (face >= 31 ? '' : '风');
}
export function faceShort(face) {
  if (face < 9) return NUM[face] + '万';
  if (face < 18) return NUM[face - 9] + '条';
  if (face < 27) return NUM[face - 18] + '筒';
  return HONOR[face - 27];
}

// 136张实体牌：唯一ID，牌面与实体分离，zone 记录所在区域
export function buildTiles() {
  const tiles = [];
  let id = 0;
  for (let face = 0; face < FACE_COUNT; face++) {
    for (let k = 0; k < 4; k++) {
      tiles.push({ id: id++, face, zone: 'wall', owner: -1, meldId: -1 });
    }
  }
  return tiles; // 136
}

export function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function countsOf(faces) {
  const c = new Array(FACE_COUNT).fill(0);
  for (const f of faces) c[f]++;
  return c;
}
export function sortFaces(faces) { return faces.slice().sort((a, b) => a - b); }
