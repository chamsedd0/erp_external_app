import { getModelSchema } from './schemaCache';
import { clampRadius, hasCoordinates, type WorkSite } from './geofence';
import { relationId } from './odooCompatibility';

/**
 * Where an employee is allowed to check in / out, read live from Odoo.
 *
 * Sites are Odoo contacts (res.partner) with GPS coordinates, set on the
 * contact's "Partner Assignment → Geolocation" tab (module base_geolocalize):
 *   1. the employee's Work Address        (hr.employee.address_id)
 *   2. the address of their Work Location (hr.employee.work_location_id.address_id)
 * so an employee who splits time between, say, the office and the factory can
 * punch at either.
 *
 * The radius comes from a numeric custom field on the contact
 * (x_attendance_radius, which the admin app can create) and falls back to the
 * tenant's default radius.
 */

export const RADIUS_FIELD = 'x_attendance_radius';

export interface WorkSiteResolution {
    sites: WorkSite[];
    /** Linked addresses that have no GPS coordinates yet — shown to the employee so HR knows what to fix. */
    unconfigured: Array<{ partner_id: number; name: string }>;
    /** false when base_geolocalize is not installed (no partner_latitude field). */
    geo_supported: boolean;
    radius_field: string | null;
}

const NUMERIC = new Set(['integer', 'float', 'monetary']);

/** Prefer x_attendance_radius; accept any other numeric x_ field named like "radius" (e.g. a Studio field). */
export function findRadiusField(schema: Record<string, any>): string | null {
    if (schema[RADIUS_FIELD] && NUMERIC.has(schema[RADIUS_FIELD].type)) return RADIUS_FIELD;
    const candidate = Object.keys(schema)
        .filter(name => name.startsWith('x_') && /radius|radios/i.test(name) && NUMERIC.has(schema[name]?.type))
        .sort()[0];
    return candidate ?? null;
}

export async function resolveWorkSites(
    tenantId: string,
    client: any,
    uid: number,
    employeeId: number,
    defaultRadius: number,
): Promise<WorkSiteResolution> {
    const [employeeSchema, partnerSchema] = await Promise.all([
        getModelSchema(tenantId, client, uid, 'hr.employee'),
        getModelSchema(tenantId, client, uid, 'res.partner'),
    ]);

    const geoSupported = 'partner_latitude' in partnerSchema && 'partner_longitude' in partnerSchema;
    const radiusField = findRadiusField(partnerSchema);

    // An empty schema means fields_get failed; ask for the standard fields anyway.
    const employeeFields = ['address_id', 'work_location_id']
        .filter(f => Object.keys(employeeSchema).length === 0 || f in employeeSchema);
    const employees = await client.searchRead(uid, 'hr.employee', [['id', '=', employeeId]], employeeFields) as any[];
    const employee = Array.isArray(employees) ? employees[0] : null;

    const partnerIds: number[] = [];
    const addressId = relationId(employee?.address_id);
    if (addressId) partnerIds.push(addressId);

    const workLocationId = relationId(employee?.work_location_id);
    if (workLocationId) {
        try {
            const locations = await client.searchRead(uid, 'hr.work.location', [['id', '=', workLocationId]], ['address_id'], true) as any[];
            const locationAddress = relationId(locations?.[0]?.address_id);
            if (locationAddress && !partnerIds.includes(locationAddress)) partnerIds.push(locationAddress);
        } catch {
            // hr.work.location missing on old versions or not readable — Work Address alone is enough.
        }
    }

    if (partnerIds.length === 0) {
        return { sites: [], unconfigured: [], geo_supported: geoSupported, radius_field: radiusField };
    }

    const partnerFields = ['name', ...(geoSupported ? ['partner_latitude', 'partner_longitude'] : []), ...(radiusField ? [radiusField] : [])];
    const partners = await client.searchRead(uid, 'res.partner', [['id', 'in', partnerIds]], partnerFields) as any[];

    const sites: WorkSite[] = [];
    const unconfigured: WorkSiteResolution['unconfigured'] = [];
    for (const id of partnerIds) {
        const p = (partners || []).find((row: any) => row.id === id);
        if (!p) continue;
        const name = String(p.name || `Address #${id}`);
        if (!geoSupported || !hasCoordinates(p.partner_latitude, p.partner_longitude)) {
            unconfigured.push({ partner_id: id, name });
            continue;
        }
        const ownRadius = radiusField ? Number(p[radiusField]) : NaN;
        const hasOwn = Number.isFinite(ownRadius) && ownRadius > 0;
        sites.push({
            partner_id: id,
            name,
            latitude: Number(p.partner_latitude),
            longitude: Number(p.partner_longitude),
            radius_m: hasOwn ? clampRadius(ownRadius) : clampRadius(defaultRadius),
            radius_source: hasOwn ? 'odoo' : 'default',
        });
    }

    return { sites, unconfigured, geo_supported: geoSupported, radius_field: radiusField };
}
