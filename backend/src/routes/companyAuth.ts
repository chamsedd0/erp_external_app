import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { resolveToSlug, tenantStore } from '../lib/tenantStore';
import { companyConsoleStore, normaliseEmail } from '../lib/companyConsoleStore';
import { signCompanyToken } from '../lib/companyAuth';
import { escapeHtml, sendEmail } from '../lib/mailer';
import { handle, httpError } from './companyHttp';

/**
 * Company console sign-in: company code + work email → 6-digit code by email
 * → company token. Public routes (no token needed).
 */
export const companyAuthRouter = Router();

// Sign-in is cheap to abuse, so it gets a tighter limit than the API as a whole.
const signInLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many sign-in attempts. Try again in a few minutes.' },
});
companyAuthRouter.use(signInLimiter);

const requestCodeSchema = z.object({
    company_code: z.string().trim().min(1).max(64),
    email: z.string().trim().email().max(254),
});

const verifySchema = requestCodeSchema.extend({
    code: z.string().trim().regex(/^\d{6}$/, 'The code is 6 digits.'),
});

const GENERIC_SENT = { success: true, message: 'If this email can sign in to that company, a code is on its way.' };

async function resolveCompany(code: string) {
    const tenantId = await resolveToSlug(code);
    if (!tenantId) return null;
    const tenant = await tenantStore.getTenant(tenantId);
    if (!tenant || tenant.subscription_status === 'cancelled') return null;
    return { tenantId, tenant };
}

function codeEmailHtml(name: string, companyName: string, code: string): string {
    return `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#1a1a1a">
            <p>Hello ${escapeHtml(name)},</p>
            <p>Your code to sign in to the ${escapeHtml(companyName)} console on Shadow:</p>
            <p style="font-size:28px;letter-spacing:6px;font-weight:bold">${code}</p>
            <p>It works for 10 minutes. If you did not ask for it, ignore this email.</p>
        </div>`;
}

// POST /company/auth/request-code
companyAuthRouter.post('/request-code', handle(async (req, res) => {
    const body = requestCodeSchema.parse(req.body);
    const company = await resolveCompany(body.company_code);
    // Same answer whether or not the company or admin exists, so the form
    // cannot be used to find out who has access.
    if (!company) return res.json(GENERIC_SENT);
    const admin = await companyConsoleStore.findAdminByEmail(company.tenantId, body.email);
    if (!admin) return res.json(GENERIC_SENT);

    const code = await companyConsoleStore.createCode(company.tenantId, admin.email);
    if (code) {
        await sendEmail({
            to: admin.email,
            subject: `Your ${company.tenant.name} console code`,
            html: codeEmailHtml(admin.name, company.tenant.name, code),
        });
    }
    return res.json(GENERIC_SENT);
}));

// POST /company/auth/verify
companyAuthRouter.post('/verify', handle(async (req, res) => {
    const body = verifySchema.parse(req.body);
    const company = await resolveCompany(body.company_code);
    const admin = company ? await companyConsoleStore.findAdminByEmail(company.tenantId, body.email) : null;
    if (!company || !admin) throw httpError(401, 'That code is not right, or it has expired.');

    const result = await companyConsoleStore.checkCode(company.tenantId, normaliseEmail(body.email), body.code);
    if (result === 'locked') throw httpError(429, 'Too many wrong codes. Ask for a new one.');
    if (result !== 'ok') throw httpError(401, 'That code is not right, or it has expired.');

    const signedIn = await companyConsoleStore.updateAdmin(company.tenantId, admin.id, { lastSignInAt: new Date().toISOString() }) ?? admin;
    await companyConsoleStore.logEvent(company.tenantId, { actor: admin.name, action: 'signed_in' });

    return res.json({
        token: signCompanyToken({ tenantId: company.tenantId, adminId: admin.id }),
        admin: { id: signedIn.id, name: signedIn.name, email: signedIn.email, role: signedIn.role },
        company: { name: company.tenant.name, code: company.tenant.subscription_number ?? null },
    });
}));
