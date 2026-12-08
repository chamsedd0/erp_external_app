// Captures 2x screenshots of the operator console against the sample-data API
// for the client meeting deck. It starts its own console instance on port 3002
// with a random, throwaway admin password, so no real secret is involved.
//
//   1. node marketing/client-meeting/sample-api.mjs 4010   (keep running)
//   2. stop any other `next dev` in admin_app (one dev server per folder)
//   3. node marketing/client-meeting/capture-console.mjs
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = join(ROOT, 'marketing/client-meeting/screens');
const PORT = 3002;
const BASE = `http://localhost:${PORT}`;

/** Stop whatever is listening on PORT (Windows `npx` spawns a tree that `kill` misses). */
function freePort() {
    if (process.platform !== 'win32') return;
    spawnSync('powershell', ['-NoProfile', '-Command',
        `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { taskkill /PID $_.OwningProcess /T /F | Out-Null }`]);
}
freePort();
const CHROME = join(homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const testPassword = randomBytes(18).toString('hex');

const SHOTS = [
    { name: '01-overview', path: '/' },
    { name: '02-clients', path: '/clients' },
    { name: '03-client-detail', path: '/clients/gulf-ridge' },
    { name: '04-client-overdue', path: '/clients/al-noor-medical' },
    { name: '05-client-setup-pending', path: '/clients/riffa-retail' },
    { name: '06-billing', path: '/billing', fullPage: true },
    { name: '07-add-client', path: '/clients/new', fullPage: true },
];

mkdirSync(OUT, { recursive: true });

const server = spawn('npx', ['next', 'dev', '--port', String(PORT)], {
    cwd: join(ROOT, 'admin_app'),
    shell: true,
    env: {
        ...process.env,
        ADMIN_SECRET: testPassword,
        AUTH_SECRET: randomBytes(24).toString('hex'),
        NEXTAUTH_SECRET: randomBytes(24).toString('hex'),
        NEXT_PUBLIC_API_URL: 'http://localhost:4010',
        AUTH_URL: BASE,
    },
});
server.stdout.on('data', (d) => process.stdout.write(`[next] ${d}`));
server.stderr.on('data', (d) => process.stderr.write(`[next] ${d}`));

async function waitForServer() {
    for (let i = 0; i < 90; i++) {
        try {
            const r = await fetch(`${BASE}/login`);
            if (r.ok) return;
        } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('console did not start');
}

const settle = (ms) => new Promise((r) => setTimeout(r, ms));

try {
    await waitForServer();
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });

    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle0' });
    await settle(800);
    await page.screenshot({ path: join(OUT, '00-login.png') });
    await page.type('#password', testPassword);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);

    for (const shot of SHOTS) {
        await page.goto(`${BASE}${shot.path}`, { waitUntil: 'networkidle0' });
        await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
        await settle(1500); // page entrance + health checks
        await page.screenshot({ path: join(OUT, `${shot.name}.png`), fullPage: Boolean(shot.fullPage) });
        process.stdout.write(`saved ${shot.name}\n`);
    }

    // Client detail, Billing tab
    await page.goto(`${BASE}/clients/gulf-ridge`, { waitUntil: 'networkidle0' });
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent?.trim() === 'Billing')?.click());
    await settle(1200);
    await page.screenshot({ path: join(OUT, '08-client-billing-tab.png'), fullPage: true });

    await browser.close();
} finally {
    server.kill();
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
    freePort();
}
