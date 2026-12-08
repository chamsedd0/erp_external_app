/**
 * Company console: sign-in, token separation, roles, and isolation between
 * companies. Runs the real stores against an in-memory Redis.
 */
import request from 'supertest';
import app from '../../index';
import { tenantStore } from '../../lib/tenantStore';
import { getOdooClient } from '../../odoo/client';
import { sendEmail } from '../../lib/mailer';
import { companyConsoleStore } from '../../lib/companyConsoleStore';
import { signCompanyToken } from '../../lib/companyAuth';
import { authHeader, makeMockOdooClient, SAMPLE_TENANT } from './helpers';

jest.mock('../../lib/redis', () => require('./memoryRedis').memoryRedisModule());
jest.mock('../../lib/tenantStore', () => {
    const actual = jest.requireActual('../../lib/tenantStore');
    return {
        ...actual,
        resolveToSlug: jest.fn(),
        tenantStore: { getTenant: jest.fn(), saveTenant: jest.fn(), deleteTenant: jest.fn(), listTenants: jest.fn() },
    };
});
jest.mock('../../odoo/client');
jest.mock('../../lib/mailer', () => ({
    ...jest.requireActual('../../lib/mailer'),
    sendEmail: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../lib/requestMonitor');

// eslint-disable-next-line @typescript-eslint/no-var-requires
const memory = require('../../lib/redis').__store as { strings: Map<string, string>; reset: () => void };
const { resolveToSlug } = jest.requireMock('../../lib/tenantStore') as { resolveToSlug: jest.Mock };
const mockTenantStore = tenantStore as jest.Mocked<typeof tenantStore>;
const mockGetOdooClient = getOdooClient as jest.MockedFunction<typeof getOdooClient>;
const mockSendEmail = sendEmail as jest.MockedFunction<typeof sendEmail>;

const A = 'alpha-co';
const B = 'beta-co';
const TENANTS: Record<string, typeof SAMPLE_TENANT & { subscription_number: string }> = {
    [A]: { ...SAMPLE_TENANT, name: 'Alpha Co', subscription_number: 'SP-00010' },
    [B]: { ...SAMPLE_TENANT, name: 'Beta Co', subscription_number: 'SP-00020' },
};

let odooA: ReturnType<typeof makeMockOdooClient>;
let odooB: ReturnType<typeof makeMockOdooClient>;

async function addAdmin(tenantId: string, role: 'owner' | 'hr_admin' | 'viewer', email: string) {
    return companyConsoleStore.addAdmin(tenantId, { email, name: `${role} of ${tenantId}`, role, createdBy: 'test' });
}

function bearer(tenantId: string, adminId: string) {
    return `Bearer ${signCompanyToken({ tenantId, adminId })}`;
}

function bindPhone(tenantId: string, employeeId: number) {
    memory.strings.set(`shadow:t:${tenantId}:att_device:${employeeId}`, JSON.stringify({ secret_hash: 'ab', enrolled_at: '2026-12-01T00:00:00.000Z' }));
}

beforeEach(() => {
    jest.clearAllMocks();
    memory.reset();
    odooA = makeMockOdooClient();
    odooB = makeMockOdooClient();
    mockGetOdooClient.mockImplementation((tenantId) => (tenantId === A ? odooA : odooB) as any);
    mockTenantStore.getTenant.mockImplementation(async (slug) => TENANTS[slug] ?? null);
    mockTenantStore.listTenants.mockResolvedValue(TENANTS as any);
    resolveToSlug.mockImplementation(async (code: string) =>
        Object.entries(TENANTS).find(([, t]) => t.subscription_number === code.toUpperCase())?.[0] ?? null);
});

describe('sign-in with an email code', () => {
    it('gives the same answer for unknown companies, unknown emails and real admins', async () => {
        await addAdmin(A, 'owner', 'owner@alpha.test');
        const unknownCompany = await request(app).post('/company/auth/request-code').send({ company_code: 'SP-99999', email: 'owner@alpha.test' });
        const unknownEmail = await request(app).post('/company/auth/request-code').send({ company_code: 'SP-00010', email: 'nobody@alpha.test' });
        const real = await request(app).post('/company/auth/request-code').send({ company_code: 'SP-00010', email: 'owner@alpha.test' });
        expect(unknownCompany.body).toEqual(real.body);
        expect(unknownEmail.body).toEqual(real.body);
        expect(mockSendEmail).toHaveBeenCalledTimes(1);
        expect(mockSendEmail.mock.calls[0][0].to).toBe('owner@alpha.test');
    });

    it('signs in with the emailed code and only once', async () => {
        await addAdmin(A, 'owner', 'owner@alpha.test');
        await request(app).post('/company/auth/request-code').send({ company_code: 'SP-00010', email: 'Owner@Alpha.test' });
        const code = /(\d{6})/.exec(mockSendEmail.mock.calls[0][0].html)![1];

        const ok = await request(app).post('/company/auth/verify').send({ company_code: 'SP-00010', email: 'owner@alpha.test', code });
        expect(ok.status).toBe(200);
        expect(ok.body.admin.role).toBe('owner');
        expect(ok.body.company.name).toBe('Alpha Co');

        const me = await request(app).get('/company/me').set('Authorization', `Bearer ${ok.body.token}`);
        expect(me.status).toBe(200);

        const again = await request(app).post('/company/auth/verify').send({ company_code: 'SP-00010', email: 'owner@alpha.test', code });
        expect(again.status).toBe(401);
    });

    it('locks the code after five wrong tries', async () => {
        await addAdmin(A, 'owner', 'owner@alpha.test');
        await request(app).post('/company/auth/request-code').send({ company_code: 'SP-00010', email: 'owner@alpha.test' });
        const code = /(\d{6})/.exec(mockSendEmail.mock.calls[0][0].html)![1];
        const wrong = code === '000000' ? '111111' : '000000';
        for (let i = 0; i < 5; i++) {
            const r = await request(app).post('/company/auth/verify').send({ company_code: 'SP-00010', email: 'owner@alpha.test', code: wrong });
            expect(r.status).toBe(401);
        }
        const locked = await request(app).post('/company/auth/verify').send({ company_code: 'SP-00010', email: 'owner@alpha.test', code });
        expect(locked.status).toBe(429);
    });

    it('does not let a code for company A sign in to company B', async () => {
        await addAdmin(A, 'owner', 'same@person.test');
        await addAdmin(B, 'owner', 'same@person.test');
        await request(app).post('/company/auth/request-code').send({ company_code: 'SP-00010', email: 'same@person.test' });
        const code = /(\d{6})/.exec(mockSendEmail.mock.calls[0][0].html)![1];
        const r = await request(app).post('/company/auth/verify').send({ company_code: 'SP-00020', email: 'same@person.test', code });
        expect(r.status).toBe(401);
    });
});

describe('token separation', () => {
    it('rejects employee tokens on /company routes', async () => {
        const r = await request(app).get('/company/me').set('Authorization', authHeader({ tenantId: A }));
        expect(r.status).toBe(401);
    });

    it('rejects company tokens on employee routes', async () => {
        const owner = await addAdmin(A, 'owner', 'owner@alpha.test');
        const r = await request(app).get('/expenses?employee_id=1').set('Authorization', bearer(A, owner.id));
        expect(r.status).toBe(401);
    });

    it('rejects a token once the admin is removed', async () => {
        const owner = await addAdmin(A, 'owner', 'owner@alpha.test');
        const hr = await addAdmin(A, 'hr_admin', 'hr@alpha.test');
        const token = bearer(A, hr.id);
        expect((await request(app).get('/company/me').set('Authorization', token)).status).toBe(200);
        const del = await request(app).delete(`/company/admins/${hr.id}`).set('Authorization', bearer(A, owner.id));
        expect(del.status).toBe(200);
        expect((await request(app).get('/company/me').set('Authorization', token)).status).toBe(401);
    });

    it('rejects a token naming company A with an admin id from company B', async () => {
        const ownerB = await addAdmin(B, 'owner', 'owner@beta.test');
        const r = await request(app).get('/company/me').set('Authorization', bearer(A, ownerB.id));
        expect(r.status).toBe(401);
    });
});

describe('isolation between companies', () => {
    it('lists only the signed-in company\'s phones, whatever the query says', async () => {
        const ownerA = await addAdmin(A, 'owner', 'owner@alpha.test');
        bindPhone(A, 7);
        bindPhone(B, 8);
        const r = await request(app).get(`/company/phones?tenantId=${B}`).set('Authorization', bearer(A, ownerA.id));
        expect(r.status).toBe(200);
        expect(r.body.phones.map((p: { employee_id: number }) => p.employee_id)).toEqual([7]);
    });

    it('releases a phone only in the signed-in company', async () => {
        const ownerA = await addAdmin(A, 'owner', 'owner@alpha.test');
        bindPhone(A, 7);
        bindPhone(B, 7);
        await request(app).delete('/company/phones/7').set('Authorization', bearer(A, ownerA.id)).send({ tenantId: B });
        expect(memory.strings.has(`shadow:t:${A}:att_device:7`)).toBe(false);
        expect(memory.strings.has(`shadow:t:${B}:att_device:7`)).toBe(true);
    });

    it('reads employees from the signed-in company\'s Odoo only', async () => {
        const ownerA = await addAdmin(A, 'owner', 'owner@alpha.test');
        odooA.searchRead.mockResolvedValue([{ id: 1, name: 'Ali', job_title: 'Driver', department_id: [3, 'Ops'], work_email: 'ali@alpha.test' }]);
        const r = await request(app).get('/company/employees').set('Authorization', bearer(A, ownerA.id));
        expect(r.status).toBe(200);
        expect(r.body.employees).toHaveLength(1);
        expect(odooB.searchRead).not.toHaveBeenCalled();
        expect(mockGetOdooClient).toHaveBeenCalledWith(A, expect.anything());
        expect(mockGetOdooClient).not.toHaveBeenCalledWith(B, expect.anything());
    });

    it('keeps requests, audit and admins per company', async () => {
        const ownerA = await addAdmin(A, 'owner', 'owner@alpha.test');
        const ownerB = await addAdmin(B, 'owner', 'owner@beta.test');
        await request(app).post('/company/requests').set('Authorization', bearer(B, ownerB.id)).send({ kind: 'change', title: 'Beta only change' });

        const reqs = await request(app).get('/company/requests').set('Authorization', bearer(A, ownerA.id));
        expect(reqs.body.requests).toEqual([]);
        const audit = await request(app).get('/company/audit').set('Authorization', bearer(A, ownerA.id));
        expect(JSON.stringify(audit.body)).not.toContain('Beta only change');
        const admins = await request(app).get('/company/admins').set('Authorization', bearer(A, ownerA.id));
        expect(admins.body.admins.map((a: { email: string }) => a.email)).toEqual(['owner@alpha.test']);
    });

    it('never calls company B\'s Odoo or keys for any company A route', async () => {
        const ownerA = await addAdmin(A, 'owner', 'owner@alpha.test');
        const auth = bearer(A, ownerA.id);
        const routes: Array<[string, string, object?]> = [
            ['get', '/company/me'], ['get', '/company/overview'], ['get', '/company/employees'],
            ['post', '/company/employees/5/invite'], ['delete', '/company/employees/5/access'],
            ['get', '/company/phones'], ['delete', '/company/phones/5'],
            ['get', '/company/checkin'], ['put', '/company/checkin', { default_radius_m: 150 }],
            ['get', '/company/billing'], ['get', '/company/audit'], ['get', '/company/admins'],
            ['get', '/company/requests'], ['post', '/company/requests', { kind: 'change', title: 'Something new' }],
        ];
        odooA.searchRead.mockResolvedValue([{ id: 5, name: 'Sara', work_email: 'sara@alpha.test' }]);
        const redis = jest.requireMock('../../lib/redis') as Record<string, jest.Mock>;
        for (const [method, path, body] of routes) {
            const r = await (request(app) as any)[method](path).set('Authorization', auth).send(body ?? {});
            expect([200, 201]).toContain(r.status);
        }
        const touchedKeys = ['redisGet', 'redisSet', 'redisDel', 'redisScan', 'redisLPush', 'redisLRange']
            .flatMap(fn => redis[fn].mock.calls.map((c: unknown[]) => String(c[0])));
        expect(touchedKeys.some(k => k.includes(`:${B}:`))).toBe(false);
        expect(odooB.authenticate).not.toHaveBeenCalled();
        expect(mockTenantStore.saveTenant).toHaveBeenCalledWith(A, expect.objectContaining({ attendance_default_radius_m: 150 }));
    });
});

describe('roles', () => {
    it('stops viewers from inviting or releasing phones', async () => {
        const viewer = await addAdmin(A, 'viewer', 'viewer@alpha.test');
        expect((await request(app).post('/company/employees/5/invite').set('Authorization', bearer(A, viewer.id))).status).toBe(403);
        expect((await request(app).delete('/company/phones/5').set('Authorization', bearer(A, viewer.id))).status).toBe(403);
        expect((await request(app).get('/company/billing').set('Authorization', bearer(A, viewer.id))).status).toBe(200);
    });

    it('keeps billing, admins and seat requests away from HR admins', async () => {
        const hr = await addAdmin(A, 'hr_admin', 'hr@alpha.test');
        const auth = bearer(A, hr.id);
        expect((await request(app).get('/company/billing').set('Authorization', auth)).status).toBe(403);
        expect((await request(app).get('/company/admins').set('Authorization', auth)).status).toBe(403);
        expect((await request(app).post('/company/requests').set('Authorization', auth).send({ kind: 'seats', title: 'Ten more seats' })).status).toBe(403);
        expect((await request(app).post('/company/requests').set('Authorization', auth).send({ kind: 'problem', title: 'Check-in fails' })).status).toBe(201);
    });

    it('does not let an owner remove themselves', async () => {
        const owner = await addAdmin(A, 'owner', 'owner@alpha.test');
        const r = await request(app).delete(`/company/admins/${owner.id}`).set('Authorization', bearer(A, owner.id));
        expect(r.status).toBe(400);
    });
});

describe('change request loop: company asks, Shadow estimates, owner approves', () => {
    it('goes submitted → estimated → approved → done', async () => {
        const owner = await addAdmin(A, 'owner', 'owner@alpha.test');
        const auth = bearer(A, owner.id);
        const created = await request(app).post('/company/requests').set('Authorization', auth)
            .send({ kind: 'change', title: 'Add overtime requests', details: 'Drivers want to log overtime.' });
        const id = created.body.request.id;

        const early = await request(app).post(`/company/requests/${id}/approve`).set('Authorization', auth);
        expect(early.status).toBe(409);

        const noSecret = await request(app).put(`/admin/tenants/${A}/change-requests/${id}`).send({ status: 'estimated', amount: 400 });
        expect(noSecret.status).toBe(403);

        const estimate = await request(app).put(`/admin/tenants/${A}/change-requests/${id}`)
            .set('x-admin-secret', process.env.ADMIN_SECRET!).send({ status: 'estimated', amount: 400, hours: 8 });
        expect(estimate.status).toBe(200);

        const approved = await request(app).post(`/company/requests/${id}/approve`).set('Authorization', auth).send({ note: 'Go ahead' });
        expect(approved.status).toBe(200);
        expect(approved.body.request.status).toBe('approved');

        const skip = await request(app).put(`/admin/tenants/${A}/change-requests/${id}`)
            .set('x-admin-secret', process.env.ADMIN_SECRET!).send({ status: 'estimated', amount: 1 });
        expect(skip.status).toBe(409);

        const done = await request(app).put(`/admin/tenants/${A}/change-requests/${id}`)
            .set('x-admin-secret', process.env.ADMIN_SECRET!).send({ status: 'done' });
        expect(done.body.request.history.map((h: { action: string }) => h.action)).toEqual(['submitted', 'estimated', 'approved', 'done']);

        const audit = await request(app).get('/company/audit').set('Authorization', auth);
        const actors = audit.body.events.map((e: { actor: string }) => e.actor);
        expect(actors).toContain('Shadow support');
        expect(actors).toContain(owner.name);
    });

    it('lets the operator create a company\'s first owner', async () => {
        const r = await request(app).post(`/admin/tenants/${A}/company-admins`)
            .set('x-admin-secret', process.env.ADMIN_SECRET!).send({ email: 'Boss@Alpha.test', name: 'Boss' });
        expect(r.status).toBe(201);
        expect(r.body.admin).toMatchObject({ email: 'boss@alpha.test', role: 'owner' });
        const dup = await request(app).post(`/admin/tenants/${A}/company-admins`)
            .set('x-admin-secret', process.env.ADMIN_SECRET!).send({ email: 'boss@alpha.test', name: 'Boss again' });
        expect(dup.status).toBe(409);
    });
});
