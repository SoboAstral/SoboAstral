// Draws every profile card (light + dark) into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const root = new URL('../', import.meta.url);
const path = rel => fileURLToPath(new URL(rel, root));
const config = JSON.parse(await readFile(path('profile/config.json'), 'utf8'));

// ---------- data ----------

const dataFile = path('profile/data/github.json');
const SAMPLE = !existsSync(dataFile);
const gh = SAMPLE ? sampleData() : JSON.parse(await readFile(dataFile, 'utf8'));
if (SAMPLE) console.log('render: no profile/data/github.json, using sample data (cards are labelled).');

// ---------- colours ----------

const THEMES = {
  light: { bg: '#ECF3FB', border: '#CCDAEA', text: '#0B141E', muted: '#5A687A', accent: '#1463E1',
    sq: ['#DDE6F1', '#BFD5F7', '#80AEF0', '#1463E1', '#0B3A9A'] },
  dark: { bg: '#0A0F14', border: '#1A242E', text: '#ECF3FB', muted: '#8B9AA9', accent: '#5A9BFF',
    sq: ['#0F1724', '#0D275A', '#12409A', '#1463E1', '#5A9BFF'] },
};
// 7 shades from weak to strong contrast against the card (sq[1]..sq[4] in both themes).
for (const t of Object.values(THEMES)) t.R = ramp(t.sq.slice(1), 7);

function ramp(stops, n) {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  return Array.from({ length: n }, (_, i) => {
    const p = i / (n - 1) * (stops.length - 1), k = Math.min(Math.floor(p), stops.length - 2), f = p - k;
    const a = rgb(stops[k]), b = rgb(stops[k + 1]);
    return '#' + a.map((v, j) => Math.round(v + (b[j] - v) * f).toString(16).padStart(2, '0')).join('').toUpperCase();
  });
}

// ---------- helpers ----------

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n1 = v => +v.toFixed(1);
const CW = 0.6; // JetBrains Mono advance width, in em
const clip = (s, max) => s.length > max ? s.slice(0, max - 1) + '…' : s;
const num = v => v.toLocaleString('en-US');
const fmtDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function wrap(text, max) {
  const lines = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

// Seeded so the same input renders the same SVG and the workflow only commits real changes.
function rng(seed) {
  let a = createHash('sha1').update(config.username + seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- animation ----------
// Every animated element runs the same T-second loop shifted by its own delay: build, hold, clear.
// All of it sits inside prefers-reduced-motion: no-preference, so the resting state is the finished card.

function motion(T) {
  const H = T - 1.5;
  const tail = (css) => [[H, `opacity:1;${css}`], [H + 0.3, `opacity:0;${css}`], [T, `opacity:0;${css}`]];
  const lib = {
    pop: { o: 'center', f: [[0, 'opacity:0;transform:scale(.2)'], [0.25, 'opacity:1;transform:scale(1.18)'], [0.42, 'opacity:1;transform:scale(1)'], ...tail('transform:scale(1)')] },
    fade: { f: [[0, 'opacity:0'], [0.5, 'opacity:1'], ...tail('')] },
    flip: { o: 'center', f: [[0, 'opacity:0;transform:scaleX(0)'], [0.4, 'opacity:1;transform:scaleX(1)'], ...tail('transform:scaleX(1)')] },
    drop: { o: 'center', f: [[0, 'opacity:0;transform:translateY(-90px)', 'cubic-bezier(.55,0,1,.45)'], [0.36, 'opacity:1;transform:translateY(0)'],
      [0.46, 'opacity:1;transform:translateY(-6px)'], [0.56, 'opacity:1;transform:translateY(0)'], ...tail('transform:translateY(0)')] },
  };
  const used = new Map();
  const pct = s => (s / T * 100).toFixed(2) + '%';
  return {
    T, H,
    def(name, f, o) { lib[name] = { f, o }; },
    a(kind, delay, cls = '') {
      used.set(kind, lib[kind]);
      return ` class="k-${kind}${cls ? ' ' + cls : ''}" style="animation-delay:${delay.toFixed(2)}s"`;
    },
    css() {
      let s = '';
      for (const [k, { f, o }] of used) {
        s += `.k-${k}{animation:k-${k} ${T}s ease-out infinite both;transform-box:fill-box;transform-origin:${o ?? 'center'}}`;
        s += `@keyframes k-${k}{${f.map(([t, css, ease]) => `${pct(t)}{${css}${ease ? `;animation-timing-function:${ease}` : ''}}`).join('')}}`;
      }
      return s && `@media (prefers-reduced-motion:no-preference){${s}}`;
    },
  };
}

// ---------- fonts ----------

const FONT = {
  400: await readFile(path('node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(path('node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2')),
};

async function fontCss(body) {
  const text = body.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const chars = [...new Set(text)].join('');
  if (!chars.trim()) return '';
  let css = '';
  for (const w of [400, 700]) {
    const buf = await subsetFont(FONT[w], chars, { targetFormat: 'woff2' });
    css += `@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${buf.toString('base64')}) format("woff2")}`;
  }
  return css;
}

async function svg({ w, h, theme, title, body, m, sample }) {
  const t = THEMES[theme];
  if (sample) {
    const lw = 11 * CW * 11 + 20;
    body += `<rect x="${w - lw - 20}" y="16" width="${n1(lw)}" height="24" rx="6" fill="${t.sq[0]}" stroke="${t.border}"/>` +
      `<text x="${n1(w - 20 - lw / 2)}" y="32" font-size="11" text-anchor="middle" class="mu">Sample data</text>`;
  }
  const style = `${await fontCss(body)}text{font-family:JBM,ui-monospace,monospace;fill:${t.text}}.mu{fill:${t.muted}}.ac{fill:${t.accent}}.b{font-weight:700}${m.css()}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title><style>${style}</style>` +
    `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="14" fill="${t.bg}" stroke="${t.border}"/>${body}</svg>`;
}

// ---------- icons ----------

const ICONS = Object.fromEntries(Object.values(simpleIcons).filter(i => i?.slug).map(i => [i.slug, i]));
const LINE = {
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  plug: 'M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5',
  flow: 'M4 7h11M11 3l4 4-4 4M20 17H9M13 13l-4 4 4 4',
  play: 'M4 4h16v16H4zM10 8.5v7l6-3.5z',
  image: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M15.5 8.5h.01',
  chart: 'M3 3v18h18M7 15v2M11 11v6M15 7v10M19 12v5',
  sheet: 'M6 2h9l5 5v15H6zM14 2v6h6M9 12h8M9 16h8M12 10v8',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  test: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3M7.5 14h9',
  pen: 'M16 3l5 5L9 20H4v-5zM13 6l5 5',
  cube: 'M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12L3 7',
  printer: 'M6 9V3h12v6M6 18H3v-9h18v9h-3M6 14h12v7H6z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  puzzle: 'M4 7h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4h-4a2 2 0 1 0-4 0H4v-4a2 2 0 1 0 0-4z',
  box: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10',
  linkedin: 'M3 3h18v18H3zM7 10v7M7 7v.01M11 17v-7M11 13a3 3 0 0 1 6 0v4',
  pin: 'M12 22s-7-7-7-12a7 7 0 0 1 14 0c0 5-7 12-7 12zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  chip: 'M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
};

function icon(spec, x, y, size, color) {
  const tr = `transform="translate(${n1(x)} ${n1(y)}) scale(${(size / 24).toFixed(3)})"`;
  const si = spec.icon && ICONS[spec.icon];
  if (spec.icon && !si) console.warn(`render: simple-icons has no "${spec.icon}", drawing a line icon`);
  if (si) return `<path ${tr} fill="${color}" d="${si.path}"/>`;
  return `<path ${tr} fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="${LINE[spec.line] ?? LINE.box}"/>`;
}

// ---------- photo ----------

// Shown until profile/photo.jpg exists: a plain head-and-shoulders shape.
const PLACEHOLDER = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#f2f2f2"/>
<path d="M60 400c10-80 70-120 140-120s130 40 140 120z" fill="#333"/><rect x="170" y="230" width="60" height="70" fill="#b88"/>
<ellipse cx="200" cy="170" rx="85" ry="100" fill="#c99"/><path d="M112 160c0-70 40-100 88-100s88 30 88 100c-20-40-50-50-88-50s-68 10-88 50z" fill="#222"/>
<circle cx="168" cy="175" r="9" fill="#222"/><circle cx="232" cy="175" r="9" fill="#222"/><path d="M175 225q25 18 50 0" stroke="#733" stroke-width="7" fill="none"/></svg>`;

// Returns 1600 values: -1 for background, else brightness level 0 (dark) .. 6 (bright).
async function photoLevels() {
  const file = path(config.photo);
  if (!existsSync(file)) console.warn(`render: ${config.photo} not found, using a placeholder face`);
  let img = existsSync(file) ? sharp(file).rotate() : sharp(Buffer.from(PLACEHOLDER));
  if (config.photoCrop) img = img.extract(config.photoCrop);
  const { data } = await img.resize(40, 40, { fit: 'cover', position: sharp.strategy.attention })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = i => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];
  const border = [];
  for (let i = 0; i < 40; i++) border.push(i, 1560 + i, i * 40, i * 40 + 39);
  const opaque = border.map(px).filter(p => p[3] > 127);
  const med = c => opaque.map(p => p[c]).sort((a, b) => a - b)[opaque.length >> 1] ?? 255;
  const bg = [med(0), med(1), med(2)];
  const isBg = i => { const p = px(i); return p[3] < 128 || Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]) < 48; };
  // Background = background-coloured pixels connected to the edge, so similar colours inside the face stay.
  const out = new Array(1600).fill(0);
  const stack = border.filter(isBg);
  for (const i of stack) out[i] = -1;
  while (stack.length) {
    const i = stack.pop(), x = i % 40, y = (i / 40) | 0;
    for (const j of [x > 0 && i - 1, x < 39 && i + 1, y > 0 && i - 40, y < 39 && i + 40]) {
      if (j !== false && out[j] !== -1 && isBg(j)) { out[j] = -1; stack.push(j); }
    }
  }
  // Rank-equalise the face so all 7 shades get used.
  const face = out.map((v, i) => [i, v]).filter(([, v]) => v !== -1)
    .map(([i]) => { const [r, g, b] = px(i); return [i, 0.2126 * r + 0.7152 * g + 0.0722 * b]; })
    .sort((a, b) => a[1] - b[1]);
  face.forEach(([i], rank) => { out[i] = Math.min(6, Math.floor(rank / face.length * 7)); });
  return out;
}

// ---------- 5x7 pixel font ----------

const GLYPHS = Object.fromEntries(Object.entries({
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 10001 01010 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  a: '00000 00000 01110 00001 01111 10001 01111', b: '10000 10000 10110 11001 10001 10001 11110',
  c: '00000 00000 01110 10000 10000 10001 01110', d: '00001 00001 01101 10011 10001 10001 01111',
  e: '00000 00000 01110 10001 11111 10000 01110', f: '00110 01001 01000 11100 01000 01000 01000',
  g: '00000 01111 10001 10001 01111 00001 01110', h: '10000 10000 10110 11001 10001 10001 10001',
  i: '00100 00000 01100 00100 00100 00100 01110', j: '00010 00000 00110 00010 00010 10010 01100',
  k: '10000 10000 10010 10100 11000 10100 10010', l: '01100 00100 00100 00100 00100 00100 01110',
  m: '00000 00000 11010 10101 10101 10001 10001', n: '00000 00000 10110 11001 10001 10001 10001',
  o: '00000 00000 01110 10001 10001 10001 01110', p: '00000 00000 11110 10001 11110 10000 10000',
  q: '00000 00000 01101 10011 01111 00001 00001', r: '00000 00000 10110 11001 10000 10000 10000',
  s: '00000 00000 01110 10000 01110 00001 11110', t: '01000 01000 11100 01000 01000 01001 00110',
  u: '00000 00000 10001 10001 10001 10011 01101', v: '00000 00000 10001 10001 10001 01010 00100',
  w: '00000 00000 10001 10001 10101 10101 01010', x: '00000 00000 10001 01010 00100 01010 10001',
  y: '00000 00000 10001 10001 01111 00001 01110', z: '00000 00000 11111 00010 00100 01000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11111 00010 00100 00010 00001 10001 01110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  '-': '00000 00000 00000 11111 00000 00000 00000', '.': '00000 00000 00000 00000 00000 01100 01100',
}).map(([k, v]) => [k, v.split(' ')]));

// ---------- cards ----------

const PHOTO = await photoLevels();

async function header(theme) {
  const t = THEMES[theme], m = motion(12), r = rng('header');
  let b = '';
  const P = 340 / 40, cs = n1(P * 0.84);
  PHOTO.forEach((lv, i) => {
    const x = i % 40, y = (i / 40) | 0;
    // Light card: dark pixels get the strongest shade. Dark card: bright pixels do. Either way it reads as a face.
    const fill = lv < 0 ? t.sq[0] : t.R[theme === 'light' ? 6 - lv : lv];
    b += `<rect x="${n1(40 + x * P)}" y="${n1(40 + y * P)}" width="${cs}" height="${cs}" rx="1.5" fill="${fill}"${m.a('pop', (x + y) * 0.028)}/>`;
  });

  const glyphs = [...config.name].map(c => GLYPHS[c] ?? GLYPHS[c.toUpperCase()] ?? Array(7).fill('00000'));
  const nameCols = glyphs.length * 6 - 1, cols = Math.max(36, nameCols + 4), rows = 9;
  const gx = 440, gy = 40, pitch = 800 / cols, cell = n1(pitch * 0.82), c0 = Math.floor((cols - nameCols) / 2);
  const lit = new Set();
  glyphs.forEach((g, k) => g.forEach((row, ry) => [...row].forEach((v, rx) => v === '1' && lit.add(`${c0 + k * 6 + rx},${ry + 1}`))));
  let clipRects = '';
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const X = n1(gx + x * pitch), Y = n1(gy + y * pitch), at = `x="${X}" y="${Y}" width="${cell}" height="${cell}" rx="3"`;
    const v = r(), lv = v < 0.45 ? 0 : v < 0.7 ? 1 : v < 0.85 ? 2 : v < 0.95 ? 3 : 4;
    b += `<rect ${at} fill="${t.sq[lv]}"${m.a('pop', x * 0.022 + y * 0.03 + r() * 0.15)}/>`;
    const sweep = 1.7 + x * 0.045;
    // Overlays are 1px bigger so the square underneath can't show as an anti-aliased rim.
    const over = `x="${n1(X - 0.5)}" y="${n1(Y - 0.5)}" width="${n1(cell + 1)}" height="${n1(cell + 1)}" rx="3.4"`;
    if (lit.has(`${x},${y}`)) {
      b += `<rect ${over} fill="${t.sq[4]}"${m.a('pop', sweep)}/>`;
      clipRects += `<rect ${at}/>`;
    } else if (lv >= 2) {
      b += `<rect ${over} fill="${t.sq[r() < 0.6 ? 0 : 1]}"${m.a('fade', sweep)}/>`; // dims the noise so the name reads
    }
  }
  const bandW = 160, travel = n1(nameCols * pitch + bandW);
  m.def('sweep', [[0, 'opacity:0;transform:translateX(0)'], [0.1, 'opacity:1;transform:translateX(0)'],
    [1.6, `opacity:1;transform:translateX(${travel}px)`], [1.7, `opacity:0;transform:translateX(${travel}px)`], [m.T, `opacity:0;transform:translateX(${travel}px)`]]);
  b += `<defs><linearGradient id="sw"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<clipPath id="nm">${clipRects}</clipPath></defs>` +
    `<g clip-path="url(#nm)"><rect x="${n1(gx + c0 * pitch - bandW)}" y="${n1(gy + pitch)}" width="${bandW}" height="${n1(7 * pitch)}" fill="url(#sw)" opacity="0"${m.a('sweep', 3.6)}/></g>`;

  const roleLines = wrap(config.role, 64);
  let y = gy + rows * pitch + 52;
  roleLines.forEach((line, i) => { b += `<text x="${gx}" y="${n1(y)}" font-size="20"${m.a('fade', 2.4 + i * 0.2)}>${esc(line)}</text>`; y += 30; });
  y += 12;
  b += `<g${m.a('fade', 2.9)}>${icon({ line: 'pin' }, gx, y - 17, 20, t.accent)}<text x="${gx + 30}" y="${n1(y)}" font-size="18" class="mu">${esc(config.location)}</text></g>`;
  return svg({ w: 1280, h: 420, theme, m, body: b, title: `${config.name}: ${config.role}. ${config.location}.` });
}

async function about(theme) {
  const t = THEMES[theme], m = motion(12), n = config.about.length, h = 120 + n * 56, step = 0.55;
  let b = `<rect x="28" y="26" width="10" height="10" rx="2" fill="${t.sq[2]}"/><rect x="44" y="26" width="10" height="10" rx="2" fill="${t.sq[3]}"/><rect x="60" y="26" width="10" height="10" rx="2" fill="${t.sq[4]}"/>` +
    `<text x="88" y="36" font-size="14" class="mu">~/${esc(config.username)} $ git log --graph --oneline</text>` +
    `<rect x="0" y="58" width="1280" height="1" fill="${t.border}"/>`;
  const y0 = 104;
  if (n > 1) {
    m.def('grow', [[0, 'opacity:1;transform:scaleY(0)'], [(n - 1) * step, 'opacity:1;transform:scaleY(1)'],
      [m.H, 'opacity:1;transform:scaleY(1)'], [m.H + 0.3, 'opacity:0;transform:scaleY(1)'], [m.T, 'opacity:0;transform:scaleY(0)']], '50% 0');
    b += `<rect x="63" y="${y0}" width="2" height="${(n - 1) * 56}" fill="${t.sq[2]}"${m.a('grow', 0.3)}/>`;
  }
  config.about.forEach((c, i) => {
    const y = y0 + i * 56, d = 0.3 + i * step;
    const hash = createHash('sha1').update(c.message + c.date).digest('hex').slice(0, 7);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    const room = Math.floor((1240 - 96) / (17 * CW)) - hash.length - head.length - c.date.length - 4;
    b += `<rect x="57" y="${y - 7}" width="14" height="14" rx="3" fill="${t.accent}"${m.a('pop', d)}/>` +
      `<g${m.a('fade', d + 0.1)}><text x="96" y="${y + 6}" font-size="17"><tspan class="ac">${hash}</tspan> ` +
      (head ? `<tspan class="ac b">${esc(head)}</tspan>` : '') + `${esc(clip(c.message, room))}</text>` +
      `<text x="1240" y="${y + 6}" font-size="15" text-anchor="end" class="mu">${esc(c.date)}</text></g>`;
  });
  const alt = 'About me, newest first: ' + config.about.map(c => `${c.message} (${c.date})`).join('; ');
  return svg({ w: 1280, h, theme, m, body: b, title: alt });
}

async function stack(theme) {
  const t = THEMES[theme], m = motion(13);
  const items = config.stack.flatMap(c => c.items);
  const rows = Math.ceil(items.length / 8), h = 110 + rows * 150;
  let b = `<text x="40" y="58" font-size="26" class="b">Stack</text><text x="1240" y="58" font-size="14" text-anchor="end" class="mu">$ ls ~/stack</text>`;
  items.forEach((it, i) => {
    const x = 45 + (i % 8) * 150, y = 86 + Math.floor(i / 8) * 150;
    const lines = wrap(it.name, 16).slice(0, 2);
    b += `<g${m.a('flip', i * 0.045)}><rect x="${x}" y="${y}" width="140" height="140" rx="10" fill="${t.sq[0]}" stroke="${t.border}"/>` +
      icon(it, x + 50, y + 22, 40, t.accent) +
      lines.map((l, k) => `<text x="${x + 70}" y="${y + 92 + k * 18 + (lines.length === 1 ? 8 : 0)}" font-size="13" text-anchor="middle">${esc(l)}</text>`).join('') + '</g>';
  });
  return svg({ w: 1280, h, theme, m, body: b, title: 'Stack: ' + items.map(i => i.name).join(', ') });
}

async function stats(theme) {
  const t = THEMES[theme], m = motion(12), T = gh.totals;
  const items = [['Commits', T.commits], ['PRs', T.prs], ['Issues', T.issues], ['Stars', T.stars], ['Repos', T.repos]];
  const max = Math.max(1, ...items.map(i => i[1]));
  let b = `<text x="32" y="50" font-size="22" class="b">Stats</text><text x="32" y="74" font-size="13" class="mu">Public activity, all time</text>`;
  items.forEach(([label, v], i) => {
    const cx = 40 + i * 110 + 55, base = 326;
    // Log scale, so 3 issues still get a block next to 900 commits.
    const blocks = v <= 0 ? 0 : Math.max(1, Math.round(8 * Math.log10(v + 1) / Math.log10(max + 1)));
    for (let r = 0; r < blocks; r++) for (let c = 0; c < 2; c++) {
      b += `<rect x="${cx - 24 + c * 26}" y="${base - (r + 1) * 26 + 4}" width="22" height="22" rx="3" fill="${t.R[6 - Math.round(r / 7 * 3)]}"${m.a('drop', i * 0.3 + r * 0.1)}/>`;
    }
    b += `<text x="${cx}" y="${base - blocks * 26 - 6}" font-size="20" text-anchor="middle"${m.a('fade', i * 0.3 + blocks * 0.1 + 0.2, "b")}>${num(v)}</text>` +
      `<text x="${cx}" y="${base + 28}" font-size="14" text-anchor="middle" class="mu">${label}</text>`;
  });
  return svg({ w: 630, h: 380, theme, m, sample: SAMPLE, body: b,
    title: `Stats${SAMPLE ? ' (sample data)' : ''}: ` + items.map(([l, v]) => `${num(v)} ${l === "PRs" ? l : l.toLowerCase()}`).join(', ') });
}

function percents(langs) {
  const list = langs.slice(0, 5);
  const rest = langs.slice(5).reduce((s, l) => s + l.size, 0);
  if (rest > 0) list.push({ name: 'Other', size: rest });
  const total = list.reduce((s, l) => s + l.size, 0);
  if (!total) return [];
  const out = list.map(l => ({ name: l.name, exact: l.size / total * 100 }));
  out.forEach(o => { o.pct = Math.floor(o.exact); });
  const left = 100 - out.reduce((s, o) => s + o.pct, 0);
  [...out].sort((a, b) => (b.exact - b.pct) - (a.exact - a.pct)).slice(0, left).forEach(o => { o.pct++; });
  return out;
}

async function languages(theme) {
  const t = THEMES[theme], m = motion(12), list = percents(gh.languages);
  const shade = j => t.R[6 - j];
  let b = `<text x="32" y="50" font-size="22" class="b">Languages</text><text x="32" y="74" font-size="13" class="mu">By code size, public repos</text>`;
  const cells = list.flatMap((l, j) => Array(l.pct).fill(j));
  for (let i = 0; i < 100; i++) {
    const x = 32 + (i % 10) * 27, y = 92 + Math.floor(i / 10) * 27;
    b += `<rect x="${x}" y="${y}" width="24" height="24" rx="3" fill="${t.sq[0]}"/>`;
    if (i < cells.length) b += `<rect x="${x}" y="${y}" width="24" height="24" rx="3" fill="${shade(cells[i])}"${m.a('pop', i * 0.022)}/>`;
  }
  list.forEach((l, j) => {
    const y = 112 + j * 38;
    b += `<g${m.a('fade', 0.3 + j * 0.25)}><rect x="336" y="${y - 14}" width="18" height="18" rx="3" fill="${shade(j)}"/>` +
      `<text x="366" y="${y}" font-size="16">${esc(clip(l.name, 14))}</text><text x="598" y="${y}" font-size="16" text-anchor="end" class="mu">${l.pct}%</text></g>`;
  });
  if (!list.length) b += `<text x="336" y="112" font-size="15" class="mu">No language data yet</text>`;
  return svg({ w: 630, h: 380, theme, m, sample: SAMPLE, body: b,
    title: `Languages${SAMPLE ? ' (sample data)' : ''}: ` + list.map(l => `${l.name} ${l.pct}%`).join(', ') });
}

function streaks(days) {
  let longest = { len: 0 }, run = null;
  for (const d of days) {
    run = d.count > 0 ? (run ? { ...run, end: d.date, len: run.len + 1 } : { start: d.date, end: d.date, len: 1 }) : null;
    if (run && run.len > longest.len) longest = run;
  }
  let i = days.length - 1, current = { len: 0 };
  if (i >= 0 && days[i].count === 0) i--; // today isn't over yet
  for (; i >= 0 && days[i].count > 0; i--) current = { start: days[i].date, end: current.end ?? days[i].date, len: current.len + 1 };
  return { longest, current };
}

async function streak(theme) {
  const t = THEMES[theme], m = motion(14), days = gh.calendar.days;
  const nz = days.map(d => d.count).filter(c => c > 0).sort((a, b) => a - b);
  const q = k => nz[Math.floor((nz.length - 1) * k)];
  const level = c => c === 0 ? 0 : c <= q(0.25) ? 1 : c <= q(0.5) ? 2 : c <= q(0.75) ? 3 : 4;
  const { longest, current } = streaks(days);
  const dow0 = days.length ? new Date(days[0].date + 'T00:00:00Z').getUTCDay() : 0;
  const pos = i => ({ x: 40 + Math.floor((i + dow0) / 7) * 15, y: 100 + ((i + dow0) % 7) * 15 });
  let b = `<text x="40" y="52" font-size="22" class="b">Contributions</text><text x="40" y="76" font-size="13" class="mu">Last 12 months</text>`;
  let lastLabel = -99;
  days.forEach((d, i) => {
    const { x, y } = pos(i), date = new Date(d.date + 'T00:00:00Z');
    if (date.getUTCDate() === 1 && x - lastLabel > 40 && x < 800) {
      b += `<text x="${x}" y="94" font-size="11" class="mu">${date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</text>`;
      lastLabel = x;
    }
    b += `<rect x="${x}" y="${y}" width="12" height="12" rx="2" fill="${t.sq[level(d.count)]}"${m.a('pop', (x - 40) / 15 * 0.025)}/>`;
  });
  if (longest.len) {
    const s = days.findIndex(d => d.date === longest.start), stepD = Math.min(0.12, 3 / longest.len);
    for (let k = 0; k < longest.len; k++) {
      const { x, y } = pos(s + k);
      b += `<rect x="${x + 0.75}" y="${y + 0.75}" width="10.5" height="10.5" rx="2" fill="${t.sq[4]}" stroke="${t.text}" stroke-width="1.5"${m.a('pop', 1.6 + k * stepD)}/>`;
    }
  }
  const range = (s) => !s.len ? 'No streak yet' : s.start === s.end ? fmtDate(s.start) : `${fmtDate(s.start)} - ${fmtDate(s.end)}`;
  const days1 = n => `${n} day${n === 1 ? '' : 's'}`;
  [[num(gh.calendar.total), 'Total contributions', days.length ? `${fmtDate(days[0].date)} - ${fmtDate(days.at(-1).date)}` : ''],
    [days1(current.len), 'Current streak', range(current)],
    [days1(longest.len), 'Longest streak', range(longest)]].forEach(([v, label, sub], i) => {
    const y = 112 + i * 54;
    b += `<g${m.a('fade', 0.6 + i * 0.3)}><rect x="880" y="${y - 18}" width="4" height="44" rx="2" fill="${i === 2 ? t.accent : t.sq[2]}"/>` +
      `<text x="898" y="${y}" font-size="22" class="b">${esc(v)} <tspan font-size="14" font-weight="400" class="mu">${label}</tspan></text>` +
      `<text x="898" y="${y + 22}" font-size="12" class="mu">${esc(sub)}</text></g>`;
  });
  return svg({ w: 1280, h: 260, theme, m, sample: SAMPLE, body: b,
    title: `Contributions${SAMPLE ? ' (sample data)' : ''}: ${num(gh.calendar.total)} in the last year, current streak ${days1(current.len)}, longest streak ${days1(longest.len)} (${range(longest)}).` });
}

async function projectsHeading(theme) {
  const t = THEMES[theme], m = motion(12), r = rng('projects');
  let b = `<text x="40" y="62" font-size="28" class="b">Projects</text><text x="1240" y="62" font-size="14" text-anchor="end" class="mu">$ ls ~/projects</text>`;
  for (let i = 0; i < 64; i++) b += `<rect x="${n1(40 + i * 18.75)}" y="88" width="14" height="14" rx="2.5" fill="${t.sq[Math.floor(r() * 5)]}"${m.a('pop', i * 0.03)}/>`;
  return svg({ w: 1280, h: 124, theme, m, body: b, title: 'Projects' });
}

async function project(theme, p) {
  const t = THEMES[theme], m = motion(12);
  let b = [t.R[6], t.R[4], t.R[3], t.R[5]].map((f, k) => `<rect x="${32 + (k % 2) * 14}" y="${30 + (k >> 1) * 14}" width="11" height="11" rx="2" fill="${f}"${m.a('pop', 0.1 + k * 0.12)}/>`).join('');
  b += `<text x="76" y="50" font-size="22"${m.a('fade', 0.5, "b")}>${esc(clip(p.name, 38))}</text>`;
  wrap(p.description, 60).slice(0, 3).forEach((l, k) => { b += `<text x="32" y="${96 + k * 24}" font-size="15"${m.a('fade', 0.7 + k * 0.12)}>${esc(l)}</text>`; });
  let x = 32;
  if (p.language) {
    b += `<g${m.a('fade', 1.1)}><rect x="${x}" y="165" width="12" height="12" rx="2" fill="${t.accent}"/><text x="${x + 20}" y="176" font-size="14">${esc(p.language)}</text></g>`;
    x += 20 + p.language.length * 14 * CW + 22;
  }
  (p.tags ?? []).forEach((tag, k) => {
    const w = n1(tag.length * 12 * CW + 18);
    if (x + w > 600) return;
    b += `<g${m.a('pop', 1.3 + k * 0.12)}><rect x="${n1(x)}" y="158" width="${w}" height="26" rx="6" fill="${t.sq[0]}" stroke="${t.border}"/>` +
      `<text x="${n1(x + w / 2)}" y="175" font-size="12" text-anchor="middle" class="mu">${esc(tag)}</text></g>`;
    x += w + 8;
  });
  return svg({ w: 630, h: 210, theme, m, body: b, title: `${p.name}: ${p.description}` });
}

async function link(theme, l) {
  const t = THEMES[theme], m = motion(12);
  const b = `<g${m.a('pop', 0.2)}>${icon(l, 26, 27, 30, t.accent)}</g>` +
    `<text x="72" y="49" font-size="19"${m.a('fade', 0.4, "b")}>${esc(l.label)}</text>` +
    `<text x="276" y="49" font-size="17" text-anchor="end"${m.a('fade', 0.6, "mu")}>-&gt;</text>`;
  return svg({ w: 300, h: 84, theme, m, body: b, title: l.label });
}

async function footer(theme) {
  const t = THEMES[theme], m = motion(12);
  const cmd = '$ git push origin main', fs = 20, tw = n1(cmd.length * fs * CW + 4);
  m.def('type', [[0, 'opacity:1;transform:scaleX(1)', `steps(${cmd.length},end)`], [cmd.length * 0.05, 'opacity:1;transform:scaleX(0)'],
    [m.H, 'opacity:1;transform:scaleX(0)'], [m.H + 0.3, 'opacity:1;transform:scaleX(1)'], [m.T, 'opacity:1;transform:scaleX(1)']], '100% 50%');
  let b = `<text x="40" y="56" font-size="${fs}"><tspan class="ac">$</tspan>${esc(cmd.slice(1))}</text>` +
    `<rect x="38" y="34" width="${tw}" height="30" fill="${t.bg}" opacity="0"${m.a('type', 0.2)}/>`;
  for (let i = 0; i < 48; i++) b += `<rect x="${40 + i * 20}" y="82" width="16" height="16" rx="3" fill="${t.R[Math.round(2 + i / 47 * 4)]}"${m.a('pop', 1.5 + i * 0.035)}/>`;
  b += `<text x="1020" y="96" font-size="16"${m.a('fade', 3.3, "mu")}>100%</text>` +
    `<text x="40" y="146" font-size="18"${m.a('fade', 3.6, "mu")}>Everything up-to-date</text>`;
  return svg({ w: 1280, h: 180, theme, m, body: b, title: 'git push origin main: Everything up-to-date' });
}

// ---------- sample data ----------

function sampleData() {
  const r = rng('sample'), days = [];
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const d = new Date(end); d.setUTCDate(d.getUTCDate() - 364); d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  let active = 0.5;
  for (; d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (r() < 0.08) active = r();
    days.push({ date: d.toISOString().slice(0, 10), count: r() < active ? 1 + Math.floor(r() * r() * 12) : 0 });
  }
  return {
    login: config.username,
    totals: { commits: 412, prs: 23, issues: 11, stars: 9, repos: 16 },
    calendar: { total: days.reduce((s, x) => s + x.count, 0), days },
    languages: [['JavaScript', 520000], ['Kotlin', 310000], ['HTML', 120000], ['CSS', 80000], ['Python', 40000], ['Handlebars', 12000], ['Shell', 3000]]
      .map(([name, size]) => ({ name, size })),
  };
}

// ---------- self-check ----------

{
  const s = streaks([1, 1, 0, 1, 1, 1, 0, 2, 0].map((count, i) => ({ date: `2026-01-0${i + 1}`, count })));
  assert.equal(s.longest.len, 3); assert.equal(s.longest.start, '2026-01-04');
  assert.equal(s.current.len, 1); assert.equal(s.current.start, '2026-01-08');
  assert.equal(percents([{ name: 'a', size: 1 }, { name: 'b', size: 1 }, { name: 'c', size: 1 }]).reduce((x, l) => x + l.pct, 0), 100);
}

// ---------- write ----------

const cardsDir = path('profile/cards/');
await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });

const cards = [
  ['header', header], ['about', about], ['stack', stack], ['stats', stats], ['languages', languages],
  ['streak', streak], ['projects', projectsHeading], ['footer', footer],
  ...config.projects.map((p, i) => [`project-${i + 1}`, th => project(th, p)]),
  ...config.links.map((l, i) => [`link-${i + 1}`, th => link(th, l)]),
];
const titles = {};
for (const [name, fn] of cards) for (const theme of ['light', 'dark']) {
  const out = await fn(theme);
  // GitHub loads these as <img>: no scripts, no event handlers, no outside files.
  assert.doesNotMatch(out, /<script|\son\w+=|href="http|url\((?!data:|#)/i, `${name}-${theme}: forbidden content`);
  await sharp(Buffer.from(out)).png().toBuffer(); // throws if the SVG doesn't parse
  await writeFile(cardsDir + `${name}-${theme}.svg`, out);
  titles[name] = out.match(/<title>(.*?)<\/title>/)[1];
}

const pic = (name, width) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${titles[name]}"></picture>`;
const linked = (url, name, width) => url ? `<a href="${esc(url)}">${pic(name, width)}</a>` : pic(name, width);
const readme = [
  '<!-- Generated by profile/render.mjs from profile/config.json. Edit those, not this file. -->',
  pic('header', '100%'),
  pic('about', '100%'),
  pic('stack', '100%'),
  `${pic('stats', '49%')} ${pic('languages', '49%')}`,
  pic('streak', '100%'),
  pic('projects', '100%'),
  ...Array.from({ length: Math.ceil(config.projects.length / 2) }, (_, r) => config.projects.slice(r * 2, r * 2 + 2)
    .map((p, k) => linked(p.url, `project-${r * 2 + k + 1}`, '49%')).join(' ')),
  // 4 links at 23% each; more links shrink so they stay on one row.
  config.links.map((l, i) => linked(l.url, `link-${i + 1}`, `${Math.min(23, Math.floor(98 / config.links.length) - 1)}%`)).join(' '),
  pic('footer', '100%'),
].join('\n\n') + '\n';
await writeFile(path('README.md'), readme);
console.log(`render: wrote ${cards.length * 2} cards and README.md${SAMPLE ? ' (sample data)' : ''}.`);
