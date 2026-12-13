import { readFile } from 'node:fs/promises';
import composer from './composer-colors.cjs';
import {composerBase} from './theme-state.mjs';

function rgb(value) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error('색상 값 확인 필요');
  return [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16));
}
const hex = channels => '#' + channels.map(v => v.toString(16).padStart(2, '0')).join('');
function over(color, background) {
  if (!/^#[0-9a-f]{8}$/i.test(color)) return color;
  const alpha = parseInt(color.slice(7), 16) / 255;
  const base = rgb(background);
  return hex(rgb(color.slice(0, 7)).map((v, i) => Math.round(v * alpha + base[i] * (1 - alpha))));
}

function row(label, foreground, bg) {
  const fg = over(foreground, bg);
  return {label, fg, bg, ratio: composer.contrast(rgb(fg), rgb(bg))};
}

function samples(name, colors, terminal) {
  const input = composer.surface({name, background: composerBase(name,colors.background), foreground: colors.foreground});
  if (!input) throw new Error('입력창 색상 확인 필요');
  const chrome = over(colors.chrome, colors.background);
  const selected = over(colors.selected, chrome);
  return [
    row('터미널 본문', terminal.foreground, terminal.background),
    row('› Codex 입력창', hex(input.fg), hex(input.bg)),
    row('선택된 세션', colors.foreground, selected),
    row('선택 행 보조 글자', colors.muted, selected),
    row('대기 세션 이름', colors.muted, chrome),
  ];
}

async function preview({name, label, colors}) {
  try {
    let terminal = colors;
    if (['ultra-blue','ultra-pink','ultra-ray','ultra-brown','ultra-nova'].includes(name)) {
      const text = await readFile(new URL('../../themes/' + name + '.json', import.meta.url), 'utf8');
      terminal = JSON.parse(text.replace(/^\uFEFF/, ''));
    }
    return {name, label, rows: samples(name, colors, terminal)};
  } catch {
    return {name, label, error: '테마 색상을 읽을 수 없습니다.'};
  }
}
console.log(JSON.stringify(await Promise.all(JSON.parse(process.argv[2]).map(preview))));
