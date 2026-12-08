// Captures 2x screenshots of the company console loop for the client meeting
// deck: the company console (against sample-company-api.mjs) and the operator
// side of it (Requests inbox, Company console tab, against sample-api.mjs).
// The operator console runs on port 3002 with a random, throwaway password.
//
//   1. node marketing/client-meeting/sample-api.mjs 4010          (keep running)
//   2. node marketing/client-meeting/sample-company-api.mjs 4011  (fresh, keep running)
//   3. company_app dev server on 3003 with COMPANY_API_URL=http://localhost:4011
//   4. stop any other `next dev` in admin_app
//   5. node marketing/client-meeting/capture-company.mjs
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = join(ROOT, 'marketing/client-meeting/screens');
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
    for (let i = 0; i < 90; i++) {
        try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
        await settle(1000);
    }
    throw new Error(`${url} did not start`);
}

async function shoot(page, name, { fullPage = false, wait = 1200 } = {}) {
    await page.addStyleTag({ content: HIDE_DEV });
    await settle(wait);
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage });
    process.stdout.write(`saved ${name}\n`);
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
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
    page.on('dialog', (d) => d.accept());

    // ── Company console, as the owner of Seef Logistics ─────────────────────
    await page.goto(`${CO}/login`, { waitUntil: 'networkidle0' });
    await page.type('#company_code', 'SP-00002');
    await page.type('#email', 'omar@seeflogistics.example');
    await shoot(page, '10-company-login', { wait: 600 });
    await page.click('button[type=submit]');
    await page.waitForSelector('#code');
    await page.type('#code', '123456');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
    await shoot(page, '11-company-home');

    await page.goto(`${CO}/employees`, { waitUntil: 'networkidle0' });
    const invite = await page.$$('xpath/.//button[normalize-space()="Invite"]');
    if (invite[0]) { await invite[0].click(); await page.waitForSelector('[role=status]'); }
    await shoot(page, '12-company-employees');

    await page.goto(`${CO}/requests`, { waitUntil: 'networkidle0' });
    await shoot(page, '13-company-requests');

    await page.goto(`${CO}/checkin`, { waitUntil: 'networkidle0' });
    await shoot(page, '14-company-checkin');

    await page.goto(`${CO}/activity`, { waitUntil: 'networkidle0' });
    await shoot(page, '15-company-activity');

    // ── Operator console: the other end of the loop ─────────────────────────
    await waitFor(`${OP}/login`);
    const op = await browser.newPage();
    await op.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
    op.on('dialog', (d) => d.accept());
    await op.goto(`${OP}/login`, { waitUntil: 'networkidle0' });
    await op.type('#password', testPassword);
    await Promise.all([op.waitForNavigation({ waitUntil: 'networkidle0' }), op.click('button[type=submit]')]);

    await op.goto(`${OP}/requests`, { waitUntil: 'networkidle0' });
    await shoot(op, '16-operator-requests', { fullPage: true });

    await op.goto(`${OP}/clients/seef-logistics`, { waitUntil: 'networkidle0' });
    await op.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent?.trim() === 'Company console')?.click());
    await shoot(op, '17-operator-company-tab', { fullPage: true, wait: 2000 });

    await browser.close();
} finally {
    server.kill();
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
    freePort();
}
