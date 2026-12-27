// VoiceManager：普通话麻将语音播报（独立模块）
// 当前使用浏览器中文语音合成（zh-CN，优先男声）；预留本地真人录音替换：
// 将录音文件放入 VOICE_FILES 并置 enabled，speak() 会优先播放录音。
import { rankOf, suitOf } from './tiles.js';

const NUM_VOICE = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_VOICE = ['东风', '南风', '西风', '北风', '红中', '发财', '白板'];
export function tileVoiceName(face) {
  const suit = suitOf(face);
  if (suit === 3) return HONOR_VOICE[face - 27];
  return NUM_VOICE[rankOf(face) - 1] + ['万', '条', '筒'][suit];
}
export const ACTION_VOICE = {
  chi: '吃', pong: '碰', kong: '杠', angang: '暗杠', bugang: '补杠',
  hu: '胡了', selfHu: '自摸', draw: '流局',
};
// 本地真人录音预留：{ '一万': 'audio/yiwan.mp3', ... } 填入后优先播放
export const VOICE_FILES = {};

export class VoiceManager {
  constructor(getSettings) {
    this.getSettings = getSettings;
    this.queue = [];
    this.speaking = false;
    this.seen = new Set(); // 事件去重：同一动作只播一次
    this.voice = null;
    this.pickVoice();
    if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.onvoiceschanged = () => this.pickVoice();
    }
  }
  pickVoice() {
    if (typeof speechSynthesis === 'undefined') return;
    const voices = speechSynthesis.getVoices().filter(v => /^zh/i.test(v.lang));
    // 优先普通话男声
    this.voice = voices.find(v => /male|男|yunyang|kangkang|云扬/i.test(v.name))
      || voices.find(v => /zh[-_]CN/i.test(v.lang)) || voices[0] || null;
  }
  // eventKey 唯一标识一次游戏动作，防止重复播报
  speak(text, eventKey, delayMs = 0) {
    const s = this.getSettings();
    if (!s.voice) return;
    if (eventKey) {
      if (this.seen.has(eventKey)) return;
      this.seen.add(eventKey);
      if (this.seen.size > 400) this.seen = new Set([...this.seen].slice(-200));
    }
    this.queue.push({ text, delayMs });
    this.pump();
  }
  speakTile(face, eventKey) { this.speak(tileVoiceName(face), eventKey, 190); }
  speakAction(action, eventKey) { this.speak(ACTION_VOICE[action], eventKey, 220); }
  pump() {
    if (this.speaking || !this.queue.length) return;
    const { text, delayMs } = this.queue.shift();
    this.speaking = true;
    const done = () => { this.speaking = false; this.pump(); };
    setTimeout(() => {
      const file = VOICE_FILES[text];
      if (file && typeof Audio !== 'undefined') {
        const a = new Audio(file);
        a.volume = this.getSettings().voiceVol ?? 1;
        a.onended = done; a.onerror = done;
        a.play().catch(done);
        return;
      }
      if (typeof speechSynthesis === 'undefined') { done(); return; }
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      if (this.voice) u.voice = this.voice;
      u.rate = 1.02; u.pitch = 0.92; // 简短有力、偏男声
      u.volume = this.getSettings().voiceVol ?? 1;
      u.onend = done; u.onerror = done;
      speechSynthesis.speak(u);
      // 兜底：个别浏览器 onend 不触发时按字数超时放行队列
      setTimeout(() => { if (this.speaking) done(); }, 900 + text.length * 450);
    }, delayMs);
  }
  test() {
    ['一万', '九筒', '六条', '东风', '红中', '吃', '碰', '杠', '胡了', '自摸']
      .forEach(t => this.speak(t, null, 60));
  }
}
