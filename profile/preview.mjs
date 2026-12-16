// Local preview: README.md shown in light and dark side by side at GitHub's README width.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT) || 4173;

// Drop the <source> so each column shows one theme regardless of the OS setting.
const column = (readme, theme) => readme.replace(/<source[^>]*>/g, '').replace(/-light\.svg"/g, `-${theme}.svg"`);

createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    if (url === '/') {
      const readme = await readFile(root + 'README.md', 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>
  body{margin:0;display:flex;gap:24px;padding:24px;background:#888;font:14px system-ui;overflow-x:auto}
  .col{flex:none;width:830px;padding:24px;border-radius:6px}
  .col h2{margin:0 0 16px;font-size:13px;font-weight:600;opacity:.6}
  .light{background:#fff;color:#1f2328}.dark{background:#0d1117;color:#e6edf3}
  .col img{max-width:100%;vertical-align:top}.col p{margin:0 0 16px}
</style>
<div class="col light"><h2>Light</h2>${md(column(readme, 'light'))}</div>
<div class="col dark"><h2>Dark</h2>${md(column(readme, 'dark'))}</div>`);
    }
    if (!url.startsWith('/profile/cards/') || url.includes('..')) throw new Error('not found');
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    res.end(await readFile(root + url.slice(1)));
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`preview: http://localhost:${port}`));

// README.md is HTML blocks separated by blank lines, which GitHub renders as paragraphs.
function md(text) {
  return text.split(/\n\s*\n/).filter(b => !b.startsWith('<!--')).map(b => `<p>${b}</p>`).join('\n');
}
