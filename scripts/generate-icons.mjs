// Renders client/icon.svg to the PNG icons the web app manifest needs. Run after editing the
// SVG: `node scripts/generate-icons.mjs`. Uses Playwright's Chromium (already a dev dependency),
// so there's no image library to install. The PNGs are committed.
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../client/', import.meta.url);
const svg = await readFile(new URL('icon.svg', root), 'utf8');
const sizes = [
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
  ['icons/maskable-512.png', 512],
  ['icons/apple-touch-icon.png', 180],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, size] of sizes) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  await page.screenshot({ path: new URL(`public/${file}`, root).pathname });
  console.log(`wrote client/public/${file}`);
}
await browser.close();
