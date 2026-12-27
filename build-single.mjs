// 打包为单文件 HTML（离线可玩，可发微信/普通浏览器）
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const order = ['config', 'tiles', 'win', 'engine', 'ai', 'tile-view', 'voice', 'ui'];
let js = '';
for (const name of order) {
  let src = readFileSync(new URL(`./js/${name}.js`, import.meta.url), 'utf8');
  src = src.replace(/^import .*$/gm, '')
           .replace(/^export \{.*\};?$/gm, '')
           .replace(/^export (const|function|class)/gm, '$1');
  js += `\n// ===== ${name}.js =====\n` + src;
}
const css = readFileSync(new URL('./css/style.css', import.meta.url), 'utf8');
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>云霄麻将 V1.0</title>
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<script>${js}</script>
</body>
</html>`;
mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/yunxiao-mahjong.html', import.meta.url), html);
console.log('dist/yunxiao-mahjong.html', html.length, 'bytes');
