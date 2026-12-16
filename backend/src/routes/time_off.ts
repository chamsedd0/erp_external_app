import { Router } from 'express';
import { z } from 'zod';
import { getOdooClient, OdooClientInstance } from '../odoo/client';
import { tenantStore } from '../lib/tenantStore';
import { getCustomFieldReport, getCustomFields, pickCustomValues, validatePayload, validateRequiredCustomFields } from '../lib/schemaCache';
import { sendOdooError } from '../odoo/parseError';
import { buildOdooContext, buildReadContext, getAuthenticatedEmployeeId } from '../lib/authContext';
import { companyDomain } from '../lib/odooCompatibility';
import { attachmentsSchema } from '../lib/attachments';

const router = Router();

// Validation Schema for Time Off Request
// We accept the field as `leave_type_id` from the frontend regardless of what
// Odoo calls it internally — the actual Odoo field name is resolved at runtime below.
const createLeaveSchema = z.object({
    employee_id: z.number(),
    leave_type_id: z.number(), // Leave Type ID — frontend always sends this key
    date_from: z.string(),     // ISO String
    date_to: z.string(),       // ISO String
    name: z.string().optional(),
    custom_values: z.record(z.string(), z.any()).optional(),
    attachments: attachmentsSchema,
});

// ── Leave-type field detection ────────────────────────────────────────────────
// Odoo has renamed the leave type Many2one field across versions:
//   v14–v16  → holiday_status_id
//   v17+     → may be holiday_status_id, leave_type_id, or something else
// We detect the correct name once per tenant and cache it.

export const _leaveTypeField = new Map<string, string>();

function enrichLeaveType(type: any) {
    const requiresAllocation = type.requires_allocation !== undefined && type.requires_allocation !== false && type.requires_allocation !== 'no';
    // The app labels balances in days. Odoo 20 hour-based types report hours, and a
    // type without allocations has no balance at all, so neither gets one.
    const hasDayBalance = type.unit_of_measure !== 'hour' && (type.requires_allocation === undefined || requiresAllocation);
    const remaining = !hasDayBalance
        ? undefined
        : typeof type.virtual_remaining_leaves === 'number'
            ? type.virtual_remaining_leaves
            : typeof type.remaining_leaves === 'number'
                ? type.remaining_leaves
                : undefined;
    const allocated = hasDayBalance && typeof type.max_leaves === 'number' ? type.max_leaves : undefined;
    const allowsNegative = type.allows_negative === true || (typeof type.max_allowed_negative === 'number' && type.max_allowed_negative > 0);
    const requestable = allowsNegative || !(requiresAllocation && remaining !== undefined && remaining <= 0);

    return {
        ...type,
        requestable,
        ...(remaining !== undefined ? { remaining_leaves: remaining } : {}),
        ...(allocated !== undefined ? { allocated_leaves: allocated } : {}),
        ...(requestable ? {} : { unavailable_reason: 'You do not have an allocation for this time off type.' }),
    };
}

export async function getLeaveTypeField(tenantId: string, client: OdooClientInstance, uid: number): Promise<string> {
    const cached = _leaveTypeField.get(tenantId);
    if (cached) return cached;

    const candidates = ['holiday_status_id', 'leave_type_id', 'time_off_type_id', 'work_entry_type_id'];
    for (const fieldName of candidates) {
        try {
            await client.searchRead(
                uid, 'hr.leave', [['state', '=', '__probe__']], [fieldName],
                true  // silent
            );
            _leaveTypeField.set(tenantId, fieldName);
            console.log(`[${tenantId}] [time_off] Detected leave type field: "${fieldName}"`);
            return fieldName;
        } catch (e: any) {
            const msg = String(e?.faultString || e?.message || '');
            if (msg.includes('Invalid field') || msg.includes('KeyError') || msg.includes('ValueError')) {
                continue;
            }
            _leaveTypeField.set(tenantId, fieldName);
            console.log(`[${tenantId}] [time_off] Probe hit non-field error for "${fieldName}", using it: ${msg.substring(0, 80)}`);
            return fieldName;
        }
    }

    console.warn(`[${tenantId}] [time_off] All probes returned "Invalid field". Defaulting to "work_entry_type_id".`);
    _leaveTypeField.set(tenantId, 'work_entry_type_id');
    return 'work_entry_type_id';
}

// ── Leave-type model detection ────────────────────────────────────────────────
// Odoo 20 folded hr.leave.type into hr.work.entry.type. The types employees can
// request are flagged "Selectable in Time Off", and a localisation adds a
// country-specific copy of each generic type under the same name.

export const _leaveTypeModel = new Map<string, string>();

export async function getLeaveTypeModel(tenantId: string, client: OdooClientInstance, uid: number): Promise<string> {
    const cached = _leaveTypeModel.get(tenantId);
    if (cached) return cached;

    try {
        await client.searchRead(uid, 'hr.leave.type', [['id', '=', 0]], ['id'], true);
    } catch (e: any) {
        const msg = String(e?.faultString || e?.message || '');
        // Anything other than a missing model (timeouts, auth) is not cached
        if (!msg.includes("doesn't exist")) return 'hr.leave.type';
        console.log(`[${tenantId}] [time_off] hr.leave.type not found, using hr.work.entry.type (Odoo 20+)`);
        _leaveTypeModel.set(tenantId, 'hr.work.entry.type');
        return 'hr.work.entry.type';
    }
    _leaveTypeModel.set(tenantId, 'hr.leave.type');
    return 'hr.leave.type';
}

export function leaveTypeDomain(model: string, employeeCompanyId: number | null): any[] {
    return model === 'hr.leave.type' ? companyDomain(employeeCompanyId) : [['time_off_selectable', '=', true]];
}

// Odoo 20 approves a request on creation when a Time Off Officer creates it for
// someone else, which the integration user always does. Send such a request back
// to approval so the employee's manager decides, as on Odoo 15–19.
export async function keepLeavePending(
    tenantId: string,
    client: OdooClientInstance,
    uid: number,
    leaveId: number,
    context?: Record<string, any>,
): Promise<void> {
    if (await getLeaveTypeModel(tenantId, client, uid) !== 'hr.work.entry.type') return;
    try {
        const leaves: any = await client.searchRead(
            uid, 'hr.leave', [['id', '=', leaveId]], ['state', 'validation_type'], { silent: true, context }
        );
        const leave = Array.isArray(leaves) ? leaves[0] : undefined;
        if (leave?.state === 'validate' && leave.validation_type !== 'no_validation') {
            await client.callMethod(uid, 'hr.leave', 'action_back_to_approval', [leaveId], {}, context);
        }
    } catch (e: any) {
        // The request exists either way; an approved one is better than a failed submit
        console.warn(`[${tenantId}] [time_off] Could not send leave ${leaveId} back to approval: ${String(e?.faultString || e?.message || '').substring(0, 120)}`);
    }
}

// Keeps one type per name, preferring the country-specific copy
export function dedupeLeaveTypes(types: any[]): any[] {
    const byName = new Map<string, any>();
    for (const type of types) {
        const kept = byName.get(type.name);
        if (!kept || (!kept.country_id && type.country_id)) byName.set(type.name, type);
    }
    return [...byName.values()];
}

// ── Routes ────────────────────────────────────────────────────────────────────

// GET / - Fetch employee's time-off requests
router.get('/', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const parsedEmployeeId = getAuthenticatedEmployeeId(req, req.query.employee_id);

        const uid = await client.authenticate();
        let leaveTypeField = await getLeaveTypeField(tenantId, client, uid);

        const customFields = await getCustomFields(tenantId, client, uid, 'hr.leave');
        const customFieldNames = Object.keys(customFields);

        const safeFields = [
            'id', 'name',
            'date_from', 'date_to',
            'request_date_from', 'request_date_to',
            'number_of_days', 'state', 'create_date', 'employee_id',
        ];
        const domain = [['employee_id', '=', parsedEmployeeId]];

        let leaves: any;
        try {
            leaves = await client.searchRead(
                uid, 'hr.leave', domain, [...safeFields, leaveTypeField, ...customFieldNames]
            );
        } catch (e: any) {
            const msg = String(e?.faultString || e?.message || '');
            if (msg.includes('Invalid field')) {
                console.warn(`[${tenantId}] [time_off] Field "${leaveTypeField}" rejected, resetting cache and retrying without it.`);
                _leaveTypeField.delete(tenantId);
                leaveTypeField = '';
                leaves = await client.searchRead(uid, 'hr.leave', domain, [...safeFields, ...customFieldNames]);
            } else if (msg.includes("doesn't exist") || msg.includes('does not exist') || msg.includes('Object')) {
                return res.json({ leaves: [], available: false, message: 'Time-off module not available on this Odoo instance.' });
            } else {
                throw e;
            }
        }

        const normalised = Array.isArray(leaves)
            ? leaves.map((l: any) => ({
                ...l,
                leave_type_id: leaveTypeField ? (l[leaveTypeField] ?? null) : null,
            }))
            : leaves;

        res.json({ leaves: normalised, custom_fields: customFields });
    } catch (error: any) {
        console.error('Fetch Leaves Error:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /types - Fetch Leave Types
router.get('/types', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const uid = await client.authenticate();
        // Leave types can be company-specific; scope to the employee's company
        // with an explicit domain (context alone does not filter search_read).
        const baseCtx = await buildReadContext(req, client, uid);
        const employeeCompanyId = (baseCtx.company_id as number | undefined) ?? null;
        const model = await getLeaveTypeModel(tenantId, client, uid);
        const domain = leaveTypeDomain(model, employeeCompanyId);
        const workEntryFields = model === 'hr.leave.type' ? [] : ['country_id', 'unit_of_measure'];
        // hr.work.entry.type has no remaining_leaves; asking for it fails the whole read
        const balanceFields = ['requires_allocation', 'virtual_remaining_leaves', 'remaining_leaves', 'max_leaves', 'allows_negative', 'max_allowed_negative']
            .filter((f) => model === 'hr.leave.type' || f !== 'remaining_leaves');
        const shape = (types: any[]) => (model === 'hr.leave.type' ? types : dedupeLeaveTypes(types)).map(enrichLeaveType);
        // virtual_remaining_leaves / remaining_leaves are computed per the employee
        // in the Odoo context; without employee_id they reflect the integration user.
        const employeeId = getAuthenticatedEmployeeId(req, req.query.employee_id);
        const ctx = { ...baseCtx, employee_id: employeeId, default_employee_id: employeeId };

        try {
            const types: any = await client.searchRead(
                uid,
                model,
                domain,
                ['id', 'name', ...balanceFields, ...workEntryFields],
                { silent: true, context: ctx }
            );
            if (Array.isArray(types) && types.length > 0) {
                return res.json({ types: shape(types) });
            }
        } catch {
            try {
                const types: any = await client.searchRead(
                    uid, model, domain, ['id', 'name', ...workEntryFields], { silent: true, context: ctx }
                );
                if (Array.isArray(types) && types.length > 0) {
                    return res.json({ types: shape(types) });
                }
            } catch {
                // Fall through to Odoo 19+ approach
            }
        }

        try {
            const allTypes: any = await client.searchRead(
                uid, 'hr.work.entry.type', [], ['id', 'name', 'code'], { silent: true, context: ctx }
            );
            if (Array.isArray(allTypes)) {
                const seen = new Set<string>();
                const leaveTypes = allTypes
                    .filter((t: any) => typeof t.code === 'string' && t.code.startsWith('LEAVE'))
                    .map((t: any) => ({ id: t.id, name: t.name }))
                    .filter((t: any) => {
                        if (seen.has(t.name)) return false;
                        seen.add(t.name);
                        return true;
                    })
                    .map(enrichLeaveType);
                return res.json({ types: leaveTypes });
            }
        } catch {
            // Fall through
        }

        res.json({ types: [], available: false });
    } catch (error: any) {
        res.json({ types: [], available: false });
    }
});

// GET /pending - Fetch pending time-off requests for the authenticated employee
router.get('/pending', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const parsedEmployeeId = getAuthenticatedEmployeeId(req, req.query.employee_id);

        const uid = await client.authenticate();
        const domain = [
            ['employee_id', '=', parsedEmployeeId],
            ['state', 'in', ['draft', 'confirm', 'validate1']],
        ];

        let leaves: any;
        try {
            leaves = await client.searchRead(
                uid, 'hr.leave', domain,
                ['id', 'name', 'date_from', 'date_to', 'number_of_days', 'state']
            );
        } catch {
            leaves = [];
        }

        res.json({ leaves: Array.isArray(leaves) ? leaves : [] });
    } catch (error: any) {
        console.error('Fetch Pending Leaves Error:', error);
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
        res.json(await getCustomFieldReport(tenantId, client, uid, 'hr.leave'));
    } catch (error: any) {
        console.error('Fetch Time Off Form Schema Error:', error);
        res.json({ custom_fields: {}, schema_available: false, unsupported_fields: {}, unsupported_required_fields: {}, schema_cached_at: null });
    }
});

// POST / - Create Time Off Request
router.post('/', async (req, res) => {
    try {
        const tenantId = (req as any).jwtPayload?.tenantId as string;
        const tenantConfig = await tenantStore.getTenant(tenantId);
        if (!tenantConfig) return res.status(401).json({ error: 'Unknown tenant' });
        const client = getOdooClient(tenantId, tenantConfig);

        const body = { ...createLeaveSchema.parse(req.body), employee_id: getAuthenticatedEmployeeId(req, req.body?.employee_id) };
        const uid = await client.authenticate();
        const ctx = await buildOdooContext(req, client, uid, body.employee_id);
        const leaveTypeField = await getLeaveTypeField(tenantId, client, uid);
        const leaveCustomFields = await getCustomFields(tenantId, client, uid, 'hr.leave');
        // Only real custom fields: core fields such as employee_id or state can
        // never be overridden through custom_values.
        const customValues = pickCustomValues(leaveCustomFields, body.custom_values);
        const missingCustom = validateRequiredCustomFields(leaveCustomFields, customValues);
        if (missingCustom.length > 0) {
            return res.status(400).json({ error: 'Validation failed', missing_required: missingCustom });
        }

        const formatDatetime = (isoString: string) => isoString.replace('T', ' ').substring(0, 19);

        const leavePayload = (fieldName: string) => ({
            employee_id: body.employee_id,
            [fieldName]: body.leave_type_id,
            date_from: formatDatetime(body.date_from),
            date_to: formatDatetime(body.date_to),
            name: body.name || 'Time Off Request from Portal',
            request_date_from: body.date_from.split('T')[0],
            request_date_to: body.date_to.split('T')[0],
            ...customValues,
        });

        // Pre-validate payload against live Odoo schema
        const validation = await validatePayload(tenantId, client, uid, 'hr.leave', leavePayload(leaveTypeField));
        if (!validation.valid) {
            return res.status(400).json({
                error: 'Validation failed',
                missing_required: validation.missing,
                invalid_values: validation.invalid,
            });
        }

        let newLeaveId: any;
        try {
            newLeaveId = await client.createRecord(uid, 'hr.leave', leavePayload(leaveTypeField), ctx);
        } catch (createErr: any) {
            const msg = String(createErr?.faultString || createErr?.message || '');
            // If Odoo says KeyError: None, the leave type field name is wrong — reset cache and retry
            if (msg.includes('KeyError: None') && leaveTypeField !== 'holiday_status_id') {
                console.warn(`[${tenantId}] [time_off] Create failed with KeyError: None, retrying with holiday_status_id`);
                _leaveTypeField.set(tenantId, 'holiday_status_id');
                newLeaveId = await client.createRecord(uid, 'hr.leave', leavePayload('holiday_status_id'), ctx);
            } else {
                throw createErr;
            }
        }
        await keepLeavePending(tenantId, client, uid, newLeaveId as number, ctx);

        let failedAttachments: string[] = [];
        if (body.attachments && body.attachments.length > 0) {
            try {
                const result = await client.uploadAttachments(uid, body.attachments, 'hr.leave', newLeaveId as number, ctx);
                failedAttachments = result?.failed ?? [];
            } catch (attachError: any) {
                console.error('Leave attachment upload error:', attachError);
                failedAttachments = body.attachments.map(a => a.name);
            }
        }

        res.json({
            status: 'success',
            id: newLeaveId,
            ...(failedAttachments.length > 0 ? { partial_success: true, failed_attachments: failedAttachments } : {}),
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: 'Invalid input', details: (error as any).errors });
        }
        return sendOdooError(res, error, 'Create Leave');
    }
});

export const timeOffRouter = router;
