import { Router } from 'express';
import { getOdooClient } from '../odoo/client';
import { tenantStore } from '../lib/tenantStore';
import { attendanceDeviceStore } from '../lib/attendanceDeviceStore';
import { clearModelSchemaCache, getModelSchema } from '../lib/schemaCache';
import { findRadiusField, RADIUS_FIELD } from '../lib/workSites';
import { logAdminEvent } from '../lib/adminAuditStore';

/**
 * Admin endpoints for mobile check-in / check-out (mounted under /admin, which
 * is protected by x-admin-secret in index.ts).
 */
const router = Router();

const VIEW_NAME = 'shadow.partner.attendance.radius';

function odooMessage(e: any): string {
    const raw = String(e?.faultString || e?.message || e || '');
    const line = raw.split('\n').map(l => l.trim()).filter(Boolean).pop() || raw;
    return line.slice(0, 300);
}

// GET /admin/tenants/:slug/attendance — Odoo readiness + phones bound for check-in
router.get('/tenants/:slug/attendance', async (req, res) => {
    try {
        const slug = req.params.slug;
        const cfg = await tenantStore.getTenant(slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });

        const devices = await attendanceDeviceStore.list(slug).catch(() => []);

        let odoo: { ok: boolean; geo_supported?: boolean; radius_field?: string | null; error?: string } = { ok: false };
        try {
            const client = getOdooClient(slug, cfg);
            const uid = await client.authenticate();
            await clearModelSchemaCache(slug, 'res.partner');
            const schema = await getModelSchema(slug, client, uid, 'res.partner');
            odoo = {
                ok: true,
                geo_supported: 'partner_latitude' in schema && 'partner_longitude' in schema,
                radius_field: findRadiusField(schema),
            };
        } catch (e: any) {
            odoo = { ok: false, error: odooMessage(e) };
        }

        res.json({
            settings: {
                geofence_enabled: cfg.attendance_geofence_enabled !== false,
                default_radius_m: cfg.attendance_default_radius_m ?? 100,
                require_biometric: cfg.attendance_require_biometric !== false,
            },
            odoo,
            devices,
        });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /admin/tenants/:slug/attendance/devices/:employeeId — unlink an employee's phone
router.delete('/tenants/:slug/attendance/devices/:employeeId', async (req, res) => {
    try {
        const slug = req.params.slug;
        const employeeId = Number.parseInt(req.params.employeeId, 10);
        if (!Number.isInteger(employeeId) || employeeId <= 0) return res.status(400).json({ error: 'Invalid employee id' });
        if (!(await tenantStore.getTenant(slug))) return res.status(404).json({ error: 'Tenant not found' });

        await attendanceDeviceStore.reset(slug, employeeId);
        await logAdminEvent({ action: 'attendance.device_reset', tenantId: slug, details: { employee_id: employeeId } });
        res.json({ success: true });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * POST /admin/tenants/:slug/attendance/radius-field
 *
 * Adds an "Attendance radius (m)" field to Odoo contacts and shows it under
 * Partner Assignment → Geolocation, next to Lat / Long. Idempotent. Needs the
 * tenant's integration user to be an Odoo administrator, and the Partners
 * Geolocation module (base_geolocalize) for the Lat / Long fields themselves.
 */
router.post('/tenants/:slug/attendance/radius-field', async (req, res) => {
    const slug = req.params.slug;
    try {
        const cfg = await tenantStore.getTenant(slug);
        if (!cfg) return res.status(404).json({ error: 'Tenant not found' });
        const client = getOdooClient(slug, cfg);
        const uid = await client.authenticate();

        const schema = await getModelSchema(slug, client, uid, 'res.partner');
        if (!('partner_latitude' in schema)) {
            await clearModelSchemaCache(slug, 'res.partner');
            const fresh = await getModelSchema(slug, client, uid, 'res.partner');
            if (!('partner_latitude' in fresh)) {
                return res.status(422).json({
                    error: 'Install the "Partners Geolocation" module (base_geolocalize) in Odoo first — it provides the Lat / Long fields.',
                });
            }
        }

        // 1. The field.
        let fieldCreated = false;
        const existingField = await client.searchRead(uid, 'ir.model.fields',
            [['model', '=', 'res.partner'], ['name', '=', RADIUS_FIELD]], ['id']) as any[];
        if (!existingField?.length) {
            const models = await client.searchRead(uid, 'ir.model', [['model', '=', 'res.partner']], ['id']) as any[];
            if (!models?.length) return res.status(500).json({ error: 'res.partner model not found in Odoo' });
            await client.createRecord(uid, 'ir.model.fields', {
                name: RADIUS_FIELD,
                model_id: models[0].id,
                ttype: 'integer',
                state: 'manual',
                field_description: 'Attendance radius (m)',
                help: 'Employees whose work address is this contact can check in / out from the Shadow app only within this many metres of the Lat / Long above. Leave empty to use the company default.',
            });
            fieldCreated = true;
        }

        // 2. Show it on the Geolocation tab (best-effort: the field works without it).
        let view: 'created' | 'exists' | 'failed' = 'exists';
        let viewError: string | undefined;
        const existingView = await client.searchRead(uid, 'ir.ui.view', [['name', '=', VIEW_NAME]], ['id']) as any[];
        if (!existingView?.length) {
            const parent = await client.searchRead(uid, 'ir.model.data',
                [['module', '=', 'base_geolocalize'], ['name', '=', 'view_crm_partner_geo_form']], ['res_id']) as any[];
            const parentId = parent?.[0]?.res_id;
            // Inside the "Geolocation" group if it is there, otherwise at the bottom of the tab.
            const targets = ["//group[@name='geo_location']", "//page[@name='geo_location']"];
            view = 'failed';
            for (const target of parentId ? targets : []) {
                const inner = target.includes('group')
                    ? `<field name="${RADIUS_FIELD}" placeholder="Company default"/>`
                    : `<group name="shadow_attendance"><field name="${RADIUS_FIELD}" placeholder="Company default"/></group>`;
                try {
                    await client.createRecord(uid, 'ir.ui.view', {
                        name: VIEW_NAME,
                        type: 'form',
                        model: 'res.partner',
                        inherit_id: parentId,
                        mode: 'extension',
                        priority: 99,
                        arch: `<data><xpath expr="${target}" position="inside">${inner}</xpath></data>`,
                    });
                    view = 'created';
                    break;
                } catch (e: any) {
                    viewError = odooMessage(e);
                }
            }
            if (!parentId) viewError = 'Geolocation form view not found';
        }

        await clearModelSchemaCache(slug, 'res.partner');
        await logAdminEvent({ action: 'attendance.radius_field_setup', tenantId: slug, details: { field_created: fieldCreated, view } });

        res.json({
            success: true,
            field: RADIUS_FIELD,
            field_created: fieldCreated,
            view,
            ...(view === 'failed' ? { warning: `Field created, but it could not be added to the contact form automatically (${viewError}). Add it with Odoo Studio if needed.` } : {}),
        });
    } catch (error: any) {
        const msg = odooMessage(error);
        const denied = /access|not allowed|permission/i.test(msg);
        res.status(denied ? 403 : 500).json({
            error: denied
                ? 'The Odoo user configured for this client is not an administrator, so it cannot add fields. Add "x_attendance_radius" (integer) on Contacts with Odoo Studio, or use an admin user.'
                : msg,
        });
    }
});

export const adminAttendanceRouter = router;
