import { Router } from 'express';
import { z } from 'zod';
import { allowRoles, getCompanySession } from '../lib/companyAuth';
import { ChangeRequest, companyConsoleStore } from '../lib/companyConsoleStore';
import { handle, httpError } from './companyHttp';

/**
 * Requests to Shadow, company side: send a change request or report a problem,
 * then approve or decline the estimate Shadow sends back. Mounted under
 * /company/requests behind requireCompanySession.
 */
export const companyRequestsRouter = Router();

const createSchema = z.object({
    kind: z.enum(['change', 'problem', 'seats', 'plan']),
    title: z.string().trim().min(3).max(140),
    details: z.string().trim().max(4000).default(''),
});

const decisionSchema = z.object({
    note: z.string().trim().max(1000).optional(),
});

companyRequestsRouter.get('/', handle(async (req, res) => {
    const { tenantId } = getCompanySession(req);
    res.json({ requests: await companyConsoleStore.listRequests(tenantId) });
}));

companyRequestsRouter.post('/', handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const body = createSchema.parse(req.body);
    // Seats and plan changes touch the bill, so only an owner may ask for them.
    const allowed = admin.role === 'owner' || (admin.role === 'hr_admin' && (body.kind === 'change' || body.kind === 'problem'));
    if (!allowed) throw httpError(403, 'Your role cannot send this kind of request.');

    const request = await companyConsoleStore.createRequest(tenantId, {
        kind: body.kind,
        title: body.title,
        details: body.details,
        createdBy: { id: admin.id, name: admin.name },
    });
    await companyConsoleStore.logEvent(tenantId, { actor: admin.name, action: 'request.submitted', details: { title: request.title, kind: request.kind } });
    res.status(201).json({ request });
}));

async function decide(tenantId: string, requestId: string, actor: string, decision: 'approved' | 'declined', note?: string): Promise<ChangeRequest> {
    const current = await companyConsoleStore.getRequest(tenantId, requestId);
    if (!current) throw httpError(404, 'Request not found');
    if (current.status !== 'estimated') throw httpError(409, 'Only a request with an estimate can be approved or declined.');
    const now = new Date().toISOString();
    const updated: ChangeRequest = {
        ...current,
        status: decision,
        updatedAt: now,
        history: [...current.history, { at: now, by: actor, action: decision, ...(note ? { note } : {}) }],
    };
    await companyConsoleStore.saveRequest(tenantId, updated);
    await companyConsoleStore.logEvent(tenantId, {
        actor,
        action: `request.${decision}`,
        details: { title: current.title, amount: current.estimate?.amount },
    });
    return updated;
}

companyRequestsRouter.post('/:id/approve', allowRoles('owner'), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const body = decisionSchema.parse(req.body ?? {});
    res.json({ request: await decide(tenantId, String(req.params.id), admin.name, 'approved', body.note) });
}));

companyRequestsRouter.post('/:id/decline', allowRoles('owner'), handle(async (req, res) => {
    const { tenantId, admin } = getCompanySession(req);
    const body = decisionSchema.parse(req.body ?? {});
    res.json({ request: await decide(tenantId, String(req.params.id), admin.name, 'declined', body.note) });
}));
