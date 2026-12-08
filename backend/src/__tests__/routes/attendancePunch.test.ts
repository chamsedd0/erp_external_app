import request from 'supertest';
import app from '../../index';
import { tenantStore } from '../../lib/tenantStore';
import { getOdooClient } from '../../odoo/client';
import { attendanceDeviceStore } from '../../lib/attendanceDeviceStore';
import { authHeader, SAMPLE_TENANT, makeMockOdooClient, mockSearchReadByModel } from './helpers';

jest.mock('../../lib/tenantStore');
jest.mock('../../odoo/client');
jest.mock('../../lib/attendanceDeviceStore');
// Schema cache: always miss so getModelSchema falls through to client.getSchema.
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

const SECRET = 'a'.repeat(64);
const HQ = { lat: 33.5731, lon: -7.5898 };

const PARTNER_SCHEMA = {
    name: { type: 'char' },
    partner_latitude: { type: 'float' },
    partner_longitude: { type: 'float' },
    x_attendance_radius: { type: 'integer' },
};
const ATTENDANCE_SCHEMA_V17 = {
    check_in: { type: 'datetime' }, check_out: { type: 'datetime' },
    in_latitude: { type: 'float' }, in_longitude: { type: 'float' },
    out_latitude: { type: 'float' }, out_longitude: { type: 'float' },
};

let mockClient: ReturnType<typeof makeMockOdooClient>;
let openAttendance: any[] = [];
let partnerRows: any[] = [];

function setupOdoo() {
    mockClient.getSchema.mockImplementation(async (_uid: number, model: string) => {
        if (model === 'res.partner') return PARTNER_SCHEMA;
        if (model === 'hr.attendance') return ATTENDANCE_SCHEMA_V17;
        if (model === 'hr.employee') return { address_id: { type: 'many2one' }, work_location_id: { type: 'many2one' } };
        return {};
    });
    mockSearchReadByModel(mockClient, {
        'hr.employee': () => [{ id: 42, address_id: [7, 'HQ'], work_location_id: false }],
        'res.partner': () => partnerRows,
        'hr.attendance': () => openAttendance,
    });
}

function punch(body: Record<string, any>) {
    return request(app).post('/attendance/punch').set('Authorization', authHeader()).send({
        action: 'check_in', latitude: HQ.lat, longitude: HQ.lon, accuracy: 8, device_secret: SECRET, ...body,
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockClient = makeMockOdooClient();
    openAttendance = [];
    partnerRows = [{ id: 7, name: 'HQ', partner_latitude: HQ.lat, partner_longitude: HQ.lon, x_attendance_radius: 50 }];
    mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT } as any);
    mockGetOdooClient.mockReturnValue(mockClient as any);
    mockDevices.verify.mockResolvedValue('ok');
    mockDevices.get.mockResolvedValue({ secret_hash: 'x', enrolled_at: '2026-11-09T00:00:00Z' });
    setupOdoo();
});

describe('POST /attendance/punch', () => {
    it('checks in inside the fence at server time and stores the GPS position', async () => {
        const res = await punch({});
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ status: 'success', action: 'check_in', attendance_id: 99, site: { name: 'HQ' } });
        const [, model, data] = mockClient.createRecord.mock.calls[0];
        expect(model).toBe('hr.attendance');
        expect(data).toMatchObject({ employee_id: 42, in_latitude: HQ.lat, in_longitude: HQ.lon });
        expect(data.check_in).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
        expect(mockDevices.verify).toHaveBeenCalledWith('testcorp', 42, SECRET);
    });

    it('rejects a check-in outside the radius with distance details', async () => {
        const res = await punch({ latitude: HQ.lat + 0.002 }); // ~220 m north
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('OUTSIDE_GEOFENCE');
        expect(res.body.radius_m).toBe(50);
        expect(res.body.distance_m).toBeGreaterThan(200);
        expect(mockClient.createRecord).not.toHaveBeenCalled();
    });

    it('uses the tenant default radius when the contact has none', async () => {
        partnerRows = [{ ...partnerRows[0], x_attendance_radius: 0 }];
        mockTenantStore.getTenant.mockResolvedValue({ ...SAMPLE_TENANT, attendance_default_radius_m: 300 } as any);
        const res = await punch({ latitude: HQ.lat + 0.002 });
        expect(res.status).toBe(200);
    });

    it('refuses mocked locations', async () => {
        const res = await punch({ mocked: true });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('LOCATION_MOCKED');
    });

    it('refuses a very weak GPS fix', async () => {
        const res = await punch({ accuracy: 400 });
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('LOW_ACCURACY');
    });

    it('explains when the work address has no coordinates', async () => {
        partnerRows = [{ id: 7, name: 'HQ', partner_latitude: 0, partner_longitude: 0 }];
        const res = await punch({});
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('NO_WORK_LOCATION');
        expect(res.body.unconfigured).toEqual(['HQ']);
    });

    it('requires the biometric device secret', async () => {
        const res = await punch({ device_secret: undefined });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('BIOMETRIC_REQUIRED');
    });

    it('rejects a phone that is not the bound one', async () => {
        mockDevices.verify.mockResolvedValue('mismatch');
        const res = await punch({});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('DEVICE_MISMATCH');
        expect(mockClient.createRecord).not.toHaveBeenCalled();
    });

    it('asks to link the phone first when none is bound', async () => {
        mockDevices.verify.mockResolvedValue('not_enrolled');
        const res = await punch({});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('DEVICE_NOT_ENROLLED');
    });

    it('skips biometrics and the fence when the tenant turned them off', async () => {
        mockTenantStore.getTenant.mockResolvedValue({
            ...SAMPLE_TENANT, attendance_geofence_enabled: false, attendance_require_biometric: false,
        } as any);
        const res = await punch({ device_secret: undefined, latitude: 0, longitude: 0 });
        expect(res.status).toBe(200);
        expect(mockDevices.verify).not.toHaveBeenCalled();
    });

    it('refuses a second check-in while one is open', async () => {
        openAttendance = [{ id: 5, check_in: '2026-11-09 07:00:00' }];
        const res = await punch({});
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ALREADY_CHECKED_IN');
        expect(res.body.check_in).toBe('2026-11-09T07:00:00Z');
    });

    it('checks out the open record', async () => {
        openAttendance = [{ id: 5, check_in: '2026-11-09 07:00:00' }];
        const res = await punch({ action: 'check_out' });
        expect(res.status).toBe(200);
        expect(res.body.attendance_id).toBe(5);
        const [, model, ids, data] = mockClient.writeRecord.mock.calls[0];
        expect(model).toBe('hr.attendance');
        expect(ids).toEqual([5]);
        expect(data).toMatchObject({ out_latitude: HQ.lat, out_longitude: HQ.lon });
        expect(data.check_out).toBeDefined();
    });

    it('refuses a check-out when not checked in', async () => {
        const res = await punch({ action: 'check_out' });
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('NOT_CHECKED_IN');
    });

    it('omits GPS fields on Odoo versions without them', async () => {
        mockClient.getSchema.mockImplementation(async (_uid: number, model: string) =>
            model === 'res.partner' ? PARTNER_SCHEMA : model === 'hr.attendance' ? { check_in: {}, check_out: {} } : {});
        const res = await punch({});
        expect(res.status).toBe(200);
        const data = mockClient.createRecord.mock.calls[0][2];
        expect(data.in_latitude).toBeUndefined();
    });

    it('validates the body', async () => {
        const res = await punch({ latitude: 200 });
        expect(res.status).toBe(400);
    });
});

describe('GET /attendance/status', () => {
    it('returns state, sites and biometric enrolment', async () => {
        openAttendance = [{ id: 5, check_in: '2026-11-09 07:00:00' }];
        const res = await request(app).get('/attendance/status').set('Authorization', authHeader());
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            available: true,
            checked_in: true,
            open_attendance: { id: 5, check_in: '2026-11-09T07:00:00Z' },
            geofence: { enabled: true, geo_supported: true, sites: [{ name: 'HQ', radius_m: 50 }], unconfigured: [] },
            biometric: { required: true, enrolled: true },
        });
    });

    it('includes the Work Location address as a second site', async () => {
        mockSearchReadByModel(mockClient, {
            'hr.employee': () => [{ id: 42, address_id: [7, 'HQ'], work_location_id: [3, 'Factory floor'] }],
            'hr.work.location': () => [{ id: 3, address_id: [8, 'Factory'] }],
            'res.partner': () => [
                partnerRows[0],
                { id: 8, name: 'Factory', partner_latitude: 33.6, partner_longitude: -7.5, x_attendance_radius: false },
            ],
            'hr.attendance': () => [],
        });
        const res = await request(app).get('/attendance/status').set('Authorization', authHeader());
        expect(res.body.geofence.sites.map((s: any) => s.name)).toEqual(['HQ', 'Factory']);
        expect(res.body.geofence.sites[1].radius_m).toBe(100); // tenant default
    });

    it('reports unavailable when hr.attendance is not installed', async () => {
        mockSearchReadByModel(mockClient, {
            'hr.attendance': () => { throw new Error("Object hr.attendance doesn't exist"); },
        });
        const res = await request(app).get('/attendance/status').set('Authorization', authHeader());
        expect(res.status).toBe(200);
        expect(res.body.available).toBe(false);
    });
});

describe('POST /attendance/device/enroll', () => {
    it('binds the first phone', async () => {
        mockDevices.enroll.mockResolvedValue(true);
        const res = await request(app).post('/attendance/device/enroll').set('Authorization', authHeader())
            .send({ device_secret: SECRET, device_name: 'Pixel 8', platform: 'android' });
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('enrolled');
    });

    it('is idempotent for the same phone', async () => {
        mockDevices.enroll.mockResolvedValue(false);
        mockDevices.verify.mockResolvedValue('ok');
        const res = await request(app).post('/attendance/device/enroll').set('Authorization', authHeader()).send({ device_secret: SECRET });
        expect(res.body.status).toBe('already_enrolled');
    });

    it('refuses a second phone', async () => {
        mockDevices.enroll.mockResolvedValue(false);
        mockDevices.verify.mockResolvedValue('mismatch');
        const res = await request(app).post('/attendance/device/enroll').set('Authorization', authHeader()).send({ device_secret: SECRET });
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('DEVICE_MISMATCH');
    });
});
