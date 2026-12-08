import { Router } from 'express';
import { z } from 'zod';
import { tenantStore } from '../lib/tenantStore';
import { logAdminEvent } from '../lib/adminAuditStore';
import { ChangeRequest, COMPANY_ROLES, CompanyRole, REQUEST_TRANSITIONS, companyConsoleStore } from '../lib/companyConsoleStore';
import { handle, httpError } from './companyHttp';

/**
 * Operator endpoints for the company console (mounted under /admin, behind the
 * x-admin-secret guard): create a company's first owner, and answer the change
 * requests companies send — estimate, start, finish.
 */
export const adminCompanyRouter = Router();

async function requireTenant(slug: string) {
    const tenant = await tenantStore.getTenant(slug);
    if (!tenant) throw httpError(404, 'Tenant not found');
    return tenant;
}

const addAdminSchema = z.object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().min(1).max(120),
    role: z.enum(COMPANY_ROLES as unknown as [string, ...string[]]).default('owner'),
});

adminCompanyRouter.get('/tenants/:slug/company-admins', handle(async (req, res) => {
    const slug = String(req.params.slug);
    await requireTenant(slug);
    const admins = await companyConsoleStore.listAdmins(slug);
    res.json({ admins: admins.map(({ tenantId: _t, ...a }) => a) });
}));

adminCompanyRouter.post('/tenants/:slug/company-admins', handle(async (req, res) => {
    const slug = String(req.params.slug);
    await requireTenant(slug);
    const body = addAdminSchema.parse(req.body);
    const admin = await companyConsoleStore.addAdmin(slug, {
        email: body.email, name: body.name, role: body.role as CompanyRole, createdBy: 'Shadow support',
    });
    await logAdminEvent({ action: 'company_admin.added', tenantId: slug, details: { name: admin.name, role: admin.role } });
    const { tenantId: _t, ...safe } = admin;
    res.status(201).json({ admin: safe });
}));

adminCompanyRouter.delete('/tenants/:slug/company-admins/:adminId', handle(async (req, res) => {
    const slug = String(req.params.slug);
    await requireTenant(slug);
    const target = await companyConsoleStore.getAdmin(slug, String(req.params.adminId));
    if (!target) throw httpError(404, 'Admin not found');
    await companyConsoleStore.removeAdmin(slug, target.id);
    await logAdminEvent({ action: 'company_admin.removed', tenantId: slug, details: { name: target.name } });
    res.json({ success: true });
}));

// GET /admin/change-requests — every company's requests, newest first
adminCompanyRouter.get('/change-requests', handle(async (_req, res) => {
    const tenants = await tenantStore.listTenants();
    const lists = await Promise.all(Object.entries(tenants).map(async ([slug, cfg]) => {
        const requests = await companyConsoleStore.listRequests(slug).catch(() => [] as ChangeRequest[]);
        return requests.map(r => ({ ...r, company_name: cfg.name }));
    }));
    const requests = lists.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ requests });
}));

const updateSchema = z.object({
    status: z.enum(['estimated', 'declined', 'in_progress', 'done']),
    amount: z.number().min(0).max(1_000_000).optional(),
    hours: z.number().min(0).max(10_000).optional(),
    note: z.string().trim().max(2000).optional(),
}).refine(b => b.status !== 'estimated' || typeof b.amount === 'number', {
    message: 'An estimate needs an amount.',
});

// PUT /admin/tenants/:slug/change-requests/:id — estimate, decline, start or finish
adminCompanyRouter.put('/tenants/:slug/change-requests/:id', handle(async (req, res) => {
    const slug = String(req.params.slug);
    await requireTenant(slug);
    const body = updateSchema.parse(req.body);
    const current = await companyConsoleStore.getRequest(slug, String(req.params.id));
    if (!current) throw httpError(404, 'Request not found');
    if (!REQUEST_TRANSITIONS[current.status].includes(body.status)) {
        throw httpError(409, `A request that is ${current.status.replace('_', ' ')} cannot move to ${body.status.replace('_', ' ')}.`);
    }
    const now = new Date().toISOString();
    const updated: ChangeRequest = {
        ...current,
        status: body.status,
        ...(body.status === 'estimated' && {
            estimate: { amount: body.amount ?? 0, ...(body.hours !== undefined && { hours: body.hours }), ...(body.note && { note: body.note }) },
        }),
        updatedAt: now,
        history: [...current.history, { at: now, by: 'Shadow support', action: body.status, ...(body.note ? { note: body.note } : {}) }],
    };
    await companyConsoleStore.saveRequest(slug, updated);
    await logAdminEvent({ action: `change_request.${body.status}`, tenantId: slug, details: { title: current.title, amount: body.amount } });
    res.json({ request: updated });
}));
