// Renders guide.html to Shadow-Owners-Guide.pdf (A4 landscape) and saves a PNG of each page for checking.
import puppeteer from 'puppeteer-core';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const here = import.meta.dirname;
const chrome = join(homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const previewDir = process.argv[2];
const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1123, height: 794, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(resolve(here, 'guide.html')).href, { waitUntil: 'networkidle0' });
await page.evaluateHandle('document.fonts.ready');
const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
if (broken.length) console.error('Images not loaded:', broken);
await page.pdf({ path: resolve(here, 'Shadow-Owners-Guide.pdf'), printBackground: true, preferCSSPageSize: true });
if (previewDir) {
  const pages = await page.$$('.page');
  for (const [i, el] of pages.entries()) await el.screenshot({ path: join(previewDir, `p${String(i + 1).padStart(2, '0')}.png`) });
  console.log(`${pages.length} pages`);
}
await browser.close();
