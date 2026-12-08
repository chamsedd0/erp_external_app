import { Router } from 'express';
import { z } from 'zod';
import { tenantStore, TenantConfig } from '../lib/tenantStore';
import { planStore } from '../lib/planStore';
import { pushStore } from '../lib/pushStore';
import { portalAuthStore } from '../lib/portalAuthStore';
import { attendanceDeviceStore } from '../lib/attendanceDeviceStore';
import { getTenantBillingSnapshot } from '../lib/billing';
import { getOdooClient } from '../odoo/client';
import { redisLRange } from '../lib/redis';
import { allowRoles, getCompanySession, requireCompanySession } from '../lib/companyAuth';
import { COMPANY_ROLES, companyConsoleStore } from '../lib/companyConsoleStore';
import { companyAuthRouter } from './companyAuth';
import { companyRequestsRouter } from './companyRequests';
import { handle, httpError, parsePositiveInt } from './companyHttp';

/**
 * The company console API. Every handler below reads the company from the
 * signed token (getCompanySession), never from the URL or the body.
 */
export const companyRouter = Router();

companyRouter.use('/auth', companyAuthRouter);
companyRouter.use(requireCompanySession);
companyRouter.use('/requests', companyRequestsRouter);

const MANAGE = ['owner', 'hr_admin'] as const;
const PAGE_SIZE_MAX = 50;

async function loadTenant(tenantId: string): Promise<TenantConfig> {
    const tenant = await tenantStore.getTenant(tenantId);
    if (!tenant) throw httpError(404, 'Company not found');
    return tenant;
}

// GET /company/me
companyRouter.get('/me', handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const tenant = await loadTenant(tenantId);
    res.json({
        admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role },
        company: { name: tenant.name, code: tenant.subscription_number ?? null, status: tenant.subscription_status },
    });
}));

// GET /company/overview — the Home screen
companyRouter.get('/overview', handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const tenant = await loadTenant(tenantId);
    const [plan, activations, phones, requests] = await Promise.all([
        planStore.getPlan(tenant.subscription_plan).catch(() => null),
        portalAuthStore.listCredentials(tenantId).catch(() => []),
        attendanceDeviceStore.list(tenantId).catch(() => []),
        companyConsoleStore.listRequests(tenantId).catch(() => []),
    ]);
    const billing = await getTenantBillingSnapshot(tenantId, tenant, plan);
    const seatLimit = tenant.max_employees ?? plan?.max_employees ?? 0;
    res.json({
        company: { name: tenant.name, code: tenant.subscription_number ?? null, status: tenant.subscription_status },
        seats: { used: billing.registered_app_users, limit: seatLimit },
        activated_employees: activations.length,
        phones_for_checkin: phones.length,
        devices_with_notifications: billing.active_devices,
        renewal: tenant.subscription_renewal || null,
        open_requests: requests.filter(r => !['done', 'declined'].includes(r.status)).length,
        awaiting_your_approval: requests.filter(r => r.status === 'estimated').length,
    });
}));

// GET /company/employees?page=1&limit=25&q=ali — paged from Odoo, merged with app status
companyRouter.get('/employees', handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const tenant = await loadTenant(tenantId);
    const page = parsePositiveInt(req.query.page) ?? 1;
    const limit = Math.min(parsePositiveInt(req.query.limit) ?? 25, PAGE_SIZE_MAX);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';

    const client = getOdooClient(tenantId, tenant);
    const uid = await client.authenticate();
    const domain: unknown[] = q ? ['|', ['name', 'ilike', q], ['work_email', 'ilike', q]] : [];
    // Ask for one extra row to know whether there is a next page without a count call.
    const rows = await client.searchRead(uid, 'hr.employee', domain,
        ['id', 'name', 'job_title', 'department_id', 'work_email'],
        { limit: limit + 1, offset: (page - 1) * limit }) as Array<Record<string, unknown>>;

    const [activations, phones, registrations] = await Promise.all([
        portalAuthStore.listCredentials(tenantId).catch(() => []),
        attendanceDeviceStore.list(tenantId).catch(() => []),
        pushStore.listRegisteredUsersForTenant(tenantId).catch(() => []),
    ]);
    const activated = new Map(activations.map(a => [a.employeeId, a.activatedAt]));
    const phoneIds = new Set(phones.map(p => p.employee_id));
    const lastSeen = new Map(registrations.map(r => [r.employeeId, r.lastSeenAt]));

    const employees = (Array.isArray(rows) ? rows : []).slice(0, limit).map(row => {
        const id = Number(row.id);
        const department = Array.isArray(row.department_id) ? String(row.department_id[1] ?? '') : '';
        return {
            id,
            name: String(row.name ?? ''),
            job_title: typeof row.job_title === 'string' ? row.job_title : '',
            department,
            work_email: typeof row.work_email === 'string' ? row.work_email : '',
            app_status: activated.has(id) ? 'active' : 'not_invited',
            activated_at: activated.get(id) ?? null,
            last_seen_at: lastSeen.get(id) ?? null,
            phone_bound: phoneIds.has(id),
        };
    });
    res.json({ employees, page, limit, has_more: Array.isArray(rows) && rows.length > limit });
}));

// POST /company/employees/:id/invite — create a one-time activation code for the app
companyRouter.post('/employees/:id/invite', allowRoles(...MANAGE), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const tenant = await loadTenant(tenantId);
    const employeeId = parsePositiveInt(req.params.id);
    if (!employeeId) throw httpError(400, 'Invalid employee id');

    const client = getOdooClient(tenantId, tenant);
    const uid = await client.authenticate();
    const found = await client.searchRead(uid, 'hr.employee', [['id', '=', employeeId]], ['id', 'name', 'work_email']) as Array<Record<string, unknown>>;
    const employee = Array.isArray(found) ? found[0] : undefined;
    if (!employee) throw httpError(404, 'Employee not found in your Odoo');

    const invite = await portalAuthStore.createInvite({
        tenantId,
        employeeId,
        workEmail: typeof employee.work_email === 'string' ? employee.work_email : undefined,
        name: typeof employee.name === 'string' ? employee.name : undefined,
    });
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'employee.invited', details: { employee_id: employeeId, name: invite.name } });
    res.json({ invite_code: invite.code, employee_id: employeeId, name: invite.name ?? null, expires_at: invite.expiresAt });
}));

// DELETE /company/employees/:id/access — remove app access (also resets the PIN and phone)
companyRouter.delete('/employees/:id/access', allowRoles(...MANAGE), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const employeeId = parsePositiveInt(req.params.id);
    if (!employeeId) throw httpError(400, 'Invalid employee id');
    await portalAuthStore.deleteCredential(tenantId, employeeId);
    await attendanceDeviceStore.reset(tenantId, employeeId);
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'employee.access_removed', details: { employee_id: employeeId } });
    res.json({ success: true });
}));

// GET /company/phones — phones bound for check-in
companyRouter.get('/phones', handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const [phones, activations] = await Promise.all([
        attendanceDeviceStore.list(tenantId),
        portalAuthStore.listCredentials(tenantId).catch(() => []),
    ]);
    const names = new Map(activations.map(a => [a.employeeId, a.name ?? null]));
    res.json({ phones: phones.map(p => ({ ...p, name: names.get(p.employee_id) ?? null })) });
}));

// DELETE /company/phones/:employeeId — release a lost or replaced phone
companyRouter.delete('/phones/:employeeId', allowRoles(...MANAGE), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const employeeId = parsePositiveInt(req.params.employeeId);
    if (!employeeId) throw httpError(400, 'Invalid employee id');
    await attendanceDeviceStore.reset(tenantId, employeeId);
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'phone.released', details: { employee_id: employeeId } });
    res.json({ success: true });
}));

// GET /company/checkin — check-in rules
companyRouter.get('/checkin', handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const tenant = await loadTenant(tenantId);
    res.json(checkinSettings(tenant));
}));

const checkinSchema = z.object({
    geofence_enabled: z.boolean().optional(),
    default_radius_m: z.number().int().min(20).max(5000).optional(),
    require_biometric: z.boolean().optional(),
}).strict();

// PUT /company/checkin — change check-in rules
companyRouter.put('/checkin', allowRoles(...MANAGE), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const body = checkinSchema.parse(req.body);
    const tenant = await loadTenant(tenantId);
    const updated: TenantConfig = {
        ...tenant,
        ...(body.geofence_enabled !== undefined && { attendance_geofence_enabled: body.geofence_enabled }),
        ...(body.default_radius_m !== undefined && { attendance_default_radius_m: body.default_radius_m }),
        ...(body.require_biometric !== undefined && { attendance_require_biometric: body.require_biometric }),
    };
    await tenantStore.saveTenant(tenantId, updated);
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'checkin.rules_changed', details: body });
    res.json(checkinSettings(updated));
}));

function checkinSettings(tenant: TenantConfig) {
    return {
        geofence_enabled: tenant.attendance_geofence_enabled !== false,
        default_radius_m: tenant.attendance_default_radius_m ?? 100,
        require_biometric: tenant.attendance_require_biometric !== false,
    };
}

// GET /company/billing — plan, seats, renewal (owner and viewer)
companyRouter.get('/billing', allowRoles('owner', 'viewer'), handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const tenant = await loadTenant(tenantId);
    const plan = await planStore.getPlan(tenant.subscription_plan).catch(() => null);
    const billing = await getTenantBillingSnapshot(tenantId, tenant, plan);
    res.json({
        plan: plan ? { id: plan.id, name: plan.name, support: plan.support_tier, seat_limit: tenant.max_employees ?? plan.max_employees } : { id: tenant.subscription_plan, name: tenant.subscription_plan, support: null, seat_limit: tenant.max_employees ?? 0 },
        status: tenant.subscription_status,
        frequency: tenant.billing_frequency ?? 'monthly',
        started: tenant.subscription_start || null,
        renewal: tenant.subscription_renewal || null,
        monthly_amount: billing.billing_monthly_amount,
        billing_source: billing.billing_source,
        price_per_employee: billing.price_per_employee ?? null,
        seats_used: billing.registered_app_users,
    });
}));

// GET /company/audit — the company's own log, plus what Shadow support did
companyRouter.get('/audit', handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const limit = Math.min(parsePositiveInt(req.query.limit) ?? 100, 200);
    const [own, operatorRaw] = await Promise.all([
        companyConsoleStore.listEvents(tenantId, limit),
        Promise.resolve(redisLRange(`shadow:t:${tenantId}:admin_audit`, 0, limit - 1)).catch(() => [] as string[]),
    ]);
    const operator = (operatorRaw ?? []).flatMap(line => {
        try {
            const e = JSON.parse(line) as { id: string; timestamp: string; action: string; tenantId?: string; details?: Record<string, unknown> };
            if (e.tenantId !== tenantId) return [];
            return [{ id: e.id, timestamp: e.timestamp, actor: 'Shadow support', action: e.action, details: e.details }];
        } catch {
            return [];
        }
    });
    const events = [...own, ...operator]
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, limit);
    res.json({ events });
}));

// ── Admins (owner only) ───────────────────────────────────────────────────────
companyRouter.get('/admins', allowRoles('owner'), handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    const admins = await companyConsoleStore.listAdmins(tenantId);
    res.json({ admins: admins.map(({ tenantId: _t, ...a }) => a) });
}));

const addAdminSchema = z.object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().min(1).max(120),
    role: z.enum(COMPANY_ROLES as unknown as [string, ...string[]]),
});

companyRouter.post('/admins', allowRoles('owner'), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const body = addAdminSchema.parse(req.body);
    const created = await companyConsoleStore.addAdmin(tenantId, {
        email: body.email, name: body.name, role: body.role as typeof COMPANY_ROLES[number], createdBy: admin.name,
    });
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'admin.added', details: { name: created.name, role: created.role } });
    const { tenantId: _t, ...safe } = created;
    res.status(201).json({ admin: safe });
}));

companyRouter.delete('/admins/:adminId', allowRoles('owner'), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const adminId = String(req.params.adminId);
    if (adminId === admin.id) throw httpError(400, 'You cannot remove yourself. Ask another owner.');
    const target = await companyConsoleStore.getAdmin(tenantId, adminId);
    if (!target) throw httpError(404, 'Admin not found');
    await companyConsoleStore.removeAdmin(tenantId, adminId);
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'admin.removed', details: { name: target.name, role: target.role } });
    res.json({ success: true });
}));
