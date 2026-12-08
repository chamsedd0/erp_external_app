import request from 'supertest';
import app from '../../index';
import { config } from '../../config';
import { tenantStore } from '../../lib/tenantStore';
import { getOdooClient } from '../../odoo/client';
import { attendanceDeviceStore } from '../../lib/attendanceDeviceStore';
import { SAMPLE_TENANT, makeMockOdooClient } from './helpers';

jest.mock('../../lib/tenantStore');
jest.mock('../../odoo/client');
jest.mock('../../lib/attendanceDeviceStore');
jest.mock('../../lib/adminAuditStore', () => ({ logAdminEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/redis', () => ({
    redisGet: jest.fn().mockResolvedValue(null),
    redisSet: jest.fn().mockResolvedValue(undefined),
    redisDel: jest.fn().mockResolvedValue(undefined),
    redisScan: jest.fn().mockResolvedValue([]),
    redisSetNX: jest.fn().mockResolvedValue(true),
    redisSAdd: jest.fn().mockResolvedValue(1),
    redisSRem: jest.fn().mockResolvedValue(1),
    redisSMembers: jest.fn().mockResolvedValue([]),
    redisLPush: jest.fn().mockResolvedValue(1),
    redisLRange: jest.fn().mockResolvedValue([]),
    redisTrim: jest.fn().mockResolvedValue(undefined),
    redisIncr: jest.fn().mockResolvedValue(1),
    redisDelIfValue: jest.fn().mockResolvedValue(true),
    redisCommand: jest.fn().mockResolvedValue(null),
}));

const mockTenantStore = tenantStore as jest.Mocked<typeof tenantStore>;
const mockGetOdooClient = getOdooClient as jest.MockedFunction<typeof getOdooClient>;
const mockDevices = attendanceDeviceStore as jest.Mocked<typeof attendanceDeviceStore>;

let mockClient: ReturnType<typeof makeMockOdooClient>;
const admin = () => ({ 'x-admin-secret': config.adminSecret });

beforeEach(() => {
    jest.clearAllMocks();
    mockClient = makeMockOdooClient();
    mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT } as any);
    mockGetOdooClient.mockReturnValue(mockClient as any);
    mockDevices.list.mockResolvedValue([{ employee_id: 42, device_name: 'Pixel 8', enrolled_at: '2026-11-09T00:00:00Z' }]);
});

describe('admin attendance', () => {
    it('requires the admin secret', async () => {
        const res = await request(app).get('/admin/tenants/testcorp/attendance');
        expect(res.status).toBe(403);
    });

    it('reports Odoo readiness and bound phones', async () => {
        mockClient.getSchema.mockResolvedValue({ partner_latitude: { type: 'float' }, partner_longitude: { type: 'float' } });
        const res = await request(app).get('/admin/tenants/testcorp/attendance').set(admin());
        expect(res.status).toBe(200);
        expect(res.body.odoo).toEqual({ ok: true, geo_supported: true, radius_field: null });
        expect(res.body.settings).toEqual({ geofence_enabled: true, default_radius_m: 100, require_biometric: true });
        expect(res.body.devices).toHaveLength(1);
    });

    it('resets an employee phone', async () => {
        const res = await request(app).delete('/admin/tenants/testcorp/attendance/devices/42').set(admin());
        expect(res.status).toBe(200);
        expect(mockDevices.reset).toHaveBeenCalledWith('testcorp', 42);
    });

    it('creates the radius field and the form view', async () => {
        mockClient.getSchema.mockResolvedValue({ partner_latitude: { type: 'float' }, partner_longitude: { type: 'float' } });
        mockClient.searchRead.mockImplementation(async (_uid: number, model: string) => {
            if (model === 'ir.model') return [{ id: 77 }];
            if (model === 'ir.model.data') return [{ res_id: 500 }];
            return [];
        });
        const res = await request(app).post('/admin/tenants/testcorp/attendance/radius-field').set(admin());
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ success: true, field_created: true, view: 'created' });
        const fieldCall = mockClient.createRecord.mock.calls.find((c: any[]) => c[1] === 'ir.model.fields');
        expect(fieldCall[2]).toMatchObject({ name: 'x_attendance_radius', model_id: 77, ttype: 'integer', state: 'manual' });
        const viewCall = mockClient.createRecord.mock.calls.find((c: any[]) => c[1] === 'ir.ui.view');
        expect(viewCall[2]).toMatchObject({ inherit_id: 500, model: 'res.partner', mode: 'extension' });
        expect(viewCall[2].arch).toContain("//group[@name='geo_location']");
    });

    it('asks to install base_geolocalize when Lat / Long are missing', async () => {
        mockClient.getSchema.mockResolvedValue({ name: { type: 'char' } });
        const res = await request(app).post('/admin/tenants/testcorp/attendance/radius-field').set(admin());
        expect(res.status).toBe(422);
        expect(res.body.error).toMatch(/base_geolocalize/);
        expect(mockClient.createRecord).not.toHaveBeenCalled();
    });
});
