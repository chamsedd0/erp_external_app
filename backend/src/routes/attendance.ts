import { Router } from 'express';
import { z } from 'zod';
import { getOdooClient } from '../odoo/client';
import { tenantStore } from '../lib/tenantStore';
import { attachmentsSchema } from '../lib/attachments';
import { getLeaveTypeField, keepLeavePending } from './time_off';
import { getCustomFieldReport, getCustomFields, pickCustomValues, validatePayload, validateRequiredCustomFields } from '../lib/schemaCache';
import { sendOdooError } from '../odoo/parseError';
import { buildOdooContext, getAuthenticatedEmployee, getAuthenticatedEmployeeId } from '../lib/authContext';
import { getModelSchema } from '../lib/schemaCache';
import { evaluateGeofence, MAX_ACCEPTED_ACCURACY_M, DEFAULT_RADIUS_M } from '../lib/geofence';
import { resolveWorkSites } from '../lib/workSites';
import { attendanceDeviceStore } from '../lib/attendanceDeviceStore';
import { attendanceRulesEnforced, sendCorrectionForReview } from '../lib/correctionReview';

// NOTE: The mobile app uses live check-in/out (/attendance/status and
// /attendance/punch, geofenced + biometric, at the bottom of this file) and the
// check-in/out CORRECTION flow. The overtime (/attendance/overtime) and absence-justification
// (/attendance/justification) routes below are retained for API compatibility
// and other clients; the current mobile UI does not call them.
const router = Router();

// ── Helpers ───────────────────────────────────────────────────────────────────

function toOdooDatetime(iso: string): string {
    return new Date(iso).toISOString().replace('T', ' ').substring(0, 19);
}

async function isOvertimeAvailable(client: any, uid: number): Promise<boolean> {
    try {
        await client.searchRead(uid, 'hr.attendance.overtime', [['id', '=', 0]], ['id'], true);
        return true;
    } catch {
        return false;
    }
}

// ── Schemas ───────────────────────────────────────────────────────────────────

const correctionSchema = z.object({
    employee_id: z.number(),
    check_in: z.string(),          // ISO datetime
    check_out: z.string().optional(),
    reason: z.string().optional(),
    timezone: z.string().max(64).optional(),   // IANA zone of the phone, for the HR request text
    custom_values: z.record(z.string(), z.any()).optional(),
    attachments: attachmentsSchema,
});

const overtimeSchema = z.object({
    employee_id: z.number(),
    date: z.string(),              // YYYY-MM-DD
    duration: z.number().positive(),
    reason: z.string().optional(),
    custom_values: z.record(z.string(), z.any()).optional(),
});

const justificationSchema = z.object({
    employee_id: z.number(),
    leave_type_id: z.number(),
    date_from: z.string(),         // ISO date or datetime
    date_to: z.string(),
    justification: z.string().min(1, 'Justification text is required'),
    custom_values: z.record(z.string(), z.any()).optional(),
    attachments: attachmentsSchema,
});

// ── Routes ────────────────────────────────────────────────────────────────────

// GET /attendance — fetch recent attendance records for an employee
router.get('/', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const parsedId = getAuthenticatedEmployeeId(req, req.query.employee_id);

        const uid = await client.authenticate();
        const customFields = await getCustomFields(tenantId, client, uid, 'hr.attendance');
        const customFieldNames = Object.keys(customFields);

        let records: any[] = [];
        try {
            const raw = await client.searchRead(
                uid, 'hr.attendance',
                [['employee_id', '=', parsedId]],
                ['id', 'employee_id', 'check_in', 'check_out', 'worked_hours', ...customFieldNames]
            );
            records = Array.isArray(raw) ? raw : [];
        } catch (e: any) {
            const msg = String(e?.faultString || e?.message || '').toLowerCase();
            if (msg.includes('access denied') || msg.includes('no access')) {
                return res.json({ records: [], message: 'Attendance records not accessible — check Odoo access rights.' });
            }
            if (msg.includes("doesn't exist") || msg.includes('does not exist') || msg.includes('object')) {
                return res.json({ records: [], available: false, message: 'Attendance module not available on this Odoo instance.' });
            }
            throw e;
        }

        const sorted = Array.isArray(records)
            ? records
                .sort((a: any, b: any) => new Date(b.check_in).getTime() - new Date(a.check_in).getTime())
                .slice(0, 30)
            : [];

        res.json({ records: sorted, custom_fields: customFields });
    } catch (error: any) {
        console.error('Fetch Attendance Records Error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /attendance/overtime — fetch overtime records (Odoo 16+)
router.get('/overtime', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const parsedId = getAuthenticatedEmployeeId(req, req.query.employee_id);

        const uid = await client.authenticate();

        if (!(await isOvertimeAvailable(client, uid))) {
            return res.json({ available: false, records: [], message: 'Overtime module requires Odoo 16+' });
        }

        let records: any;
        try {
            records = await client.searchRead(
                uid, 'hr.attendance.overtime',
                [['employee_id', '=', parsedId]],
                ['id', 'date', 'duration', 'state', 'create_date'],
                true
            );
        } catch {
            // 'state' doesn't exist on all Odoo versions — retry without it
            records = await client.searchRead(
                uid, 'hr.attendance.overtime',
                [['employee_id', '=', parsedId]],
                ['id', 'date', 'duration', 'create_date'],
                true
            );
        }

        const sorted = Array.isArray(records)
            ? records
                .sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime())
                .slice(0, 30)
            : [];

        res.json({ available: true, records: sorted });
    } catch (error: any) {
        console.error('Fetch Overtime Records Error:', error);
        res.status(500).json({ error: error.message });
    }
});

router.get('/form-schema', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);
        const uid = await client.authenticate();
        const empty = { custom_fields: {}, schema_available: false, unsupported_fields: {}, unsupported_required_fields: {}, schema_cached_at: null };
        const [correction, overtime, justification] = await Promise.all([
            getCustomFieldReport(tenantId, client, uid, 'hr.attendance').catch(() => empty),
            getCustomFieldReport(tenantId, client, uid, 'hr.attendance.overtime').catch(() => empty),
            getCustomFieldReport(tenantId, client, uid, 'hr.leave').catch(() => empty),
        ]);
        res.json({ correction, overtime, justification });
    } catch (error: any) {
        console.error('Fetch Attendance Form Schema Error:', error);
        const empty = { custom_fields: {}, schema_available: false, unsupported_fields: {}, unsupported_required_fields: {}, schema_cached_at: null };
        res.json({ correction: empty, overtime: empty, justification: empty });
    }
});

// POST /attendance/correction — fix a missed / wrong check-in or check-out.
// When the tenant enforces location or Face ID check-in, the correction is sent
// to HR for approval (lib/correctionReview.ts) instead of being written, so it
// cannot be used to get around those rules.
router.post('/correction', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const body = { ...correctionSchema.parse(req.body), employee_id: getAuthenticatedEmployeeId(req, req.body?.employee_id) };
        const uid = await client.authenticate();
        const ctx = await buildOdooContext(req, client, uid, body.employee_id);

        const recordData: Record<string, any> = {
            employee_id: body.employee_id,
            check_in: toOdooDatetime(body.check_in),
        };

        if (body.check_out) {
            recordData.check_out = toOdooDatetime(body.check_out);
        }
        // Only real custom fields on this instance: core fields set above can
        // never be overridden through custom_values.
        const customFields = await getCustomFields(tenantId, client, uid, 'hr.attendance');
        const customValues = pickCustomValues(customFields, body.custom_values);
        Object.assign(recordData, customValues);
        const missingCustom = validateRequiredCustomFields(customFields, customValues);
        if (missingCustom.length > 0) {
            return res.status(400).json({ error: 'Validation failed', missing_required: missingCustom });
        }

        if (attendanceRulesEnforced(tenantConfig)) {
            const review = await sendCorrectionForReview(tenantId, tenantConfig, client, uid, ctx, { ...body, custom_values: customValues }, customFields);
            if (review.delivered.length === 0) {
                return res.status(502).json({ error: 'Could not send your correction to HR. Please try again or contact HR directly.' });
            }
            return res.json({
                status: 'submitted_for_review',
                delivered: review.delivered,
                ...(review.failed_attachments.length > 0 ? { partial_success: true, failed_attachments: review.failed_attachments } : {}),
            });
        }

        // Pre-validate payload against live Odoo schema
        const correctionValidation = await validatePayload(tenantId, client, uid, 'hr.attendance', recordData);
        if (!correctionValidation.valid) {
            return res.status(400).json({
                error: 'Validation failed',
                missing_required: correctionValidation.missing,
                invalid_values: correctionValidation.invalid,
            });
        }

        let newId: number;
        try {
            newId = await client.createRecord(uid, 'hr.attendance', recordData, ctx) as number;
        } catch (createErr: any) {
            const msg = String(createErr?.faultString || createErr?.message || '').toLowerCase();
            if (msg.includes("doesn't exist") || msg.includes('does not exist') || msg.includes('object')) {
                return res.json({ available: false, message: 'Attendance module not available on this Odoo instance.' });
            }
            throw createErr;
        }

        // Attach reason as a message on the record chatter (best-effort, not all configs support it)
        if (body.reason) {
            try {
                await client.callMethod(uid, 'hr.attendance', 'message_post', [newId], {
                    body: `Correction reason: ${body.reason}`,
                    message_type: 'comment',
                }, ctx);
            } catch {
                // Chatter may not be accessible via XML-RPC — skip silently
            }
        }

        let failedAttachments: string[] = [];
        if (body.attachments && body.attachments.length > 0) {
            try {
                const result = await client.uploadAttachments(uid, body.attachments, 'hr.attendance', newId, ctx);
                failedAttachments = result?.failed ?? [];
            } catch (e: any) {
                console.error('Attendance attachment upload error:', e);
                failedAttachments = body.attachments.map(a => a.name);
            }
        }

        res.json({
            status: 'success',
            id: newId,
            ...(failedAttachments.length > 0 ? { partial_success: true, failed_attachments: failedAttachments } : {}),
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        return sendOdooError(res, error, 'Create Attendance Correction');
    }
});

// POST /attendance/overtime — request overtime (Odoo 16+)
router.post('/overtime', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const body = { ...overtimeSchema.parse(req.body), employee_id: getAuthenticatedEmployeeId(req, req.body?.employee_id) };
        const uid = await client.authenticate();

        if (!(await isOvertimeAvailable(client, uid))) {
            return res.status(422).json({
                available: false,
                message: 'Overtime requests require Odoo 16+. This feature is not available on your Odoo instance.',
            });
        }
        const ctx = await buildOdooContext(req, client, uid, body.employee_id);

        // Probe which duration field name is used on this instance
        const recordData: Record<string, any> = {
            employee_id: body.employee_id,
            date: body.date,
        };
        // Only real custom fields on this instance: core fields set above can
        // never be overridden through custom_values.
        const customFields = await getCustomFields(tenantId, client, uid, 'hr.attendance.overtime');
        const customValues = pickCustomValues(customFields, body.custom_values);
        Object.assign(recordData, customValues);
        const missingCustom = validateRequiredCustomFields(customFields, customValues);
        if (missingCustom.length > 0) {
            return res.status(400).json({ error: 'Validation failed', missing_required: missingCustom });
        }

        // Pre-validate base payload against live Odoo schema
        const overtimeValidation = await validatePayload(tenantId, client, uid, 'hr.attendance.overtime', recordData);
        if (!overtimeValidation.valid) {
            return res.status(400).json({
                error: 'Validation failed',
                missing_required: overtimeValidation.missing,
                invalid_values: overtimeValidation.invalid,
            });
        }

        // Try 'duration' first; some versions use 'adjusted_cost' or similar
        let newId: number;
        try {
            newId = await client.createRecord(uid, 'hr.attendance.overtime', {
                ...recordData,
                duration: body.duration,
            }, ctx) as number;
        } catch (err: any) {
            const msg = String(err?.faultString || err?.message || '').toLowerCase();
            if (msg.includes('duration') || msg.includes('invalid field')) {
                // Retry without duration — at minimum log the request
                console.warn('[attendance] overtime duration field rejected:', msg);
                newId = await client.createRecord(uid, 'hr.attendance.overtime', recordData, ctx) as number;
            } else {
                throw err;
            }
        }

        // Post reason as a chatter message (best-effort)
        if (body.reason) {
            try {
                await client.callMethod(uid, 'hr.attendance.overtime', 'message_post', [newId], {
                    body: `Overtime reason: ${body.reason}`,
                    message_type: 'comment',
                }, ctx);
            } catch {
                // Skip silently
            }
        }

        res.json({ status: 'success', id: newId });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        return sendOdooError(res, error, 'Create Overtime Request');
    }
});

// POST /attendance/justification — absence justification (creates hr.leave)
router.post('/justification', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const body = { ...justificationSchema.parse(req.body), employee_id: getAuthenticatedEmployeeId(req, req.body?.employee_id) };
        const uid = await client.authenticate();
        const ctx = await buildOdooContext(req, client, uid, body.employee_id);

        // Detect the correct leave type field name for this Odoo version
        const leaveTypeField = await getLeaveTypeField(tenantId, client, uid);

        const formatDate = (iso: string): string => iso.split('T')[0];
        const formatDatetime = (iso: string): string => {
            const d = new Date(iso);
            return d.toISOString().replace('T', ' ').substring(0, 19);
        };

        const payload: Record<string, any> = {
            employee_id: body.employee_id,
            [leaveTypeField]: body.leave_type_id,
            name: body.justification,
            date_from: formatDatetime(body.date_from),
            date_to: formatDatetime(body.date_to),
            request_date_from: formatDate(body.date_from),
            request_date_to: formatDate(body.date_to),
        };
        // Only real custom fields on this instance: core fields set above can
        // never be overridden through custom_values.
        const customFields = await getCustomFields(tenantId, client, uid, 'hr.leave');
        const customValues = pickCustomValues(customFields, body.custom_values);
        Object.assign(payload, customValues);
        const missingCustom = validateRequiredCustomFields(customFields, customValues);
        if (missingCustom.length > 0) {
            return res.status(400).json({ error: 'Validation failed', missing_required: missingCustom });
        }

        // Pre-validate payload against live Odoo schema
        const justificationValidation = await validatePayload(tenantId, client, uid, 'hr.leave', payload);
        if (!justificationValidation.valid) {
            return res.status(400).json({
                error: 'Validation failed',
                missing_required: justificationValidation.missing,
                invalid_values: justificationValidation.invalid,
            });
        }

        let newId: number;
        try {
            newId = await client.createRecord(uid, 'hr.leave', payload, ctx) as number;
        } catch (err: any) {
            const msg = String(err?.faultString || err?.message || '').toLowerCase();
            if (msg.includes('keyerror') || msg.includes('invalid field')) {
                console.warn(`[attendance] justification: retrying with holiday_status_id after: ${msg}`);
                // Remove the version-detected field first, then set the legacy field
                // (guard handles the case where leaveTypeField is already holiday_status_id)
                delete payload[leaveTypeField];
                payload['holiday_status_id'] = body.leave_type_id;
                newId = await client.createRecord(uid, 'hr.leave', payload, ctx) as number;
            } else {
                throw err;
            }
        }
        await keepLeavePending(tenantId, client, uid, newId, ctx);

        let failedAttachments: string[] = [];
        if (body.attachments && body.attachments.length > 0) {
            try {
                const result = await client.uploadAttachments(uid, body.attachments, 'hr.leave', newId, ctx);
                failedAttachments = result?.failed ?? [];
            } catch (e: any) {
                console.error('Justification attachment upload error:', e);
                failedAttachments = body.attachments.map(a => a.name);
            }
        }

        res.json({
            status: 'success',
            id: newId,
            ...(failedAttachments.length > 0 ? { partial_success: true, failed_attachments: failedAttachments } : {}),
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        return sendOdooError(res, error, 'Create Absence Justification');
    }
});

// ── Live check-in / check-out ─────────────────────────────────────────────────
//
// The employee may punch only (a) inside the radius of one of their work sites
// in Odoo (see lib/workSites.ts) and (b) from the phone they are bound to, after
// Face ID / fingerprint (see lib/attendanceDeviceStore.ts). Both are tenant
// settings and both are enforced HERE — the app's own checks are only for UX.
// The punch time is always the server's clock, never the phone's.
//
// Error responses carry a machine-readable `code` the app maps to translated
// copy. They never use 401, which would sign the employee out.

const punchSchema = z.object({
    action: z.enum(['check_in', 'check_out']),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().nonnegative().nullable().optional(),
    mocked: z.boolean().optional(),
    device_secret: z.string().min(32).max(256).optional(),
});

const enrollSchema = z.object({
    device_secret: z.string().min(32).max(256),
    device_name: z.string().max(120).optional(),
    platform: z.string().max(20).optional(),
});

/** Odoo 'YYYY-MM-DD HH:MM:SS' (UTC) → ISO-8601 with Z. */
function odooUtcToIso(value: unknown): string | null {
    if (typeof value !== 'string' || !value) return null;
    return `${value.replace(' ', 'T')}Z`;
}

function moduleMissing(e: any): boolean {
    const msg = String(e?.faultString || e?.message || '').toLowerCase();
    return msg.includes("doesn't exist") || msg.includes('does not exist') || msg.includes('object hr.attendance');
}

async function findOpenAttendance(client: any, uid: number, employeeId: number): Promise<{ id: number; check_in: string } | null> {
    const rows = await client.searchRead(
        uid, 'hr.attendance',
        [['employee_id', '=', employeeId], ['check_out', '=', false]],
        ['id', 'check_in'],
        { limit: 1 },
    ) as any[];
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

// GET /attendance/status — is the employee checked in, and where may they punch?
router.get('/status', async (req, res) => {
    try {
        const { tenantId, employeeId } = getAuthenticatedEmployee(req);
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);
        const uid = await client.authenticate();

        let open: Awaited<ReturnType<typeof findOpenAttendance>>;
        try {
            open = await findOpenAttendance(client, uid, employeeId);
        } catch (e: any) {
            if (moduleMissing(e)) return res.json({ available: false });
            throw e;
        }

        const geofenceEnabled = tenantConfig.attendance_geofence_enabled !== false;
        const biometricRequired = tenantConfig.attendance_require_biometric !== false;
        const [resolution, binding] = await Promise.all([
            geofenceEnabled
                ? resolveWorkSites(tenantId, client, uid, employeeId, tenantConfig.attendance_default_radius_m ?? DEFAULT_RADIUS_M)
                : Promise.resolve(null),
            biometricRequired ? attendanceDeviceStore.get(tenantId, employeeId) : Promise.resolve(null),
        ]);

        res.json({
            available: true,
            checked_in: !!open,
            open_attendance: open ? { id: open.id, check_in: odooUtcToIso(open.check_in) } : null,
            server_time: new Date().toISOString(),
            geofence: {
                enabled: geofenceEnabled,
                geo_supported: resolution?.geo_supported ?? true,
                sites: (resolution?.sites ?? []).map(s => ({
                    name: s.name, latitude: s.latitude, longitude: s.longitude, radius_m: s.radius_m,
                })),
                unconfigured: (resolution?.unconfigured ?? []).map(u => u.name),
            },
            biometric: {
                required: biometricRequired,
                enrolled: !!binding,
            },
        });
    } catch (error: any) {
        return sendOdooError(res, error, 'Attendance Status');
    }
});

// POST /attendance/device/enroll — bind this phone (biometric-protected secret) to the employee
router.post('/device/enroll', async (req, res) => {
    try {
        const { tenantId, employeeId } = getAuthenticatedEmployee(req);
        const body = enrollSchema.parse(req.body);

        const created = await attendanceDeviceStore.enroll(tenantId, employeeId, body.device_secret, {
            device_name: body.device_name,
            platform: body.platform,
        });
        if (created) return res.json({ status: 'enrolled' });

        // Already bound: fine if it is this very phone (e.g. a retried request).
        const check = await attendanceDeviceStore.verify(tenantId, employeeId, body.device_secret);
        if (check === 'ok') return res.json({ status: 'already_enrolled' });
        return res.status(409).json({
            code: 'DEVICE_MISMATCH',
            error: 'Your account is linked to another phone. Ask your administrator to reset it.',
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).issues });
        }
        const status = error?.statusCode ?? 500;
        return res.status(status).json({ error: status === 500 ? 'Could not link this phone. Please try again.' : error.message });
    }
});

// POST /attendance/punch — geofenced, biometric check-in or check-out at server time
router.post('/punch', async (req, res) => {
    try {
        const { tenantId, employeeId } = getAuthenticatedEmployee(req);
        const body = punchSchema.parse(req.body);
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });

        // 1. Identity: the biometric-unlocked secret of the bound phone.
        if (tenantConfig.attendance_require_biometric !== false) {
            if (!body.device_secret) {
                return res.status(403).json({ code: 'BIOMETRIC_REQUIRED', error: 'Confirm with Face ID or fingerprint to continue.' });
            }
            const check = await attendanceDeviceStore.verify(tenantId, employeeId, body.device_secret);
            if (check === 'not_enrolled') {
                return res.status(403).json({ code: 'DEVICE_NOT_ENROLLED', error: 'Link this phone before you check in.' });
            }
            if (check === 'mismatch') {
                return res.status(403).json({
                    code: 'DEVICE_MISMATCH',
                    error: 'Your account is linked to another phone. Ask your administrator to reset it.',
                });
            }
        }

        const client = getOdooClient(tenantId, tenantConfig);
        const uid = await client.authenticate();

        // 2. Location.
        let site: { name: string; distance_m: number | null } | null = null;
        if (tenantConfig.attendance_geofence_enabled !== false) {
            if (body.mocked) {
                return res.status(403).json({ code: 'LOCATION_MOCKED', error: 'Turn off fake GPS / mock location apps and try again.' });
            }
            if (body.accuracy != null && body.accuracy > MAX_ACCEPTED_ACCURACY_M) {
                return res.status(422).json({
                    code: 'LOW_ACCURACY',
                    error: 'Your GPS signal is too weak. Move near a window or outside and try again.',
                    accuracy_m: Math.round(body.accuracy),
                });
            }

            const resolution = await resolveWorkSites(
                tenantId, client, uid, employeeId, tenantConfig.attendance_default_radius_m ?? DEFAULT_RADIUS_M,
            );
            if (!resolution.geo_supported) {
                return res.status(422).json({
                    code: 'GEOFENCE_NOT_CONFIGURED',
                    error: 'Location check-in is not set up for your company yet. Contact HR.',
                });
            }
            if (resolution.sites.length === 0) {
                return res.status(422).json({
                    code: 'NO_WORK_LOCATION',
                    error: 'Your work location has no GPS coordinates yet. Ask HR to set them.',
                    unconfigured: resolution.unconfigured.map(u => u.name),
                });
            }

            const fence = evaluateGeofence(resolution.sites, body);
            if (!fence.inside) {
                return res.status(403).json({
                    code: 'OUTSIDE_GEOFENCE',
                    error: `You are ${fence.distance_m} m from ${fence.site?.name}. You must be within ${fence.site?.radius_m} m to continue.`,
                    distance_m: fence.distance_m,
                    radius_m: fence.site?.radius_m,
                    site_name: fence.site?.name,
                });
            }
            site = { name: fence.site!.name, distance_m: fence.distance_m };
        }

        // 3. State: refuse a double tap instead of letting Odoo raise.
        let open: Awaited<ReturnType<typeof findOpenAttendance>>;
        try {
            open = await findOpenAttendance(client, uid, employeeId);
        } catch (e: any) {
            if (moduleMissing(e)) {
                return res.status(422).json({ code: 'ATTENDANCE_UNAVAILABLE', error: 'Check-in is not available for your company.' });
            }
            throw e;
        }
        if (body.action === 'check_in' && open) {
            return res.status(409).json({ code: 'ALREADY_CHECKED_IN', error: 'You are already checked in.', check_in: odooUtcToIso(open.check_in) });
        }
        if (body.action === 'check_out' && !open) {
            return res.status(409).json({ code: 'NOT_CHECKED_IN', error: 'You are not checked in.' });
        }

        // 4. Write at server time, with the GPS position where Odoo has fields for it (v17+).
        const now = new Date();
        const nowOdoo = toOdooDatetime(now.toISOString());
        const attendanceSchema = await getModelSchema(tenantId, client, uid, 'hr.attendance');
        const prefix = body.action === 'check_in' ? 'in' : 'out';
        const geo: Record<string, any> = {};
        if (`${prefix}_latitude` in attendanceSchema) geo[`${prefix}_latitude`] = body.latitude;
        if (`${prefix}_longitude` in attendanceSchema) geo[`${prefix}_longitude`] = body.longitude;

        const ctx = await buildOdooContext(req, client, uid, employeeId);
        let attendanceId: number;
        if (body.action === 'check_in') {
            attendanceId = await client.createRecord(uid, 'hr.attendance', { employee_id: employeeId, check_in: nowOdoo, ...geo }, ctx) as number;
        } else {
            attendanceId = open!.id;
            await client.writeRecord(uid, 'hr.attendance', [attendanceId], { check_out: nowOdoo, ...geo }, ctx);
        }

        res.json({
            status: 'success',
            action: body.action,
            attendance_id: attendanceId,
            time: now.toISOString(),
            site,
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).issues });
        }
        return sendOdooError(res, error, 'Attendance Punch');
    }
});

export const attendanceRouter = router;
