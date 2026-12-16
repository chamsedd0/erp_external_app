import request from 'supertest';
import app from '../../index';
import { tenantStore } from '../../lib/tenantStore';
import { getOdooClient } from '../../odoo/client';
import { authHeader, SAMPLE_TENANT, makeMockOdooClient, mockSearchReadByModel, CUSTOM_FIELD_SCHEMA, TAMPERED_CUSTOM_VALUES, expectOnlyRealCustomValues } from './helpers';
import { _leaveTypeModel } from '../../routes/time_off';

jest.mock('../../lib/tenantStore');
jest.mock('../../odoo/client');

const mockTenantStore = tenantStore as jest.Mocked<typeof tenantStore>;
const mockGetOdooClient = getOdooClient as jest.MockedFunction<typeof getOdooClient>;

let mockClient: ReturnType<typeof makeMockOdooClient>;

beforeEach(() => {
    jest.clearAllMocks();
    mockClient = makeMockOdooClient();
    mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);
    mockGetOdooClient.mockReturnValue(mockClient as any);
});

// ─── GET /time-off ─────────────────────────────────────────────────────────────

describe('GET /time-off', () => {
    it('returns leave list for a valid JWT', async () => {
        // First call: probe for leave type field (will succeed)
        mockClient.searchRead
            .mockResolvedValueOnce([]) // probe
            .mockResolvedValueOnce([{ id: 1, name: 'Annual Leave', state: 'validate', employee_id: [42, 'Alice'], work_entry_type_id: [5, 'Annual'] }]);

        const res = await request(app)
            .get('/time-off?employee_id=42')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('leaves');
    });

    it('returns 401 without JWT', async () => {
        const res = await request(app).get('/time-off?employee_id=42');
        expect(res.status).toBe(401);
    });

    it('returns 401 when tenantId not found in Redis', async () => {
        mockTenantStore.getTenant.mockResolvedValue(null);
        const res = await request(app)
            .get('/time-off?employee_id=42')
            .set('Authorization', authHeader());
        expect(res.status).toBe(401);
    });

    it('derives employee_id from JWT when query param is missing', async () => {
        const res = await request(app)
            .get('/time-off')
            .set('Authorization', authHeader());
        expect(res.status).toBe(200);
    });

    it('returns 500 when Odoo searchRead throws', async () => {
        mockClient.searchRead.mockRejectedValue(new Error('Odoo connection refused'));
        const res = await request(app)
            .get('/time-off?employee_id=42')
            .set('Authorization', authHeader());
        expect(res.status).toBe(500);
    });
});

// ─── GET /time-off/types ───────────────────────────────────────────────────────

describe('GET /time-off/types', () => {
    it('returns leave types from hr.leave.type', async () => {
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => [
                { id: 1, name: 'Annual Leave' },
                { id: 2, name: 'Sick Leave' },
            ],
        });

        const res = await request(app)
            .get('/time-off/types')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body.types).toHaveLength(2);
    });

    it('falls back to hr.work.entry.type when hr.leave.type returns empty', async () => {
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => [],
            'hr.work.entry.type': () => [
                { id: 10, name: 'Annual Leave', code: 'LEAVE_ANNUAL' },
                { id: 11, name: 'Sick Leave', code: 'LEAVE_SICK' },
                { id: 12, name: 'Work Entry', code: 'WORK_NORMAL' },
            ],
        });

        const res = await request(app)
            .get('/time-off/types')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        // Only LEAVE_ prefixed entries should be returned
        expect(res.body.types.every((t: any) => !t.code?.startsWith('WORK'))).toBe(true);
    });

    it('reads selectable hr.work.entry.type records with balances on Odoo 20', async () => {
        _leaveTypeModel.clear();
        const workEntryReads: any[][] = [];
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => { throw new Error("Object hr.leave.type doesn't exist"); },
            'hr.work.entry.type': (domain, fields) => {
                workEntryReads.push([domain, fields]);
                return [
                    { id: 4, name: 'Generic Time Off', country_id: false, requires_allocation: true, virtual_remaining_leaves: 0, max_leaves: 0 },
                    { id: 407, name: 'Generic Time Off', country_id: [1, 'Morocco'], requires_allocation: true, virtual_remaining_leaves: 18, max_leaves: 20 },
                    { id: 7, name: 'Leave without pay', country_id: false, requires_allocation: false, virtual_remaining_leaves: 0, max_leaves: 0 },
                ];
            },
        });

        const res = await request(app)
            .get('/time-off/types')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(workEntryReads[0][0]).toEqual([['time_off_selectable', '=', true]]);
        expect(workEntryReads[0][1]).not.toContain('remaining_leaves');
        expect(res.body.types.map((t: any) => t.id)).toEqual([407, 7]);
        expect(res.body.types[0].remaining_leaves).toBe(18);
        expect(res.body.types[0].requestable).toBe(true);
        // No allocation means no balance to show
        expect(res.body.types[1].remaining_leaves).toBeUndefined();
        _leaveTypeModel.clear();
    });

    it('leaves out balances counted in hours on Odoo 20', async () => {
        _leaveTypeModel.clear();
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => { throw new Error("Object hr.leave.type doesn't exist"); },
            'hr.work.entry.type': () => [
                { id: 5, name: 'Compensatory Time Off', country_id: false, unit_of_measure: 'hour', requires_allocation: true, virtual_remaining_leaves: 16, max_leaves: 16 },
            ],
        });

        const res = await request(app)
            .get('/time-off/types')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body.types[0].remaining_leaves).toBeUndefined();
        expect(res.body.types[0].requestable).toBe(true);
        _leaveTypeModel.clear();
    });

    it('adds requestability metadata when leave balance fields are available', async () => {
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => [
                { id: 1, name: 'Annual Leave', requires_allocation: 'yes', virtual_remaining_leaves: 0, max_leaves: 0 },
                { id: 2, name: 'Unpaid Leave', requires_allocation: 'no', virtual_remaining_leaves: 0, max_leaves: 0 },
            ],
        });

        const res = await request(app)
            .get('/time-off/types')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body.types[0].requestable).toBe(false);
        expect(res.body.types[0].unavailable_reason).toMatch(/allocation/i);
        expect(res.body.types[1].requestable).toBe(true);
    });

    it('passes the authenticated employee_id in the Odoo read context (balances are employee-scoped)', async () => {
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => [
                { id: 1, name: 'Annual Leave', requires_allocation: 'yes', virtual_remaining_leaves: 12, max_leaves: 20 },
            ],
        });

        const res = await request(app)
            .get('/time-off/types')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        const typesCall = mockClient.searchRead.mock.calls.find((c: any[]) => c[1] === 'hr.leave.type');
        expect(typesCall).toBeDefined();
        expect(typesCall![4]?.context).toMatchObject({ employee_id: 42 });
        expect(res.body.types[0].remaining_leaves).toBe(12);
        expect(res.body.types[0].allocated_leaves).toBe(20);
    });
});

// ─── GET /time-off/pending ─────────────────────────────────────────────────────

describe('GET /time-off/pending', () => {
    it('returns pending leaves (state in draft/confirm)', async () => {
        mockClient.searchRead.mockResolvedValueOnce([
            { id: 5, name: null, state: 'confirm', date_from: '2025-01-10 00:00:00', date_to: '2025-01-12 00:00:00', number_of_days: 2 },
        ]);

        const res = await request(app)
            .get('/time-off/pending?employee_id=42')
            .set('Authorization', authHeader());

        expect(res.status).toBe(200);
        expect(res.body.leaves).toHaveLength(1);
    });
});

// ─── POST /time-off ────────────────────────────────────────────────────────────

describe('POST /time-off', () => {
    const VALID_BODY = {
        employee_id: 42,
        leave_type_id: 1,
        date_from: '2025-06-10T00:00:00',
        date_to: '2025-06-12T00:00:00',
        name: 'Summer break',
    };

    it('writes only real custom fields from custom_values, never core fields', async () => {
        mockClient.getSchema.mockResolvedValue(CUSTOM_FIELD_SCHEMA);
        mockClient.createRecord.mockResolvedValueOnce(101);
        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send({ ...VALID_BODY, custom_values: TAMPERED_CUSTOM_VALUES });

        expect(res.status).toBe(200);
        expectOnlyRealCustomValues(mockClient.createRecord.mock.calls[0][2]);
    });

    it('creates leave record and returns 200 with id', async () => {
        mockClient.createRecord.mockResolvedValueOnce(101);

        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send(VALID_BODY);

        expect(res.status).toBe(200);
        expect(res.body.id).toBe(101);
        expect(res.body.status).toBe('success');
    });

    it('sends an auto-approved Odoo 20 request back to approval', async () => {
        _leaveTypeModel.clear();
        mockSearchReadByModel(mockClient, {
            'hr.leave.type': () => { throw new Error("Object hr.leave.type doesn't exist"); },
            'hr.leave': (domain) => (domain[0]?.[0] === 'id' ? [{ id: 101, state: 'validate', validation_type: 'manager' }] : []),
        });
        mockClient.createRecord.mockResolvedValueOnce(101);

        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send(VALID_BODY);

        expect(res.status).toBe(200);
        expect(mockClient.callMethod).toHaveBeenCalledWith(
            expect.any(Number), 'hr.leave', 'action_back_to_approval', [101], {}, expect.anything()
        );
        _leaveTypeModel.clear();
    });

    it('leaves requests alone on Odoo versions that keep hr.leave.type', async () => {
        mockClient.createRecord.mockResolvedValueOnce(101);

        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send(VALID_BODY);

        expect(res.status).toBe(200);
        expect(mockClient.callMethod).not.toHaveBeenCalledWith(
            expect.any(Number), 'hr.leave', 'action_back_to_approval', expect.anything(), expect.anything(), expect.anything()
        );
    });

    it('returns 400 when employee_id is missing', async () => {
        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send({ ...VALID_BODY, employee_id: undefined });
        expect(res.status).toBe(400);
    });

    it('returns 400 when date_from is missing', async () => {
        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send({ ...VALID_BODY, date_from: undefined });
        expect(res.status).toBe(400);
    });

    it('returns 400 when leave_type_id is missing', async () => {
        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send({ ...VALID_BODY, leave_type_id: undefined });
        expect(res.status).toBe(400);
    });

    it('returns 500 when Odoo createRecord throws', async () => {
        mockClient.createRecord.mockRejectedValueOnce(new Error('Odoo RPC error'));

        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send(VALID_BODY);

        expect(res.status).toBe(500);
    });

    it('calls uploadAttachments when attachments are provided', async () => {
        mockClient.createRecord.mockResolvedValueOnce(55);

        await request(app)
            .post('/time-off')
            .set('Authorization', authHeader())
            .send({
                ...VALID_BODY,
                attachments: [{ name: 'doc.pdf', data: 'base64data==', mimetype: 'application/pdf' }],
            });

        expect(mockClient.uploadAttachments).toHaveBeenCalledWith(1, expect.any(Array), 'hr.leave', 55, expect.any(Object));
    });

    it('probe tries holiday_status_id when work_entry_type_id raises Invalid field', async () => {
        // Use a fresh tenant so the _leaveTypeField module-level cache is clean for this probe
        const probeTenant = 'probe-tenant-holiday';
        mockTenantStore.getTenant.mockResolvedValue(SAMPLE_TENANT);

        // Probe order in time_off.ts: ['holiday_status_id', 'leave_type_id', 'time_off_type_id', 'work_entry_type_id']
        // holiday_status_id is the FIRST candidate — the default searchRead mock
        // resolves it (and the hr.employee company lookup) so it caches and is used.
        mockClient.createRecord.mockResolvedValueOnce(200);

        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader({ tenantId: probeTenant }))
            .send(VALID_BODY);

        expect(res.status).toBe(200);
        const createArgs = mockClient.createRecord.mock.calls[0];
        expect(Object.keys(createArgs[2])).toContain('holiday_status_id');
    });
});

// ─── Resilience: leave type field probe edge cases ────────────────────────────

describe('time-off — resilience: leave type field probe', () => {
    // Use a unique tenantId per test so the module-level _leaveTypeField cache
    // is always cold — jest.clearAllMocks() does NOT clear module-level state.
    let probeTenant: string;

    beforeEach(() => {
        probeTenant = 'resilience-' + Math.random().toString(36).slice(2, 8);
    });

    it('succeeds when Odoo returns extra custom fields in leave response', async () => {
        mockClient.searchRead
            .mockResolvedValueOnce([])  // probe (cold cache — always runs)
            .mockResolvedValueOnce([
                {
                    id: 10,
                    name: 'Annual Leave',
                    state: 'validate',
                    employee_id: [42, 'Alice'],
                    work_entry_type_id: [5, 'Annual'],
                    x_custom_approval_level: 'manager',  // unknown custom field
                    custom_notes: 'Need this approved',  // another custom field
                },
            ]);

        const res = await request(app)
            .get('/time-off?employee_id=42')
            .set('Authorization', authHeader({ tenantId: probeTenant }));

        expect(res.status).toBe(200);
        expect(res.body.leaves).toHaveLength(1);
    });

    it('handles state as null without crashing', async () => {
        mockClient.searchRead
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { id: 11, name: 'Sick Leave', state: null, employee_id: [42, 'Alice'], work_entry_type_id: [3, 'Sick'] },
            ]);

        const res = await request(app)
            .get('/time-off?employee_id=42')
            .set('Authorization', authHeader({ tenantId: probeTenant }));

        expect(res.status).toBe(200);
        expect(res.body.leaves[0].state).toBeNull();
    });

    it('falls back to reading without leave type field when field is rejected at runtime', async () => {
        // probe succeeds with work_entry_type_id, then runtime rejects it, then retries without field
        mockClient.searchRead
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce(new Error('Invalid field: work_entry_type_id'))  // runtime rejection
            .mockResolvedValueOnce([                                                  // retry without field
                { id: 12, name: 'Leave', state: 'validate', employee_id: [42, 'Alice'] },
            ]);

        const res = await request(app)
            .get('/time-off?employee_id=42')
            .set('Authorization', authHeader({ tenantId: probeTenant }));

        expect(res.status).toBe(200);
        expect(res.body.leaves).toHaveLength(1);
    });
});
