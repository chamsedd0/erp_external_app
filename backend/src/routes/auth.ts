import { Router } from 'express';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { clearOdooClientCache, getOdooClient } from '../odoo/client';
import { describeOdooError } from '../lib/odooTarget';
import { listCompaniesWithEmployees, relationId } from '../lib/odooCompatibility';
import { tenantStore, TenantConfig, applyTenantDefaults, generateSubscriptionNumber, resolveToSlug, withSubscriptionNumberLock } from '../lib/tenantStore';
import { pushStore } from '../lib/pushStore';
import { notificationStore } from '../lib/notificationStore';
import { planStore, SubscriptionPlan } from '../lib/planStore';
import { getErrors, clearErrors } from '../lib/errorLog';
import { generateQuotationHTML } from '../lib/invoiceTemplate';
import { redisDel, redisGet, redisScan } from '../lib/redis';
import { getAuthenticatedEmployee } from '../lib/authContext';
import { portalAuthStore } from '../lib/portalAuthStore';
import { attendanceDeviceStore } from '../lib/attendanceDeviceStore';
import { getTenantBillingSnapshot } from '../lib/billing';
import { clearModelSchemaCache, getCustomFieldReport } from '../lib/schemaCache';
import { logAdminEvent } from '../lib/adminAuditStore';
import { MAX_CERTIFICATION_EMPLOYEES, runTenantCertification } from '../lib/certificationRunner';
import { certificationStore } from '../lib/certificationStore';

// ── Auth routes ───────────────────────────────────────────────────────────────

const authRouter = Router();

const loginSchema = z.object({
    employee_id: z.string().optional(),
    identifier: z.string().optional(),
    work_email: z.string().email().optional(),
    pin: z.string(),
    tenant_slug: z.string().optional(),
    tenant_code: z.string().optional(),
    tenant_subscription_number: z.string().optional(),
}).refine(d => d.tenant_slug || d.tenant_subscription_number || d.tenant_code, {
    message: 'tenant_slug, tenant_code, or tenant_subscription_number is required',
}).refine(d => d.employee_id || d.identifier || d.work_email, {
    message: 'employee_id, identifier, or work_email is required',
});

const activationStartSchema = z.object({
    tenant_code: z.string().optional(),
    tenant_slug: z.string().optional(),
    tenant_subscription_number: z.string().optional(),
    work_email: z.string().email(),
}).refine(d => d.tenant_code || d.tenant_slug || d.tenant_subscription_number, {
    message: 'tenant_code, tenant_slug, or tenant_subscription_number is required',
});

const activationVerifySchema = activationStartSchema.extend({
    otp: z.string().min(4).max(12),
    pin: z.string(),
});

const inviteVerifySchema = z.object({
    tenant_code: z.string().optional(),
    tenant_slug: z.string().optional(),
    tenant_subscription_number: z.string().optional(),
    invite_code: z.string().min(6),
    pin: z.string(),
}).refine(d => d.tenant_code || d.tenant_slug || d.tenant_subscription_number, {
    message: 'tenant_code, tenant_slug, or tenant_subscription_number is required',
});

async function resolveTenantCode(rawCode: string): Promise<string | null> {
    const direct = await resolveToSlug(rawCode).catch(() => null);
    if (direct) return direct;
    const trimmed = rawCode.trim();
    if (await tenantStore.getTenant(trimmed).catch(() => null)) return trimmed;
    const lower = trimmed.toLowerCase();
    if (await tenantStore.getTenant(lower).catch(() => null)) return lower;
    return null;
}

function tenantAccessDisabled(cfg: TenantConfig): boolean {
    return !cfg.enabled || ['suspended', 'cancelled', 'draft'].includes(cfg.subscription_status);
}

function signEmployeeToken(tenantId: string, employee: any) {
    return jwt.sign(
        {
            id: employee.id,
            name: employee.name,
            role: 'employee',
            tenantId,
        },
        config.jwtSecret,
        { expiresIn: '7d' }
    );
}

function formatLoginResponse(tenantId: string, employee: any) {
    return {
        token: signEmployeeToken(tenantId, employee),
        user: {
            id: employee.id,
            name: employee.name,
            department: employee.department_id ? employee.department_id[1] : null,
            job_title: employee.job_title,
            work_email: employee.work_email,
        },
    };
}

async function sendActivationEmail(to: string, otp: string, tenantName: string) {
    if (!config.resendApiKey) {
        if (process.env.NODE_ENV === 'production') {
            throw Object.assign(new Error('Email service not configured'), { statusCode: 503 });
        }
        console.log(`[activation] OTP for ${to} (${tenantName}): ${otp}`);
        return;
    }

    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${config.resendApiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            from: config.resendFromEmail,
            to,
            subject: `${tenantName} mobile app activation code`,
            html: `<p>Your activation code is <strong>${otp}</strong>. It expires in ${Math.floor(config.activationOtpTtlSeconds / 60)} minutes.</p>`,
        }),
    });

    if (!response.ok) {
        throw Object.assign(new Error('Email delivery failed'), { statusCode: 502 });
    }
}

async function loadEmployeeForLogin(
    tenantId: string,
    tenantConfig: TenantConfig,
    employeeId: number,
    workEmail?: string,
    fallbackName?: string
) {
    const client = getOdooClient(tenantId, tenantConfig);
    const uid = await client.authenticate();
    const employees: any = await client.searchRead(
        uid,
        'hr.employee',
        [['id', '=', employeeId]],
        ['id', 'name', 'department_id', 'job_title', 'work_email'],
        true
    ).catch(() => []);

    if (Array.isArray(employees) && employees[0]) return employees[0];
    return {
        id: employeeId,
        name: fallbackName ?? `Employee ${employeeId}`,
        department_id: null,
        job_title: null,
        work_email: workEmail ?? null,
    };
}

function classifyLoginOdooError(error: any): { status: number; message: string; reason: string } {
    const raw = String(error?.faultString || error?.faultMessage || error?.message || error || '').toLowerCase();
    if ((raw.includes('invalid field') || raw.includes('unknown field')) && (raw.includes('pin') || raw.includes('barcode'))) {
        return {
            status: 422,
            message: 'Employee portal credentials are not configured for this company. Please use first-time activation or contact your administrator.',
            reason: 'missing_employee_auth_fields',
        };
    }
    if (raw.includes('authentication failure') || raw.includes('access denied') || raw.includes('wrong login') || raw.includes('invalid database')) {
        return {
            status: 502,
            message: 'Company connection is not configured correctly. Please contact your administrator.',
            reason: 'tenant_odoo_auth_or_db',
        };
    }
    if (raw.includes('timeout') || raw.includes('etimedout') || raw.includes('econn') || raw.includes('enotfound') || raw.includes('certificate') || raw.includes('socket') || raw.includes('xml-rpc')) {
        return {
            status: 502,
            message: 'Company system is temporarily unavailable. Please try again later.',
            reason: 'tenant_odoo_unavailable',
        };
    }
    return {
        status: 502,
        message: 'Could not verify employee credentials with the company system. Please try again or contact your administrator.',
        reason: 'tenant_odoo_unknown',
    };
}

authRouter.post('/login', async (req, res) => {
    let tenantId: string | null = null;
    let stage = 'parse_input';
    try {
        const body = loginSchema.parse(req.body);

        // 1. Resolve tenant — accepts SP number (SP-XXXXX) or slug for backward compat
        stage = 'resolve_tenant';
        const rawCode = body.tenant_code ?? body.tenant_slug ?? body.tenant_subscription_number!;
        tenantId = await resolveTenantCode(rawCode);
        if (!tenantId) return res.status(401).json({ error: 'Unknown company code' });

        stage = 'load_tenant';
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) {
            return res.status(401).json({ error: 'Unknown company code' });
        }

        // 2. Reject login if tenant is disabled / suspended / cancelled / draft
        if (tenantAccessDisabled(tenantConfig)) {
            return res.status(403).json({ error: 'Account access is currently disabled. Please contact your administrator.' });
        }

        const identifier = (body.work_email ?? body.identifier ?? body.employee_id ?? '').trim();
        const portalEmail = identifier.includes('@') ? identifier : body.work_email;
        if (portalEmail) {
            stage = 'portal_credential_lookup';
            const credential = await portalAuthStore.getCredentialByEmail(tenantId, portalEmail);
            if (await portalAuthStore.verifyCredential(credential, body.pin)) {
                stage = 'portal_employee_load';
                const employee = await loadEmployeeForLogin(tenantId, tenantConfig, credential!.employeeId, credential?.workEmail, credential?.name);
                return res.json(formatLoginResponse(tenantId, employee));
            }
        }

        // 3. Max employee check — based on persistent app registrations.
        const plan = await planStore.getPlan(tenantConfig.subscription_plan).catch(() => null);
        const maxEmployees = plan?.max_employees ?? { starter: 10, professional: 50, enterprise: 0 }[tenantConfig.subscription_plan] ?? 10;

        if (maxEmployees > 0) {
            const empId = parseInt(identifier, 10);
            const registeredUsers = await Promise.resolve(pushStore.listRegisteredUsersForTenant?.(tenantId) ?? []).catch(() => []);
            const registeredIds = new Set(registeredUsers.map(user => user.employeeId));
            if (!isNaN(empId) && !registeredIds.has(empId) && registeredIds.size >= maxEmployees) {
                return res.status(403).json({
                    error: 'Employee limit reached for this subscription plan. Contact your administrator.',
                });
            }
        }

        const client = getOdooClient(tenantId, tenantConfig);

        // 4. Authenticate Admin to get UID
        stage = 'odoo_authenticate';
        const uid = await client.authenticate();

        // 5. Search for Employee
        stage = 'odoo_employee_search';
        const employees: any = await client.searchEmployee(uid, identifier, body.pin);

        if (!employees || employees.length === 0) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        res.json(formatLoginResponse(tenantId, employees[0]));

    } catch (error) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        const classified = classifyLoginOdooError(error);
        console.error('[auth/login] failed', {
            stage,
            tenantId,
            reason: classified.reason,
            message: error instanceof Error ? error.message : String((error as any)?.faultString || error),
        });
        res.status(classified.status).json({ error: classified.message });
    }
});

/** GET /auth/tenant/:code — public, returns display info only (no credentials).
 *  Accepts SP number (SP-XXXXX) or slug. Returns subscription_number — never the slug. */
authRouter.get('/tenant/:code', async (req, res) => {
    const slug = await resolveTenantCode(req.params.code);
    if (!slug) return res.status(404).json({ error: 'Company not found' });
    const cfg = await tenantStore.getTenant(slug);
    if (!cfg) return res.status(404).json({ error: 'Company not found' });
    res.json({
        name: cfg.name,
        hr_email: cfg.hr_email,
        // Return the SP number so the mobile app stores it — never expose the internal slug
        subscription_number: cfg.subscription_number || req.params.code.toUpperCase(),
    });
});

// ── Push Notification Token Management ───────────────────────────────────────

authRouter.post('/activation/start', async (req, res) => {
    try {
        const body = activationStartSchema.parse(req.body);
        const rawCode = body.tenant_code ?? body.tenant_slug ?? body.tenant_subscription_number!;
        const tenantId = await resolveTenantCode(rawCode);
        const generic = { success: true, message: 'If this email can be activated, a code has been sent.' };
        if (!tenantId) return res.json(generic);

        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig || tenantAccessDisabled(tenantConfig)) return res.json(generic);

        const client = getOdooClient(tenantId, tenantConfig);
        const uid = await client.authenticate();
        const email = portalAuthStore.normaliseEmail(body.work_email);
        const employees: any = await client.searchRead(
            uid,
            'hr.employee',
            [['work_email', '=', email]],
            ['id', 'name', 'department_id', 'job_title', 'work_email'],
            true
        ).catch(() => []);

        if (!Array.isArray(employees) || employees.length !== 1) {
            return res.json(generic);
        }

        const employee = employees[0];
        const { otp } = await portalAuthStore.createOtp(tenantId, employee.id, email, employee.name);
        await sendActivationEmail(email, otp, tenantConfig.name);
        res.json(process.env.NODE_ENV === 'production' ? generic : { ...generic, dev_otp: otp });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        const statusCode = error?.statusCode ?? 500;
        res.status(statusCode).json({ error: statusCode === 500 ? 'Internal server error' : error.message });
    }
});

authRouter.post('/activation/verify', async (req, res) => {
    try {
        const body = activationVerifySchema.parse(req.body);
        const rawCode = body.tenant_code ?? body.tenant_slug ?? body.tenant_subscription_number!;
        const tenantId = await resolveTenantCode(rawCode);
        if (!tenantId) return res.status(401).json({ error: 'Invalid activation code' });

        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig || tenantAccessDisabled(tenantConfig)) {
            return res.status(403).json({ error: 'Account access is currently disabled. Please contact your administrator.' });
        }

        const pinError = portalAuthStore.validatePinPolicy(body.pin);
        if (pinError) return res.status(400).json({ error: pinError });

        const otp = await portalAuthStore.verifyOtp(tenantId, body.work_email, body.otp);
        if (!otp) return res.status(401).json({ error: 'Invalid or expired activation code' });

        await portalAuthStore.saveCredential({
            tenantId,
            employeeId: otp.employeeId,
            workEmail: otp.workEmail,
            name: otp.name,
            pin: body.pin,
        });

        const employee = await loadEmployeeForLogin(tenantId, tenantConfig, otp.employeeId, otp.workEmail, otp.name);
        res.json(formatLoginResponse(tenantId, employee));
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        res.status(500).json({ error: 'Internal server error' });
    }
});

authRouter.post('/activation/invite', async (req, res) => {
    try {
        const body = inviteVerifySchema.parse(req.body);
        const rawCode = body.tenant_code ?? body.tenant_slug ?? body.tenant_subscription_number!;
        const tenantId = await resolveTenantCode(rawCode);
        if (!tenantId) return res.status(401).json({ error: 'Invalid invite code' });

        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig || tenantAccessDisabled(tenantConfig)) {
            return res.status(403).json({ error: 'Account access is currently disabled. Please contact your administrator.' });
        }

        const pinError = portalAuthStore.validatePinPolicy(body.pin);
        if (pinError) return res.status(400).json({ error: pinError });

        const invite = await portalAuthStore.consumeInvite(tenantId, body.invite_code);
        if (!invite) return res.status(401).json({ error: 'Invalid or expired invite code' });

        await portalAuthStore.saveCredential({
            tenantId,
            employeeId: invite.employeeId,
            workEmail: invite.workEmail,
            name: invite.name,
            pin: body.pin,
        });

        const employee = await loadEmployeeForLogin(tenantId, tenantConfig, invite.employeeId, invite.workEmail, invite.name);
        res.json(formatLoginResponse(tenantId, employee));
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Accepts SP number (tenant_code) or legacy tenant_slug for backward compat
const pushTokenSchema = z.object({
    employee_id: z.number().optional(),
    token: z.string().min(1),
    tenant_code: z.string().optional(),                // preferred: SP number
    tenant_subscription_number: z.string().optional(), // alias
    tenant_slug: z.string().optional(),                // backward compat (old app versions)
});

/**
 * POST /auth/push-token
 * Saves an Expo push token for the given employee.
 * Called from the frontend after the user grants notification permission.
 */
authRouter.post('/push-token', async (req, res) => {
    try {
        const body = pushTokenSchema.parse(req.body);
        const auth = getAuthenticatedEmployee(req);
        await pushStore.saveToken(auth.tenantId, auth.employeeId, body.token);
        res.json({ success: true });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        console.error('Save Push Token Error:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * DELETE /auth/push-token
 * Removes the Expo push token for the given employee.
 * Called on logout so the device no longer receives notifications.
 */
authRouter.delete('/push-token', async (req, res) => {
    try {
        const auth = getAuthenticatedEmployee(req);
        await pushStore.removeToken(auth.tenantId, auth.employeeId);
        res.json({ success: true });
    } catch (error: any) {
        console.error('Delete Push Token Error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ── Admin routes ──────────────────────────────────────────────────────────────

authRouter.delete('/registration', async (req, res) => {
    try {
        const auth = getAuthenticatedEmployee(req);
        await pushStore.deleteRegistration(auth.tenantId, auth.employeeId);
        res.json({ success: true });
    } catch (error: any) {
        console.error('Delete Registration Error:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * DELETE /auth/account
 * Permanently deletes everything Shadow stores for the authenticated
 * employee: portal credential (PIN hash + email index), push token, app
 * registration, request cache, and notification history. The hr.employee
 * record lives in the employer's Odoo and is not touched — HR is notified
 * by email so employer-side requests can follow their own process.
 * Required by Apple 5.1.1(v) and Google Play's account-deletion policy.
 */
authRouter.delete('/account', async (req, res) => {
    try {
        const auth = getAuthenticatedEmployee(req);
        const { tenantId, employeeId } = auth;

        await portalAuthStore.deleteCredential(tenantId, employeeId);
        await pushStore.deleteRegistration(tenantId, employeeId);
        await redisDel(`shadow:t:${tenantId}:req_cache:${employeeId}`).catch(() => undefined);
        await notificationStore.deleteForEmployee(tenantId, employeeId).catch(() => undefined);
        await attendanceDeviceStore.reset(tenantId, employeeId).catch(() => undefined);

        // Best-effort HR notification — deletion must succeed even if email fails.
        try {
            const tenantConfig = await tenantStore.getTenant(tenantId);
            if (tenantConfig?.hr_email && config.resendApiKey) {
                await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${config.resendApiKey}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        from: config.resendFromEmail,
                        to: tenantConfig.hr_email,
                        subject: `Shadow account deleted — employee #${employeeId}`,
                        html: `<p>Employee #${employeeId}${auth.name ? ` (${auth.name})` : ''} deleted their Shadow app account. All app data (sign-in credential, push token, check-in phone link, cached requests, notification history) has been removed. Their HR record in Odoo is unaffected. They will need a new invitation to use the app again.</p>`,
                    }),
                });
            }
        } catch (emailError) {
            console.error('Account deletion HR email failed:', emailError);
        }

        res.json({ success: true });
    } catch (error: any) {
        const status = error?.statusCode ?? 500;
        console.error('Delete Account Error:', error);
        res.status(status).json({ error: error.message });
    }
});

const adminRouter = Router();

/** Full schema for creating or replacing a tenant (all fields) */
const tenantBodySchema = z.object({
    slug: z.string().min(1),
    name: z.string().min(1),
    hr_email: z.string().email(),
    odoo_url: z.union([z.string().url(), z.literal('')]).default(''),
    odoo_db: z.string().default(''),
    odoo_username: z.string().default(''),
    odoo_password: z.string().default(''),

    contact_name: z.string().default(''),
    contact_email: z.string().email().optional().or(z.literal('')),
    contact_phone: z.string().optional(),

    subscription_plan: z.string().min(1).default('starter'),
    subscription_status: z.enum(['trial', 'active', 'overdue', 'suspended', 'cancelled', 'draft']).default('draft'),
    subscription_start: z.string().default(() => new Date().toISOString().split('T')[0]),
    subscription_renewal: z.string().default(''),
    monthly_amount: z.number().min(0).default(0),
    max_employees: z.number().int().min(0).default(0).optional(),
    billing_frequency: z.enum(['monthly', 'quarterly', 'yearly']).default('monthly'),

    attendance_geofence_enabled: z.boolean().optional(),
    attendance_default_radius_m: z.number().int().min(10).max(5000).optional(),
    attendance_require_biometric: z.boolean().optional(),

    enabled: z.boolean().default(true),
    notes: z.string().optional(),
    subscription_number: z.string().optional(),
});

/** Partial schema for PUT (all fields optional except slug comes from params) */
const tenantUpdateSchema = tenantBodySchema.omit({ slug: true }).partial();

/** Strip credentials from a tenant record before returning to the admin UI */
function safeTenant(slug: string, cfg: TenantConfig) {
    const { odoo_password, odoo_username, ...safe } = cfg;
    // The credentials never leave the backend; the console only learns whether they are set.
    return { slug, ...safe, has_odoo_login: Boolean(odoo_username && odoo_password) };
}

async function safeTenantWithBilling(slug: string, cfg: TenantConfig, plan?: SubscriptionPlan | null) {
    const billing = await getTenantBillingSnapshot(slug, cfg, plan);
    return { ...safeTenant(slug, cfg), ...billing };
}

const createInviteSchema = z.object({
    employee_id: z.number().int().positive(),
});

// ── POST /admin/tenants — register or update a tenant ─────────────────────────
adminRouter.post('/tenants', async (req, res) => {
    try {
        const { slug, ...fields } = tenantBodySchema.parse(req.body);
        const existing = await tenantStore.getTenant(slug);

        const cfg = applyTenantDefaults({
            ...existing,
            ...fields,
            subscription_number: fields.subscription_number ?? existing?.subscription_number ?? '',
            created_at: existing?.created_at ?? new Date().toISOString(),
        });
        await tenantStore.saveTenant(slug, cfg);
        clearOdooClientCache(slug);
        await logAdminEvent({ action: existing ? 'tenant.updated_via_create' : 'tenant.created', tenantId: slug, details: { status: cfg.subscription_status, plan: cfg.subscription_plan } });
        res.json({ success: true, slug, subscription_number: cfg.subscription_number || undefined });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).issues ?? (error as any).errors });
        }
        console.error('Save Tenant Error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants — list all tenants ─────────────────────────────────────
adminRouter.get('/tenants', async (_req, res) => {
    try {
        const tenants = await tenantStore.listTenants();
        const plans = await planStore.listPlans().catch(() => [] as SubscriptionPlan[]);
        const planMap = new Map(plans.map(plan => [plan.id, plan]));
        const safe = await Promise.all(
            Object.entries(tenants).map(([slug, cfg]) => safeTenantWithBilling(slug, cfg, planMap.get(cfg.subscription_plan)))
        );
        res.json(safe);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug — single tenant detail ───────────────────────────
adminRouter.get('/tenants/:slug', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const plan = await planStore.getPlan(cfg.subscription_plan).catch(() => null);
        res.json(await safeTenantWithBilling(req.params.slug, cfg, plan));
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── PUT /admin/tenants/:slug — update a tenant ────────────────────────────────
adminRouter.put('/tenants/:slug', async (req, res) => {
    try {
        const existing = await tenantStore.getTenant(req.params.slug);
        if (!existing) return res.status(404).json({ error: 'Tenant not found' });

        const updates = tenantUpdateSchema.parse(req.body);

        // Zod .partial() returns undefined for absent optional fields.
        // Spreading those undefined values would overwrite existing credentials with undefined,
        // which applyTenantDefaults then converts to ''. Strip them first.
        const cleanUpdates = Object.fromEntries(
            Object.entries(updates).filter(([, v]) => v !== undefined)
        ) as typeof updates;

        const merged = applyTenantDefaults({
            ...existing,
            ...cleanUpdates,
            subscription_number: cleanUpdates.subscription_number ?? existing.subscription_number ?? '',
        });
        await tenantStore.saveTenant(req.params.slug, merged);
        clearOdooClientCache(req.params.slug);
        await logAdminEvent({ action: 'tenant.updated', tenantId: req.params.slug, details: { changed_fields: Object.keys(cleanUpdates) } });
        const plan = await planStore.getPlan(merged.subscription_plan).catch(() => null);
        res.json({ success: true, tenant: await safeTenantWithBilling(req.params.slug, merged, plan) });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).issues ?? (error as any).errors });
        }
        res.status(500).json({ error: error.message });
    }
});

// ── DELETE /admin/tenants/:slug — remove a tenant ─────────────────────────────
adminRouter.delete('/tenants/:slug', async (req, res) => {
    try {
        const existing = await tenantStore.getTenant(req.params.slug);
        if (!existing) return res.status(404).json({ error: 'Tenant not found' });
        if (existing.subscription_number) {
            const archived = applyTenantDefaults({
                ...existing,
                subscription_status: 'cancelled',
                enabled: false,
            });
            await tenantStore.saveTenant(req.params.slug, archived);
            clearOdooClientCache(req.params.slug);
            await logAdminEvent({ action: 'tenant.archived', tenantId: req.params.slug, details: { subscription_number: existing.subscription_number } });
            return res.json({ success: true, archived: true });
        }
        await tenantStore.deleteTenant(req.params.slug);
        clearOdooClientCache(req.params.slug);
        await logAdminEvent({ action: 'tenant.deleted', tenantId: req.params.slug });
        res.json({ success: true, deleted: true });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── POST /admin/health/probe — test Odoo credentials without a saved tenant ────
const probeSchema = z.object({
    odoo_url: z.string().url(),
    odoo_db: z.string().min(1),
    odoo_username: z.string().min(1),
    odoo_password: z.string().min(1),
});

adminRouter.post('/health/probe', async (req, res) => {
    try {
        const { odoo_url, odoo_db, odoo_username, odoo_password } = probeSchema.parse(req.body);
        const cfg = applyTenantDefaults({ odoo_url, odoo_db, odoo_username, odoo_password });
        const client = getOdooClient('_probe', cfg);
        const start = Date.now();
        try {
            const uid = await client.authenticate();
            const version = await client.getVersion().catch(() => null);
            res.json({ ok: true, odoo_version: version, latency_ms: Date.now() - start, uid });
        } catch (odooErr: unknown) {
            res.json({ ok: false, error: describeOdooError(odooErr), latency_ms: Date.now() - start });
        }
    } catch (error: any) {
        if (error instanceof z.ZodError)
            return res.status(400).json({ error: 'Invalid input', details: error.issues });
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/health — probe Odoo connectivity ─────────────────
adminRouter.get('/tenants/:slug/health', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const client = getOdooClient(req.params.slug, cfg);
        const start = Date.now();
        try {
            const uid = await client.authenticate();
            const version = await client.getVersion().catch(() => null);
            res.json({ ok: true, odoo_version: version, latency_ms: Date.now() - start, uid });
        } catch (odooErr: unknown) {
            res.json({ ok: false, error: describeOdooError(odooErr), latency_ms: Date.now() - start });
        }
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/odoo-employees — pick a test employee ──────────
// Lists the client's Odoo employees so an operator can choose one for the
// go-live test. Only says whether a barcode / PIN exists, never their values.
const ODOO_EMPLOYEE_PICKER_LIMIT = 50;

adminRouter.get('/tenants/:slug/odoo-employees', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
        const companyId = Number.parseInt(String(req.query.company_id ?? ''), 10);
        const domain: unknown[] = query ? ['|', ['name', 'ilike', query], ['work_email', 'ilike', query]] : [];
        if (Number.isInteger(companyId) && companyId > 0) domain.push(['company_id', '=', companyId]);
        try {
            const client = getOdooClient(req.params.slug, cfg);
            const uid = await client.authenticate();
            const rows: any = await client.searchRead(
                uid, 'hr.employee', domain,
                ['id', 'name', 'work_email', 'job_title', 'company_id', 'barcode', 'pin'],
                { silent: true, limit: ODOO_EMPLOYEE_PICKER_LIMIT },
            );
            const employees = (Array.isArray(rows) ? rows : []).map((row: any) => ({
                id: row.id,
                name: row.name,
                work_email: row.work_email || null,
                job_title: row.job_title || null,
                company_id: relationId(row.company_id),
                company_name: Array.isArray(row.company_id) ? String(row.company_id[1] ?? '') || null : null,
                has_barcode: Boolean(row.barcode),
                has_pin: Boolean(row.pin),
            }));
            res.json({ employees });
        } catch (odooErr: unknown) {
            res.status(502).json({ error: describeOdooError(odooErr) });
        }
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/odoo-companies — companies for the go-live test ──
// Every company the saved Odoo login can see, and whether it has employees, so
// the console can ask for one tested employee per company that uses the app.
adminRouter.get('/tenants/:slug/odoo-companies', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        try {
            const client = getOdooClient(req.params.slug, cfg);
            const uid = await client.authenticate();
            res.json({ companies: await listCompaniesWithEmployees(client, uid) });
        } catch (odooErr: unknown) {
            res.status(502).json({ error: describeOdooError(odooErr) });
        }
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/stats — per-tenant metrics ──────────────────────
adminRouter.get('/tenants/:slug/stats', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const slug = req.params.slug;

        const plan = await planStore.getPlan(cfg.subscription_plan).catch(() => null);
        const billing = await getTenantBillingSnapshot(slug, cfg, plan);

        // Count notifications
        const notifKey = `shadow:t:${slug}:notifications`;
        let notifications: any[] = [];
        try {
            const raw = await redisGet(notifKey);
            notifications = raw ? JSON.parse(raw) : [];
        } catch { /* ignore */ }

        const notifications_total = notifications.length;
        const notifications_unread = notifications.filter((n: any) => !n.read).length;

        // Last sync: find the newest updatedAt in request cache keys for this tenant
        let last_sync: string | null = null;
        try {
            const cacheKeys = await redisScan(`shadow:t:${slug}:req_cache:*`);
            if (cacheKeys.length > 0) {
                const times: number[] = [];
                for (const key of cacheKeys.slice(0, 20)) { // sample up to 20
                    const raw = await redisGet(key).catch(() => null);
                    if (!raw) continue;
                    const cache = JSON.parse(raw) as Record<string, { updated_at?: string }>;
                    for (const entry of Object.values(cache)) {
                        if (entry.updated_at) times.push(new Date(entry.updated_at).getTime());
                    }
                }
                if (times.length > 0) last_sync = new Date(Math.max(...times)).toISOString();
            }
        } catch { /* ignore */ }

        res.json({ ...billing, notifications_total, notifications_unread, last_sync });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/devices — list registered push token devices ─────
adminRouter.get('/tenants/:slug/devices', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const devices = await pushStore.listDevicesForTenant(req.params.slug);
        res.json(devices);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/notifications — paginated notification history ───
adminRouter.get('/tenants/:slug/activations', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const activations = await portalAuthStore.listCredentials(req.params.slug);
        res.json({ activations });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

adminRouter.post('/tenants/:slug/invites', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const body = createInviteSchema.parse(req.body);

        let employee: any = null;
        try {
            const client = getOdooClient(req.params.slug, cfg);
            const uid = await client.authenticate();
            const employees: any = await client.searchRead(
                uid,
                'hr.employee',
                [['id', '=', body.employee_id]],
                ['id', 'name', 'work_email'],
                true
            );
            employee = Array.isArray(employees) ? employees[0] : null;
        } catch {
            employee = null;
        }

        const invite = await portalAuthStore.createInvite({
            tenantId: req.params.slug,
            employeeId: body.employee_id,
            workEmail: employee?.work_email || undefined,
            name: employee?.name || undefined,
        });

        res.json({
            invite_code: invite.code,
            employee_id: invite.employeeId,
            work_email: invite.workEmail,
            name: invite.name,
            expires_at: invite.expiresAt,
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        res.status(500).json({ error: error.message });
    }
});

adminRouter.get('/tenants/:slug/notifications', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const limit = Math.min(parseInt(String(req.query.limit ?? '50'), 10), 200);
        const offset = parseInt(String(req.query.offset ?? '0'), 10);
        const result = await notificationStore.listAllForTenant(req.params.slug, limit, offset);
        res.json(result);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── GET /admin/tenants/:slug/errors — error log ───────────────────────────────
adminRouter.get('/tenants/:slug/errors', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const errors = await getErrors(req.params.slug);
        res.json({ errors });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── DELETE /admin/tenants/:slug/errors — clear error log ─────────────────────
adminRouter.delete('/tenants/:slug/errors', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        await clearErrors(req.params.slug);
        res.json({ success: true });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── POST /admin/tenants/:slug/send-quotation — send service quotation via Resend
adminRouter.post('/tenants/:slug/send-quotation', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        if (!cfg.contact_email) return res.status(400).json({ error: 'Tenant has no contact email configured' });
        if (!config.resendApiKey) return res.status(503).json({ error: 'Email service not configured (RESEND_API_KEY missing)' });

        const now = new Date();
        const billingPeriod = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const subNum = cfg.subscription_number || req.params.slug.toUpperCase();
        const quotationNumber = `QUO-${subNum}-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

        // Quotation valid for 30 days
        const validUntil = new Date(now.getTime() + 30 * 86400000).toISOString().split('T')[0];

        // Get plan name and compute effective amount
        const plan = await planStore.getPlan(cfg.subscription_plan).catch(() => null);
        const planName = plan?.name ?? (cfg.subscription_plan.charAt(0).toUpperCase() + cfg.subscription_plan.slice(1));

        const billing = await getTenantBillingSnapshot(req.params.slug, cfg, plan);
        let quotationAmount = billing.billing_monthly_amount;
        let activeEmployees: number | undefined;
        let pricePerEmployee: number | undefined;
        if (plan?.pricing_model === 'per_employee' && plan.price_per_employee) {
            activeEmployees = billing.registered_app_users;
            pricePerEmployee = plan.price_per_employee;
        }

        const html = generateQuotationHTML({
            tenantName: cfg.name,
            subscriptionNumber: subNum,
            planName,
            billingFrequency: cfg.billing_frequency ?? 'monthly',
            amount: quotationAmount,
            billingPeriod,
            validUntil,
            contactName: cfg.contact_name,
            contactEmail: cfg.contact_email,
            quotationNumber,
            activeEmployees,
            pricePerEmployee,
        });

        const emailRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${config.resendApiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: config.resendFromEmail,
                to: cfg.contact_email,
                subject: `Service Quotation ${quotationNumber} — ${cfg.name}`,
                html,
            }),
        });

        if (!emailRes.ok) {
            const err = await emailRes.json().catch(() => ({ message: 'Unknown error' }));
            return res.status(502).json({ error: 'Email delivery failed', details: err });
        }

        const result = await emailRes.json();
        res.json({ status: 'sent', quotation_number: quotationNumber, email_id: result.id });
    } catch (error: any) {
        console.error('Send Quotation Error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ── Tenant certification ─────────────────────────────────────────────────────
const certificationEmployeeSchema = z.object({
    label: z.string().max(80).optional(),
    identifier: z.string().min(1),
    pin: z.string().optional(),
    work_email: z.string().email().optional(),
    login_method: z.enum(['odoo_employee', 'barcode_pin', 'employee_id_pin', 'work_email_pin', 'activation_invite']),
});

const certificationRunSchema = z.object({
    mode: z.enum(['safe', 'write']).default('safe'),
    employees: z.array(certificationEmployeeSchema).min(1).max(MAX_CERTIFICATION_EMPLOYEES),
    options: z.object({
        include_attachments: z.boolean().optional(),
        include_wrong_company_tests: z.boolean().optional(),
        include_optional_modules: z.boolean().optional(),
    }).optional(),
});

const certificationOverrideSchema = z.object({
    run_id: z.string().min(1),
    note: z.string().min(10),
});

adminRouter.post('/tenants/:slug/certification/run', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const body = certificationRunSchema.parse(req.body);
        await logAdminEvent({
            action: 'certification.started',
            tenantId: req.params.slug,
            details: { mode: body.mode, employee_count: body.employees.length },
        });

        const run = await runTenantCertification(req.params.slug, cfg, body);
        await certificationStore.saveRun(run);
        await logAdminEvent({
            action: run.status === 'fail' ? 'certification.failed' : 'certification.completed',
            tenantId: req.params.slug,
            details: { run_id: run.id, mode: run.mode, status: run.status, summary: run.summary },
        });
        res.json(run);
    } catch (error: any) {
        if (error instanceof z.ZodError)
            return res.status(400).json({ error: 'Invalid input', details: error.issues });
        await logAdminEvent({
            action: 'certification.failed',
            tenantId: req.params.slug,
            details: { error: String(error?.message ?? error) },
        });
        res.status(error.statusCode ?? 500).json({ error: error.message });
    }
});

adminRouter.get('/tenants/:slug/certification/latest', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        res.json({ run: await certificationStore.getLatest(req.params.slug) });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

adminRouter.get('/tenants/:slug/certification/runs', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        res.json({ runs: await certificationStore.listRuns(req.params.slug) });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

adminRouter.post('/tenants/:slug/certification/override', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const body = certificationOverrideSchema.parse(req.body);
        const run = await certificationStore.getRun(req.params.slug, body.run_id);
        if (!run) return res.status(404).json({ error: 'Certification run not found' });
        const override = await certificationStore.saveOverride(req.params.slug, body.run_id, body.note);
        await logAdminEvent({
            action: 'certification.override_approved',
            tenantId: req.params.slug,
            details: { run_id: body.run_id, note: body.note },
        });
        res.json({ success: true, override });
    } catch (error: any) {
        if (error instanceof z.ZodError)
            return res.status(400).json({ error: 'Invalid input', details: error.issues });
        res.status(error.statusCode ?? 500).json({ error: error.message });
    }
});

adminRouter.get('/tenants/:slug/certification/:runId', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const run = await certificationStore.getRun(req.params.slug, req.params.runId);
        if (!run) return res.status(404).json({ error: 'Certification run not found' });
        res.json(run);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── POST /admin/tenants/:slug/activate — generate SP#, draft moves to trial ──
const activateSchema = z.object({
    subscription_start: z.string().optional(),
    subscription_renewal: z.string().optional(),
});

adminRouter.post('/tenants/:slug/activate', async (req, res) => {
    try {
        const existing = await tenantStore.getTenant(req.params.slug);
        if (!existing) return res.status(404).json({ error: 'Tenant not found' });

        const data = activateSchema.parse(req.body);

        const requiresCertificationGate = existing.subscription_status === 'draft' || !existing.subscription_number;
        if (requiresCertificationGate) {
            const latestCertification = await certificationStore.getLatest(req.params.slug);
            if (!latestCertification) {
                return res.status(422).json({ error: 'Tenant activation requires a PASS or WARN certification run.' });
            }
            if (latestCertification.status === 'fail') {
                const override = await certificationStore.getOverride(req.params.slug, latestCertification.id);
                if (!override) {
                    return res.status(422).json({
                        error: 'Latest certification failed. Activation requires a force-approval override note.',
                        run_id: latestCertification.id,
                    });
                }
            }
        }

        const today = new Date().toISOString().split('T')[0];
        const start = data.subscription_start || existing.subscription_start || today;
        const freq = existing.billing_frequency ?? 'monthly';

        let renewal = data.subscription_renewal || existing.subscription_renewal;
        if (!renewal) {
            const d = new Date(start + 'T12:00:00');
            if (freq === 'monthly') d.setMonth(d.getMonth() + 1);
            else if (freq === 'quarterly') d.setMonth(d.getMonth() + 3);
            else d.setFullYear(d.getFullYear() + 1);
            renewal = d.toISOString().split('T')[0];
        }

        const subNum = await withSubscriptionNumberLock(async () => {
            const current = await tenantStore.getTenant(req.params.slug);
            if (!current) throw Object.assign(new Error('Tenant not found'), { statusCode: 404 });

            const assigned = current.subscription_number || await generateSubscriptionNumber();
            const updated = applyTenantDefaults({
                ...current,
                subscription_number: assigned,
                // Only a draft moves to trial; a client saved as trial or active keeps its status.
                subscription_status: current.subscription_status === 'draft' ? 'trial' : current.subscription_status,
                subscription_start: start,
                subscription_renewal: renewal,
            });
            await tenantStore.saveTenant(req.params.slug, updated);
            return assigned;
        });
        clearOdooClientCache(req.params.slug);
        await logAdminEvent({ action: 'tenant.activated', tenantId: req.params.slug, details: { subscription_number: subNum } });
        res.json({ success: true, subscription_number: subNum });
    } catch (error: any) {
        if (error instanceof z.ZodError)
            return res.status(400).json({ error: 'Invalid input', details: error.issues });
        res.status(error.statusCode ?? 500).json({ error: error.message });
    }
});

// ── GET /admin/stats — platform-wide metrics ──────────────────────────────────
const diagnosticModels = [
    'hr.expense',
    'maintenance.request',
    'helpdesk.ticket',
    'account.analytic.line',
    'hr.leave',
    'hr.attendance',
    'hr.attendance.overtime',
];

const schemaRefreshSchema = z.object({
    model: z.string().optional(),
});

adminRouter.get('/tenants/:slug/diagnostics', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const client = getOdooClient(req.params.slug, cfg);
        const diagnostics: Record<string, any> = {
            tenant: req.params.slug,
            odoo: { ok: false },
            schemas: {},
            monitor: null,
        };

        let uid = 0;
        try {
            const started = Date.now();
            uid = await client.authenticate();
            const version = await client.getVersion().catch(() => null);
            diagnostics.odoo = { ok: true, version, latency_ms: Date.now() - started };
        } catch (error: any) {
            diagnostics.odoo = { ok: false, error: error.message };
        }

        if (uid) {
            for (const model of diagnosticModels) {
                diagnostics.schemas[model] = await getCustomFieldReport(req.params.slug, client, uid, model)
                    .catch((error: any) => ({
                        custom_fields: {},
                        schema_available: false,
                        unsupported_fields: {},
                        unsupported_required_fields: {},
                        schema_cached_at: null,
                        error: error.message,
                    }));
            }
        }

        diagnostics.monitor = await redisGet(`shadow:t:${req.params.slug}:monitor_status`).catch(() => null);
        if (typeof diagnostics.monitor === 'string') {
            try {
                diagnostics.monitor = JSON.parse(diagnostics.monitor);
            } catch {
                diagnostics.monitor = null;
            }
        }

        res.json(diagnostics);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

adminRouter.post('/tenants/:slug/schema-cache/refresh', async (req, res) => {
    try {
        const cfg = await tenantStore.getTenant(req.params.slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const body = schemaRefreshSchema.parse(req.body ?? {});
        const models = body.model ? [body.model] : diagnosticModels;
        await Promise.all(models.map(model => clearModelSchemaCache(req.params.slug, model)));
        await logAdminEvent({ action: 'schema_cache.refreshed', tenantId: req.params.slug, details: { models } });

        res.json({ success: true, refreshed_models: models, refreshed_at: new Date().toISOString() });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: error.issues });
        }
        res.status(500).json({ error: error.message });
    }
});

adminRouter.get('/stats', async (_req, res) => {
    try {
        const tenants = await tenantStore.listTenants();
        const slugs = Object.keys(tenants);
        const cfgs = Object.values(tenants);

        const total = slugs.length;
        const active = cfgs.filter(t => t.subscription_status === 'active' && t.enabled).length;
        const overdue = cfgs.filter(t => t.subscription_status === 'overdue').length;
        const suspended = cfgs.filter(t => t.subscription_status === 'suspended').length;
        const trial = cfgs.filter(t => t.subscription_status === 'trial').length;

        const allTokens = await pushStore.listAllTokens().catch(() => [] as { tenantId: string; employeeId: number }[]);
        const total_push_tokens = allTokens.length;

        // Load plans once to resolve per-employee rates
        const allPlans = await planStore.listPlans().catch(() => [] as SubscriptionPlan[]);
        const planMap = new Map(allPlans.map(p => [p.id, p]));

        const billingTenants = slugs.filter(slug =>
            tenants[slug].enabled && ['active', 'overdue'].includes(tenants[slug].subscription_status)
        );
        let monthly_revenue = 0;
        for (const slug of billingTenants) {
            const t = tenants[slug];
            const plan = planMap.get(t.subscription_plan);
            const billing = await getTenantBillingSnapshot(slug, t, plan);
            monthly_revenue += billing.billing_monthly_amount;
        }

        // Renewals in next 30 days
        const now = new Date();
        const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const upcoming_renewals = slugs
            .filter(slug => {
                const r = tenants[slug].subscription_renewal;
                if (!r) return false;
                const d = new Date(r);
                return d >= now && d <= in30;
            })
            .map(slug => ({ slug, name: tenants[slug].name, renewal: tenants[slug].subscription_renewal }));

        res.json({
            total,
            active,
            overdue,
            suspended,
            trial,
            total_push_tokens,
            monthly_revenue,
            upcoming_renewals,
        });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// ── Plan management routes ────────────────────────────────────────────────────

const planSchema = z.object({
    id: z.string().min(1).regex(/^[a-z0-9-]+$/, 'ID must be lowercase letters, numbers, and hyphens only'),
    name: z.string().min(1),
    max_employees: z.number().int().min(0).default(10),
    billing_frequencies: z.array(z.enum(['monthly', 'quarterly', 'yearly'])).min(1),
    prices: z.object({
        monthly: z.number().min(0),
        quarterly: z.number().min(0),
        yearly: z.number().min(0),
    }),
    support_tier: z.string().default(''),
    custom_odoo_apps: z.boolean().default(false),
    is_active: z.boolean().default(true),
    created_at: z.string().optional(),
    pricing_model: z.enum(['fixed', 'per_employee']).default('fixed'),
    price_per_employee: z.number().min(0).optional(),
});

// GET /admin/plans
adminRouter.get('/plans', async (_req, res) => {
    try {
        const plans = await planStore.listPlans();
        res.json(plans);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// POST /admin/plans — create new plan
adminRouter.post('/plans', async (req, res) => {
    try {
        const data = planSchema.parse(req.body);
        const existing = await planStore.getPlan(data.id);
        if (existing) {
            return res.status(409).json({ error: `Plan '${data.id}' already exists` });
        }
        const plan: SubscriptionPlan = {
            ...data,
            created_at: data.created_at ?? new Date().toISOString(),
        };
        await planStore.savePlan(plan);
        res.json({ success: true, plan });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).issues ?? (error as any).errors });
        }
        res.status(500).json({ error: error.message });
    }
});

// PUT /admin/plans/:planId — update plan
adminRouter.put('/plans/:planId', async (req, res) => {
    try {
        const existing = await planStore.getPlan(req.params.planId);
        if (!existing) return res.status(404).json({ error: 'Plan not found' });

        const updates = planSchema.partial().parse(req.body);
        const updated: SubscriptionPlan = { ...existing, ...updates, id: existing.id };
        await planStore.savePlan(updated);
        res.json({ success: true, plan: updated });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).issues ?? (error as any).errors });
        }
        res.status(500).json({ error: error.message });
    }
});

// DELETE /admin/plans/:planId
adminRouter.delete('/plans/:planId', async (req, res) => {
    try {
        // Guard: reject if any tenant uses this plan
        const tenants = await tenantStore.listTenants();
        const inUse = Object.entries(tenants).filter(([, cfg]) => cfg.subscription_plan === req.params.planId);
        if (inUse.length > 0) {
            return res.status(400).json({
                error: `Cannot delete plan '${req.params.planId}' — ${inUse.length} tenant(s) are using it.`,
                tenants: inUse.map(([slug, cfg]) => ({ slug, name: cfg.name })),
            });
        }

        const deleted = await planStore.deletePlan(req.params.planId);
        if (!deleted) return res.status(404).json({ error: 'Plan not found' });
        res.json({ success: true });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

export { authRouter, adminRouter };
