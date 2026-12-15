// Phone-size screenshots of both consoles against the sample-data APIs, to check
// the layouts on small screens. Same setup as capture-company.mjs:
//
//   1. node marketing/client-meeting/sample-api.mjs 4010          (keep running)
//   2. node marketing/client-meeting/sample-company-api.mjs 4011  (keep running)
//   3. company_app on 3003 with COMPANY_API_URL=http://localhost:4011
//   4. node marketing/client-meeting/capture-mobile.mjs <outDir> [width]
//
// The operator console runs on port 3002 with a random, throwaway password.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'marketing/client-meeting/screens-mobile'));
const WIDTH = Number(process.argv[3] ?? 390);
const HEIGHT = 844;
const OP_PORT = 3002;
const OP = `http://localhost:${OP_PORT}`;
const CO = 'http://localhost:3003';
const CHROME = join(homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const testPassword = randomBytes(18).toString('hex');
const HIDE_DEV = 'nextjs-portal { display: none !important; }';
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
    if (process.platform !== 'win32') return;
    spawnSync('powershell', ['-NoProfile', '-Command',
        `Get-NetTCPConnection -LocalPort ${OP_PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { taskkill /PID $_.OwningProcess /T /F | Out-Null }`]);
}

async function waitFor(url) {
    for (let i = 0; i < 120; i++) {
        try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
        await settle(1000);
    }
    throw new Error(`${url} did not start`);
}

/** Saves a full-page shot and reports any element wider than the screen. */
async function shoot(page, name) {
    await page.addStyleTag({ content: HIDE_DEV });
    await settle(900);
    const overflow = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        const wide = [...document.querySelectorAll('body *')]
            .filter((el) => el.getBoundingClientRect().right > w + 1 && getComputedStyle(el).position !== 'fixed')
            .filter((el) => !el.closest('[data-scroll-x]'))
            .slice(0, 4)
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
        return { pageWidth: document.documentElement.scrollWidth, w, wide };
    });
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
    const flag = overflow.pageWidth > overflow.w ? `  WIDER THAN SCREEN (${overflow.pageWidth}px) ${overflow.wide.join(' ')}` : '';
    process.stdout.write(`saved ${name}${flag}\n`);
}

async function phone(browser) {
    const page = await browser.newPage();
    await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    page.on('dialog', (d) => d.accept());
    return page;
}

mkdirSync(OUT, { recursive: true });
freePort();
const server = spawn('npx', ['next', 'dev', '--port', String(OP_PORT)], {
    cwd: join(ROOT, 'admin_app'),
    shell: true,
    env: {
        ...process.env,
        ADMIN_SECRET: testPassword,
        AUTH_SECRET: randomBytes(24).toString('hex'),
        NEXTAUTH_SECRET: randomBytes(24).toString('hex'),
        NEXT_PUBLIC_API_URL: 'http://localhost:4010',
        NEXT_PUBLIC_COMPANY_CONSOLE_URL: 'https://company.octagonnine.com',
        AUTH_URL: OP,
    },
});
server.stderr.on('data', (d) => process.stderr.write(`[next] ${d}`));

try {
    await waitFor(`${CO}/login`);
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });

    // ── Company console ─────────────────────────────────────────────────────
    const co = await phone(browser);
    await co.goto(`${CO}/login`, { waitUntil: 'networkidle0' });
    await shoot(co, 'c00-login');
    await co.type('#company_code', 'SP-00002');
    await co.type('#email', 'omar@seeflogistics.example');
    await co.click('button[type=submit]');
    await co.waitForSelector('#code');
    await co.type('#code', '123456');
    await Promise.all([co.waitForNavigation({ waitUntil: 'networkidle0' }), co.click('button[type=submit]')]);
    await shoot(co, 'c01-home');
    const menu = await co.$('[data-menu-toggle]');
    if (menu) { await menu.click(); await shoot(co, 'c02-menu-open'); await menu.click(); }
    for (const [path, name] of [['/employees', 'c03-employees'], ['/phones', 'c04-phones'], ['/checkin', 'c05-checkin'],
        ['/billing', 'c06-billing'], ['/requests', 'c07-requests'], ['/activity', 'c08-activity'], ['/admins', 'c09-admins']]) {
        await co.goto(`${CO}${path}`, { waitUntil: 'networkidle0' });
        await shoot(co, name);
    }

    // ── Operator console ────────────────────────────────────────────────────
    await waitFor(`${OP}/login`);
    const op = await phone(browser);
    await op.goto(`${OP}/login`, { waitUntil: 'networkidle0' });
    await shoot(op, 'o00-login');
    await op.type('#password', testPassword);
    await Promise.all([op.waitForNavigation({ waitUntil: 'networkidle0' }), op.click('button[type=submit]')]);
    await shoot(op, 'o01-overview');
    const opMenu = await op.$('[data-menu-toggle]');
    if (opMenu) { await opMenu.click(); await shoot(op, 'o02-menu-open'); await opMenu.click(); }
    for (const [path, name] of [['/clients', 'o03-clients'], ['/clients/seef-logistics', 'o04-client-detail'],
        ['/clients/new', 'o05-add-client'], ['/requests', 'o06-requests'], ['/billing', 'o07-billing']]) {
        await op.goto(`${OP}${path}`, { waitUntil: 'networkidle0' });
        await shoot(op, name);
    }
    await op.goto(`${OP}/clients/seef-logistics`, { waitUntil: 'networkidle0' });
    for (const tab of ['Billing', 'Company console']) {
        await op.evaluate((t) => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent?.trim() === t)?.click(), tab);
        await shoot(op, `o08-client-tab-${tab.toLowerCase().replace(/\s+/g, '-')}`);
    }

    await browser.close();
} finally {
    server.kill();
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
    freePort();
}
