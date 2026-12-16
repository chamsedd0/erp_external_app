import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../index';
import { generateSubscriptionNumber, tenantStore } from '../../lib/tenantStore';
import { pushStore } from '../../lib/pushStore';
import { getOdooClient } from '../../odoo/client';
import { authHeader, SAMPLE_TENANT } from './helpers';

import { notificationStore } from '../../lib/notificationStore';
import { certificationStore } from '../../lib/certificationStore';
import { runTenantCertification } from '../../lib/certificationRunner';

// Preserve applyTenantDefaults (pure function) while mocking tenantStore methods
jest.mock('../../lib/tenantStore', () => {
    const actual = jest.requireActual('../../lib/tenantStore');
    return {
        ...actual,
        tenantStore: {
            getTenant: jest.fn(),
            saveTenant: jest.fn(),
            deleteTenant: jest.fn(),
            listTenants: jest.fn(),
        },
        generateSubscriptionNumber: jest.fn(),
        withSubscriptionNumberLock: jest.fn((work: () => Promise<unknown>) => work()),
    };
});
jest.mock('../../lib/pushStore');
jest.mock('../../lib/notificationStore');
jest.mock('../../lib/certificationStore');
jest.mock('../../lib/certificationRunner');
jest.mock('../../odoo/client');

const mockTenantStore = tenantStore as jest.Mocked<typeof tenantStore>;
const mockGenerateSubscriptionNumber = generateSubscriptionNumber as jest.MockedFunction<typeof generateSubscriptionNumber>;
const mockPushStore = pushStore as jest.Mocked<typeof pushStore>;
const mockNotificationStore = notificationStore as jest.Mocked<typeof notificationStore>;
const mockCertificationStore = certificationStore as jest.Mocked<typeof certificationStore>;
const mockRunTenantCertification = runTenantCertification as jest.MockedFunction<typeof runTenantCertification>;
const mockGetOdooClient = getOdooClient as jest.MockedFunction<typeof getOdooClient>;

const TEST_JWT_SECRET = process.env.JWT_SECRET!;
const TEST_ADMIN_SECRET = process.env.ADMIN_SECRET!;

const MOCK_ODOO_CLIENT = {
    authenticate: jest.fn().mockResolvedValue(1),
    searchEmployee: jest.fn(),
    searchRead: jest.fn(),
    createRecord: jest.fn(),
    writeRecord: jest.fn(),
    uploadAttachments: jest.fn(),
    callMethod: jest.fn(),
    getVersion: jest.fn().mockResolvedValue(17),
    getSchema: jest.fn(),
};

beforeEach(() => {
    jest.clearAllMocks();
    mockGetOdooClient.mockReturnValue(MOCK_ODOO_CLIENT as any);
    mockGenerateSubscriptionNumber.mockResolvedValue('SP-00099');
    mockCertificationStore.getLatest.mockResolvedValue(null);
    mockCertificationStore.getOverride.mockResolvedValue(null);
    mockCertificationStore.getRun.mockResolvedValue(null);
    mockCertificationStore.listRuns.mockResolvedValue([]);
    mockCertificationStore.saveRun.mockResolvedValue(undefined);
    mockCertificationStore.saveOverride.mockResolvedValue({ run_id: 'run-1', note: 'approved risk', approved_at: '2026-01-01T00:00:00.000Z' });
});

// ─── POST /auth/login ──────────────────────────────────────────────────────────

describe('POST /auth/login', () => {
    const EMPLOYEE = { id: 7, name: 'Alice', department_id: [1, 'Sales'], job_title: 'Manager', work_email: 'alice@test.com' };

    it('returns 200 + token on valid credentials', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchEmployee.mockResolvedValue([EMPLOYEE]);

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'testcorp' });

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('token');
        expect(res.body).toHaveProperty('user');
        expect(res.body.user.name).toBe('Alice');
    });

    it('JWT payload contains id, name, role, and tenantId', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchEmployee.mockResolvedValue([EMPLOYEE]);

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'testcorp' });

        const decoded: any = jwt.verify(res.body.token, TEST_JWT_SECRET);
        expect(decoded.id).toBe(EMPLOYEE.id);
        expect(decoded.name).toBe('Alice');
        expect(decoded.role).toBe('employee');
        expect(decoded.tenantId).toBe('testcorp');
    });

    it('returns 401 when tenant slug is unknown', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'unknown' });

        expect(res.status).toBe(401);
        expect(res.body.error).toMatch(/unknown company/i);
    });

    it('returns 403 when tenant is suspended', async () => {
        mockTenantStore.getTenant.mockResolvedValue({
            ...SAMPLE_TENANT,
            subscription_status: 'suspended',
        });

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'testcorp' });

        expect(res.status).toBe(403);
    });

    it('returns 403 when tenant is disabled', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, enabled: false });

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'testcorp' });

        expect(res.status).toBe(403);
    });

    it('returns 401 when employee not found (wrong PIN)', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchEmployee.mockResolvedValue([]);

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '0000', tenant_slug: 'testcorp' });

        expect(res.status).toBe(401);
        expect(res.body.error).toMatch(/invalid credentials/i);
    });

    it('returns 422 when Odoo lacks barcode/PIN employee auth fields', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchEmployee.mockRejectedValueOnce({ faultString: 'Invalid field pin on model hr.employee' });

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'testcorp' });

        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/activation|required|configured/i);
    });

    it('returns 502 for Odoo connection/config failures during login', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.authenticate.mockRejectedValueOnce(new Error('ETIMEDOUT'));

        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234', tenant_slug: 'testcorp' });

        expect(res.status).toBe(502);
        expect(res.body.error).toMatch(/unavailable/i);
    });

    it('returns 400 when tenant_slug is missing', async () => {
        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', pin: '1234' });
        expect(res.status).toBe(400);
    });

    it('returns 400 when employee_id is missing', async () => {
        const res = await request(app)
            .post('/auth/login')
            .send({ pin: '1234', tenant_slug: 'testcorp' });
        expect(res.status).toBe(400);
    });

    it('returns 400 when pin is missing', async () => {
        const res = await request(app)
            .post('/auth/login')
            .send({ employee_id: 'EMP007', tenant_slug: 'testcorp' });
        expect(res.status).toBe(400);
    });
});

// ─── GET /auth/tenant/:slug ────────────────────────────────────────────────────

describe('GET /auth/tenant/:slug', () => {
    it('returns name and hr_email for a known slug', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);

        const res = await request(app).get('/auth/tenant/testcorp');
        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Test Corp');
        expect(res.body.hr_email).toBe('hr@testcorp.com');
        // Must NOT expose credentials
        expect(res.body).not.toHaveProperty('odoo_password');
        expect(res.body).not.toHaveProperty('odoo_username');
        expect(res.body).not.toHaveProperty('odoo_url');
    });

    it('returns 404 for an unknown slug', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);
        const res = await request(app).get('/auth/tenant/nonexistent');
        expect(res.status).toBe(404);
    });
});

// ─── POST /auth/push-token ─────────────────────────────────────────────────────

describe('POST /auth/push-token', () => {
    it('saves token and returns success', async () => {
        mockPushStore.saveToken.mockResolvedValue(undefined);

        const res = await request(app)
            .post('/auth/push-token')
            .set('Authorization', authHeader())
            .send({ employee_id: 42, token: 'ExponentPushToken[abc]', tenant_slug: 'testcorp' });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(mockPushStore.saveToken).toHaveBeenCalledWith('testcorp', 42, 'ExponentPushToken[abc]');
    });

    it('returns 400 with missing fields', async () => {
        const res = await request(app)
            .post('/auth/push-token')
            .set('Authorization', authHeader())
            .send({ employee_id: 42 }); // missing token and tenant_slug
        expect(res.status).toBe(400);
    });
});

// ─── DELETE /auth/push-token ───────────────────────────────────────────────────

describe('DELETE /auth/push-token', () => {
    it('removes token and returns success', async () => {
        mockPushStore.removeToken.mockResolvedValue(undefined);

        const res = await request(app)
            .delete('/auth/push-token')
            .set('Authorization', authHeader())
            .send({ employee_id: 42, tenant_slug: 'testcorp' });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(mockPushStore.removeToken).toHaveBeenCalledWith('testcorp', 42);
    });
});

// ─── GET /admin/tenants ────────────────────────────────────────────────────────

describe('DELETE /auth/registration', () => {
    it('removes the persistent registration only on explicit account deletion', async () => {
        mockPushStore.deleteRegistration.mockResolvedValue(undefined);

        const res = await request(app)
            .delete('/auth/registration')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(mockPushStore.deleteRegistration).toHaveBeenCalledWith('testcorp', 42);
    });
});

describe('DELETE /auth/account', () => {
    it('deletes registration, notifications, and credential for the authenticated employee', async () => {
        mockPushStore.deleteRegistration.mockResolvedValue(undefined);
        mockNotificationStore.deleteForEmployee.mockResolvedValue(undefined);

        const res = await request(app)
            .delete('/auth/account')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(mockPushStore.deleteRegistration).toHaveBeenCalledWith('testcorp', 42);
        expect(mockNotificationStore.deleteForEmployee).toHaveBeenCalledWith('testcorp', 42);
    });

    it('returns 401 without a JWT', async () => {
        const res = await request(app).delete('/auth/account');
        expect(res.status).toBe(401);
        expect(mockPushStore.deleteRegistration).not.toHaveBeenCalled();
    });
});

describe('GET /legal pages', () => {
    it('serves the privacy policy without authentication', async () => {
        const res = await request(app).get('/legal/privacy');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/html/);
        expect(res.text).toMatch(/Privacy Policy/);
    });

    it('serves the account-deletion page without authentication', async () => {
        const res = await request(app).get('/legal/delete-account');
        expect(res.status).toBe(200);
        expect(res.text).toMatch(/Delete Your Account/);
    });

    it('serves the terms page without authentication', async () => {
        const res = await request(app).get('/legal/terms');
        expect(res.status).toBe(200);
        expect(res.text).toMatch(/Terms of Service/);
    });
});

describe('GET /admin/tenants', () => {
    it('returns tenant array for correct admin secret', async () => {
        mockTenantStore.listTenants.mockResolvedValue({ testcorp: SAMPLE_TENANT });

        const res = await request(app)
            .get('/admin/tenants')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body[0].slug).toBe('testcorp');
        // Passwords must be stripped
        expect(res.body[0]).not.toHaveProperty('odoo_password');
        expect(res.body[0]).not.toHaveProperty('odoo_username');
        // ...but the console is told whether a login is saved
        expect(res.body[0].has_odoo_login).toBe(true);
    });

    it('reports has_odoo_login false when the Odoo password is missing', async () => {
        mockTenantStore.listTenants.mockResolvedValue({ testcorp: { ...SAMPLE_TENANT, odoo_password: '' } } as any);

        const res = await request(app)
            .get('/admin/tenants')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.body[0].has_odoo_login).toBe(false);
    });

    it('returns subscription fields in the response', async () => {
        mockTenantStore.listTenants.mockResolvedValue({ testcorp: SAMPLE_TENANT });

        const res = await request(app)
            .get('/admin/tenants')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.body[0].subscription_plan).toBe('professional');
        expect(res.body[0].subscription_status).toBe('active');
        expect(res.body[0].monthly_amount).toBe(299);
    });

    it('returns 403 for wrong admin secret', async () => {
        const res = await request(app)
            .get('/admin/tenants')
            .set('x-admin-secret', 'wrong-secret');
        expect(res.status).toBe(403);
    });

    it('returns 403 when admin secret is missing', async () => {
        const res = await request(app).get('/admin/tenants');
        expect(res.status).toBe(403);
    });
});

// ─── POST /admin/tenants ──────────────────────────────────────────────────────

describe('POST /admin/tenants', () => {
    const VALID_BODY = {
        slug: 'newco',
        name: 'New Co',
        hr_email: 'hr@newco.com',
        odoo_url: 'https://newco.odoo.com',
        odoo_db: 'newco_db',
        odoo_username: 'admin@newco.com',
        odoo_password: 'secret123',
        contact_name: 'Bob Jones',
        contact_email: 'bob@newco.com',
        subscription_plan: 'professional',
        subscription_status: 'trial',
        subscription_start: '2026-01-01',
        subscription_renewal: '2026-07-01',
        monthly_amount: 199,
    };

    it('creates tenant with valid body and correct secret', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);
        mockTenantStore.saveTenant.mockResolvedValue(undefined);

        const res = await request(app)
            .post('/admin/tenants')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send(VALID_BODY);

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.slug).toBe('newco');
        expect(mockTenantStore.saveTenant).toHaveBeenCalledWith(
            'newco',
            expect.objectContaining({ name: 'New Co', subscription_plan: 'professional', subscription_number: '' })
        );
        expect(mockGenerateSubscriptionNumber).not.toHaveBeenCalled();
    });

    it('preserves created_at when updating an existing tenant', async () => {
        const ORIGINAL_CREATED = '2025-03-01T00:00:00.000Z';
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, created_at: ORIGINAL_CREATED });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);

        await request(app)
            .post('/admin/tenants')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ ...VALID_BODY, slug: 'testcorp' });

        const saved = (mockTenantStore.saveTenant as jest.Mock).mock.calls[0][1];
        expect(saved.created_at).toBe(ORIGINAL_CREATED);
    });

    it('returns 400 with missing required field', async () => {
        const res = await request(app)
            .post('/admin/tenants')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ ...VALID_BODY, hr_email: undefined });
        expect(res.status).toBe(400);
    });

    it('returns 403 with wrong admin secret', async () => {
        const res = await request(app)
            .post('/admin/tenants')
            .set('x-admin-secret', 'wrong')
            .send(VALID_BODY);
        expect(res.status).toBe(403);
    });
});

// ─── GET /admin/tenants/:slug ─────────────────────────────────────────────────

describe('GET /admin/tenants/:slug', () => {
    it('returns single tenant without password', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);

        const res = await request(app)
            .get('/admin/tenants/testcorp')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Test Corp');
        expect(res.body.slug).toBe('testcorp');
        expect(res.body).not.toHaveProperty('odoo_password');
    });

    it('returns 404 when slug not found', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .get('/admin/tenants/nonexistent')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(404);
    });

    it('returns 403 without admin secret', async () => {
        const res = await request(app).get('/admin/tenants/testcorp');
        expect(res.status).toBe(403);
    });
});

// ─── PUT /admin/tenants/:slug ─────────────────────────────────────────────────

describe('PUT /admin/tenants/:slug', () => {
    it('updates subscription_status to overdue', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockTenantStore.saveTenant.mockResolvedValue(undefined);

        const res = await request(app)
            .put('/admin/tenants/testcorp')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ subscription_status: 'overdue' });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.tenant.subscription_status).toBe('overdue');
        expect(mockGenerateSubscriptionNumber).not.toHaveBeenCalled();
    });

    it('returns 404 when tenant not found', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .put('/admin/tenants/ghost')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ subscription_status: 'active' });

        expect(res.status).toBe(404);
    });

    it('returns 403 without admin secret', async () => {
        const res = await request(app)
            .put('/admin/tenants/testcorp')
            .send({ subscription_status: 'active' });
        expect(res.status).toBe(403);
    });
});

// ─── DELETE /admin/tenants/:slug ──────────────────────────────────────────────

describe('DELETE /admin/tenants/:slug', () => {
    it('deletes a tenant and returns success', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_number: '' });
        mockTenantStore.deleteTenant.mockResolvedValue(undefined);

        const res = await request(app)
            .delete('/admin/tenants/testcorp')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(mockTenantStore.deleteTenant).toHaveBeenCalledWith('testcorp');
    });

    it('archives an activated tenant instead of deleting its subscription number', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_number: 'SP-00042' });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);

        const res = await request(app)
            .delete('/admin/tenants/testcorp')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ success: true, archived: true });
        expect(mockTenantStore.deleteTenant).not.toHaveBeenCalled();
        expect(mockTenantStore.saveTenant).toHaveBeenCalledWith(
            'testcorp',
            expect.objectContaining({
                subscription_number: 'SP-00042',
                subscription_status: 'cancelled',
                enabled: false,
            })
        );
    });

    it('returns 404 when tenant not found', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .delete('/admin/tenants/ghost')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(404);
    });

    it('returns 403 without admin secret', async () => {
        const res = await request(app).delete('/admin/tenants/testcorp');
        expect(res.status).toBe(403);
    });
});

// ─── GET /admin/tenants/:slug/health ─────────────────────────────────────────

describe('POST /admin/tenants/:slug/activate', () => {
    it('assigns a subscription number only during activation', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_status: 'draft', subscription_number: '' });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);
        mockCertificationStore.getLatest.mockResolvedValue({
            id: 'run-pass',
            tenantId: 'testcorp',
            mode: 'safe',
            status: 'pass',
            started_at: '2026-01-01T00:00:00.000Z',
            finished_at: '2026-01-01T00:01:00.000Z',
            summary: { passed: 1, warnings: 0, failed: 0, skipped: 0, blocking_failures: 0 },
            employees: [],
            scenarios: [],
            sanitized_errors: [],
        });

        const res = await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.subscription_number).toBe('SP-00099');
        expect(mockGenerateSubscriptionNumber).toHaveBeenCalledTimes(1);
        expect(mockTenantStore.saveTenant).toHaveBeenCalledWith(
            'testcorp',
            expect.objectContaining({
                subscription_number: 'SP-00099',
                subscription_status: 'trial',
            })
        );
    });

    it('is idempotent when a tenant already has a subscription number', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_number: 'SP-00042' });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);

        const res = await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.subscription_number).toBe('SP-00042');
        expect(mockGenerateSubscriptionNumber).not.toHaveBeenCalled();
    });

    it('gives a trial client created without a code its code and keeps it on trial', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_status: 'trial', subscription_number: '' });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);
        mockCertificationStore.getLatest.mockResolvedValue({
            id: 'run-warn', tenantId: 'testcorp', mode: 'safe', status: 'warn',
            started_at: '2026-01-01T00:00:00.000Z', finished_at: '2026-01-01T00:01:00.000Z',
            summary: { passed: 1, warnings: 1, failed: 0, skipped: 0, blocking_failures: 0 },
            employees: [], scenarios: [], sanitized_errors: [],
        });

        const res = await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.subscription_number).toBe('SP-00099');
        expect(mockTenantStore.saveTenant).toHaveBeenCalledWith(
            'testcorp',
            expect.objectContaining({ subscription_number: 'SP-00099', subscription_status: 'trial' }),
        );
    });

    it('does not move an active client back to trial', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_number: 'SP-00042' });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);

        await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(mockTenantStore.saveTenant).toHaveBeenCalledWith(
            'testcorp',
            expect.objectContaining({ subscription_status: 'active' }),
        );
    });

    it('blocks draft activation when certification is missing', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_status: 'draft', subscription_number: '' });

        const res = await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(res.status).toBe(422);
        expect(res.body.error).toContain('certification');
        expect(mockTenantStore.saveTenant).not.toHaveBeenCalled();
    });

    it('blocks draft activation when latest certification failed without override', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_status: 'draft', subscription_number: '' });
        mockCertificationStore.getLatest.mockResolvedValue({
            id: 'run-fail',
            tenantId: 'testcorp',
            mode: 'safe',
            status: 'fail',
            started_at: '2026-01-01T00:00:00.000Z',
            finished_at: '2026-01-01T00:01:00.000Z',
            summary: { passed: 0, warnings: 0, failed: 1, skipped: 0, blocking_failures: 1 },
            employees: [],
            scenarios: [],
            sanitized_errors: [],
        });

        const res = await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(res.status).toBe(422);
        expect(res.body.run_id).toBe('run-fail');
        expect(mockTenantStore.saveTenant).not.toHaveBeenCalled();
    });

    it('allows draft activation when failed certification has override', async () => {
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, subscription_status: 'draft', subscription_number: '' });
        mockTenantStore.saveTenant.mockResolvedValue(undefined);
        mockCertificationStore.getLatest.mockResolvedValue({
            id: 'run-fail',
            tenantId: 'testcorp',
            mode: 'safe',
            status: 'fail',
            started_at: '2026-01-01T00:00:00.000Z',
            finished_at: '2026-01-01T00:01:00.000Z',
            summary: { passed: 0, warnings: 0, failed: 1, skipped: 0, blocking_failures: 1 },
            employees: [],
            scenarios: [],
            sanitized_errors: [],
        });
        mockCertificationStore.getOverride.mockResolvedValue({
            run_id: 'run-fail',
            note: 'Accepted risk for first rollout',
            approved_at: '2026-01-01T00:02:00.000Z',
        });

        const res = await request(app)
            .post('/admin/tenants/testcorp/activate')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.subscription_number).toBe('SP-00099');
    });
});

describe('tenant certification admin endpoints', () => {
    const PASS_RUN = {
        id: 'run-1',
        tenantId: 'testcorp',
        mode: 'safe' as const,
        status: 'pass' as const,
        started_at: '2026-01-01T00:00:00.000Z',
        finished_at: '2026-01-01T00:01:00.000Z',
        summary: { passed: 4, warnings: 0, failed: 0, skipped: 0, blocking_failures: 0 },
        employees: [{ label: 'Employee 1', employee_id: 42, login_ok: true, company_id: 1 }],
        scenarios: [],
        sanitized_errors: [],
    };

    it('rejects certification runs with zero employees', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);

        const res = await request(app)
            .post('/admin/tenants/testcorp/certification/run')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ mode: 'safe', employees: [] });

        expect(res.status).toBe(400);
        expect(mockRunTenantCertification).not.toHaveBeenCalled();
    });

    it('rejects certification runs with more than twenty employees', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);

        const employees = Array.from({ length: 21 }, (_, n) => n + 1).map(i => ({
            label: `Employee ${i}`,
            identifier: `EMP${i}`,
            pin: '1234',
            login_method: 'barcode_pin',
        }));
        const res = await request(app)
            .post('/admin/tenants/testcorp/certification/run')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ mode: 'safe', employees });

        expect(res.status).toBe(400);
        expect(mockRunTenantCertification).not.toHaveBeenCalled();
    });

    it('runs certification and stores sanitized report', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockRunTenantCertification.mockResolvedValue(PASS_RUN as any);

        const res = await request(app)
            .post('/admin/tenants/testcorp/certification/run')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({
                mode: 'safe',
                employees: [{ identifier: 'EMP007', pin: '1234', login_method: 'barcode_pin' }],
                options: { include_attachments: true },
            });

        expect(res.status).toBe(200);
        expect(res.body.id).toBe('run-1');
        expect(mockRunTenantCertification).toHaveBeenCalledWith('testcorp', SAMPLE_TENANT, expect.objectContaining({ mode: 'safe' }));
        expect(mockCertificationStore.saveRun).toHaveBeenCalledWith(PASS_RUN);
    });

    it('returns latest certification report', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockCertificationStore.getLatest.mockResolvedValue(PASS_RUN as any);

        const res = await request(app)
            .get('/admin/tenants/testcorp/certification/latest')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.run.id).toBe('run-1');
    });

    it('rejects override without a long enough note', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);

        const res = await request(app)
            .post('/admin/tenants/testcorp/certification/override')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ run_id: 'run-1', note: 'short' });

        expect(res.status).toBe(400);
        expect(mockCertificationStore.saveOverride).not.toHaveBeenCalled();
    });

    it('stores override for an existing run', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockCertificationStore.getRun.mockResolvedValue({ ...PASS_RUN, status: 'fail' } as any);

        const res = await request(app)
            .post('/admin/tenants/testcorp/certification/override')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ run_id: 'run-1', note: 'Accepted risk for rollout' });

        expect(res.status).toBe(200);
        expect(mockCertificationStore.saveOverride).toHaveBeenCalledWith('testcorp', 'run-1', 'Accepted risk for rollout');
    });
});

describe('GET /admin/tenants/:slug/odoo-employees', () => {
    it('lists employees with flags only, never the PIN or barcode values', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchRead.mockResolvedValue([
            { id: 7, name: 'Sara Mendez', work_email: 'sara@testcorp.com', job_title: 'HR', barcode: 'EMP7', pin: '4321' },
            { id: 8, name: 'Omar', work_email: false, job_title: false, barcode: false, pin: false },
        ]);

        const res = await request(app)
            .get('/admin/tenants/testcorp/odoo-employees?q=sa')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.employees).toEqual([
            { id: 7, name: 'Sara Mendez', work_email: 'sara@testcorp.com', job_title: 'HR', company_id: null, company_name: null, has_barcode: true, has_pin: true },
            { id: 8, name: 'Omar', work_email: null, job_title: null, company_id: null, company_name: null, has_barcode: false, has_pin: false },
        ]);
        expect(JSON.stringify(res.body)).not.toContain('4321');
        expect(JSON.stringify(res.body)).not.toContain('EMP7');
        const [, model, domain, , opts] = MOCK_ODOO_CLIENT.searchRead.mock.calls[0];
        expect(model).toBe('hr.employee');
        expect(domain).toEqual(['|', ['name', 'ilike', 'sa'], ['work_email', 'ilike', 'sa']]);
        expect(opts).toEqual(expect.objectContaining({ limit: 50 }));
    });

    it('filters by company and returns the company of each employee', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchRead.mockResolvedValue([
            { id: 9, name: 'Lina', work_email: 'lina@testcorp.com', job_title: false, company_id: [2, 'Technostream - UAE'], barcode: false, pin: false },
        ]);

        const res = await request(app)
            .get('/admin/tenants/testcorp/odoo-employees?company_id=2')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.employees[0]).toEqual(expect.objectContaining({ company_id: 2, company_name: 'Technostream - UAE' }));
        const [, , domain] = MOCK_ODOO_CLIENT.searchRead.mock.calls[0];
        expect(domain).toEqual([['company_id', '=', 2]]);
    });

    it('explains why the list could not be loaded', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.authenticate.mockRejectedValueOnce(new Error('Authentication failed (uid is false)'));

        const res = await request(app)
            .get('/admin/tenants/testcorp/odoo-employees')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(502);
        expect(res.body.error).toMatch(/wrong username or password/i);
    });

    it('returns 404 for an unknown tenant', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);
        const res = await request(app)
            .get('/admin/tenants/ghost/odoo-employees')
            .set('x-admin-secret', TEST_ADMIN_SECRET);
        expect(res.status).toBe(404);
    });
});

describe('GET /admin/tenants/:slug/odoo-companies', () => {
    it('lists the companies the Odoo login can see and whether each has employees', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.searchRead.mockImplementation(async (_uid: number, model: string, domain: any[] = []) => {
            if (model === 'res.company') return [{ id: 1, name: 'Technostream - KSA' }, { id: 3, name: 'Empty Co' }];
            if (model === 'hr.employee') return domain[0]?.[2] === 1 ? [{ id: 42 }] : [];
            return [];
        });

        const res = await request(app)
            .get('/admin/tenants/testcorp/odoo-companies')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.companies).toEqual([
            { id: 1, name: 'Technostream - KSA', has_employees: true },
            { id: 3, name: 'Empty Co', has_employees: false },
        ]);
    });

    it('explains why the companies could not be loaded', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.authenticate.mockRejectedValueOnce(new Error('Authentication failed (uid is false)'));

        const res = await request(app)
            .get('/admin/tenants/testcorp/odoo-companies')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(502);
        expect(res.body.error).toMatch(/wrong username or password/i);
    });
});

describe('POST /admin/tenants/:slug/certification/run — employee cap', () => {
    const employee = (n: number) => ({ identifier: String(n), login_method: 'odoo_employee' });

    it('accepts one employee per company for a group of up to 20 companies', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockRunTenantCertification.mockResolvedValue({ id: 'run-1', status: 'pass' } as any);
        mockCertificationStore.saveRun.mockResolvedValue(undefined as any);

        const res = await request(app)
            .post('/admin/tenants/testcorp/certification/run')
            .set('x-admin-secret', TEST_ADMIN_SECRET)
            .send({ mode: 'safe', employees: Array.from({ length: 20 }, (_, i) => employee(i + 1)) });

        expect(res.status).toBe(200);
    });
});

describe('GET /admin/tenants/:slug/health', () => {
    it('returns ok:true with version and latency on successful Odoo connect', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.authenticate.mockResolvedValue(1);
        MOCK_ODOO_CLIENT.getVersion.mockResolvedValue(17);

        const res = await request(app)
            .get('/admin/tenants/testcorp/health')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
        expect(res.body.odoo_version).toBe(17);
        expect(res.body).toHaveProperty('latency_ms');
    });

    it('returns ok:false when Odoo authentication fails', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        MOCK_ODOO_CLIENT.authenticate.mockRejectedValue(new Error('Authentication failed'));

        const res = await request(app)
            .get('/admin/tenants/testcorp/health')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200); // health probes always return 200
        expect(res.body.ok).toBe(false);
        expect(res.body.error).toMatch(/authentication failed/i);
    });

    it('names the missing database instead of dumping the Odoo traceback', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        const faultString = 'Traceback (most recent call last):\n  File "registry.py"\npsycopg2.OperationalError: FATAL:  database "acme.dev" does not exist\n';
        MOCK_ODOO_CLIENT.authenticate.mockRejectedValue(
            Object.assign(new Error(`XML-RPC fault: ${faultString}`), { faultString }),
        );

        const res = await request(app)
            .get('/admin/tenants/testcorp/health')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.body.ok).toBe(false);
        expect(res.body.error).toBe('Database "acme.dev" does not exist on this Odoo server. Check the database name.');
    });

    it('returns 404 when tenant not found', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .get('/admin/tenants/ghost/health')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(404);
    });
});

// ─── GET /admin/stats ─────────────────────────────────────────────────────────

describe('GET /admin/stats', () => {
    it('returns platform-wide aggregates', async () => {
        mockTenantStore.listTenants.mockResolvedValue({
            active1: { ...SAMPLE_TENANT, subscription_status: 'active', monthly_amount: 100 },
            active2: { ...SAMPLE_TENANT, subscription_status: 'active', monthly_amount: 200 },
            overdue1: { ...SAMPLE_TENANT, subscription_status: 'overdue', monthly_amount: 50 },
            trial1: { ...SAMPLE_TENANT, subscription_status: 'trial', monthly_amount: 0 },
        });
        mockPushStore.listAllTokens.mockResolvedValue([
            { tenantId: 'active1', employeeId: 1 },
            { tenantId: 'active1', employeeId: 2 },
            { tenantId: 'active2', employeeId: 3 },
        ]);

        const res = await request(app)
            .get('/admin/stats')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.total).toBe(4);
        expect(res.body.active).toBe(2);
        expect(res.body.overdue).toBe(1);
        expect(res.body.trial).toBe(1);
        expect(res.body.total_push_tokens).toBe(3);
        expect(res.body.monthly_revenue).toBe(350); // 100+200+50 (overdue still counts)
        expect(Array.isArray(res.body.upcoming_renewals)).toBe(true);
    });

    it('returns 403 without admin secret', async () => {
        const res = await request(app).get('/admin/stats');
        expect(res.status).toBe(403);
    });
});

// ─── JWT protection on protected routes ───────────────────────────────────────

describe('JWT protection — edge cases', () => {
    it('returns 401 when Authorization header is missing', async () => {
        const res = await request(app).get('/time-off?employee_id=1');
        expect(res.status).toBe(401);
    });

    it('returns 401 for an invalid JWT', async () => {
        const res = await request(app)
            .get('/time-off?employee_id=1')
            .set('Authorization', 'Bearer invalid.token.here');
        expect(res.status).toBe(401);
    });

    it('returns 401 for an expired JWT', async () => {
        const expiredToken = jwt.sign(
            { id: 42, name: 'Test', role: 'employee', tenantId: 'testcorp' },
            TEST_JWT_SECRET,
            { expiresIn: -1 } // already expired
        );
        const res = await request(app)
            .get('/time-off?employee_id=1')
            .set('Authorization', `Bearer ${expiredToken}`);
        expect(res.status).toBe(401);
    });

    it('returns 401 for a JWT signed with the wrong secret', async () => {
        const wrongToken = jwt.sign(
            { id: 42, name: 'Test', role: 'employee', tenantId: 'testcorp' },
            'wrong-secret-key'
        );
        const res = await request(app)
            .get('/time-off?employee_id=1')
            .set('Authorization', `Bearer ${wrongToken}`);
        expect(res.status).toBe(401);
    });

    it('returns 401 for malformed Authorization header (no token after Bearer)', async () => {
        const res = await request(app)
            .get('/time-off?employee_id=1')
            .set('Authorization', 'Bearer ');
        expect(res.status).toBe(401);
    });

    it('returns 401 for non-Bearer scheme', async () => {
        const token = jwt.sign({ id: 42, tenantId: 'testcorp' }, TEST_JWT_SECRET);
        const res = await request(app)
            .get('/time-off?employee_id=1')
            .set('Authorization', `Basic ${token}`);
        expect(res.status).toBe(401);
    });
});

// ─── GET /admin/tenants/:slug/devices ─────────────────────────────────────────

describe('GET /admin/tenants/:slug/devices', () => {
    it('returns device list for a known tenant', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockPushStore.listDevicesForTenant.mockResolvedValue([
            { employeeId: 1, token_preview: 'ExponentPushToken[abc…', registered_at: '2026-01-01T00:00:00.000Z' },
            { employeeId: 2, token_preview: 'ExponentPushToken[xyz…', registered_at: '2026-01-02T00:00:00.000Z' },
        ]);

        const res = await request(app)
            .get('/admin/tenants/testcorp/devices')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body).toHaveLength(2);
        expect(res.body[0]).toMatchObject({ employeeId: 1, token_preview: expect.stringContaining('…') });
    });

    it('returns empty array when no devices registered', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockPushStore.listDevicesForTenant.mockResolvedValue([]);

        const res = await request(app)
            .get('/admin/tenants/testcorp/devices')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('returns 404 when tenant slug not found', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .get('/admin/tenants/ghost/devices')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(404);
    });

    it('returns 403 without admin secret', async () => {
        const res = await request(app).get('/admin/tenants/testcorp/devices');
        expect(res.status).toBe(403);
    });
});

// ─── GET /admin/tenants/:slug/notifications ───────────────────────────────────

describe('GET /admin/tenants/:slug/notifications', () => {
    const MOCK_NOTIFICATIONS = [
        { id: 'n1', employeeId: 42, title: 'Leave approved', message: 'Your leave was approved', type: 'request_approved' as const, read: false, timestamp: '2026-05-01T10:00:00.000Z' },
        { id: 'n2', employeeId: 42, title: 'Expense rejected', message: 'Expense #5 was rejected', type: 'request_rejected' as const, read: true, timestamp: '2026-05-02T09:00:00.000Z' },
    ];

    it('returns paginated notification history for a tenant', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockNotificationStore.listAllForTenant.mockResolvedValue({ total: 2, items: MOCK_NOTIFICATIONS });

        const res = await request(app)
            .get('/admin/tenants/testcorp/notifications')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.total).toBe(2);
        expect(res.body.items).toHaveLength(2);
        expect(res.body.items[0].id).toBe('n1');
    });

    it('passes limit and offset query params to store', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockNotificationStore.listAllForTenant.mockResolvedValue({ total: 100, items: [] });

        await request(app)
            .get('/admin/tenants/testcorp/notifications?limit=10&offset=20')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(mockNotificationStore.listAllForTenant).toHaveBeenCalledWith('testcorp', 10, 20);
    });

    it('caps limit at 200 (rejects absurdly large values)', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockNotificationStore.listAllForTenant.mockResolvedValue({ total: 0, items: [] });

        await request(app)
            .get('/admin/tenants/testcorp/notifications?limit=9999')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(mockNotificationStore.listAllForTenant).toHaveBeenCalledWith('testcorp', 200, 0);
    });

    it('returns empty items when no notifications exist', async () => {
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
        mockNotificationStore.listAllForTenant.mockResolvedValue({ total: 0, items: [] });

        const res = await request(app)
            .get('/admin/tenants/testcorp/notifications')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(200);
        expect(res.body.total).toBe(0);
        expect(res.body.items).toEqual([]);
    });

    it('returns 404 when tenant slug not found', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);

        const res = await request(app)
            .get('/admin/tenants/ghost/notifications')
            .set('x-admin-secret', TEST_ADMIN_SECRET);

        expect(res.status).toBe(404);
    });

    it('returns 403 without admin secret', async () => {
        const res = await request(app).get('/admin/tenants/testcorp/notifications');
        expect(res.status).toBe(403);
    });
});
