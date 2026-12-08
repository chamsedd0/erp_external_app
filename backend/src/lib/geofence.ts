/**
 * Geofence maths for mobile check-in / check-out.
 *
 * A "work site" is an Odoo contact (res.partner) with GPS coordinates — the
 * employee's Work Address and/or the address of their Work Location. The
 * employee may punch only while inside the radius of at least one site.
 */

export interface WorkSite {
    partner_id: number;
    name: string;
    latitude: number;
    longitude: number;
    radius_m: number;
    /** Where the radius came from: the Odoo contact field, or the tenant default. */
    radius_source: 'odoo' | 'default';
}

export interface DevicePosition {
    latitude: number;
    longitude: number;
    /** Horizontal accuracy reported by the phone, in metres (68% confidence). */
    accuracy?: number | null;
}

/**
 * GPS readings indoors commonly drift 10–30 m. We give the employee the benefit
 * of the reported accuracy, capped so a very vague fix can never stretch the
 * fence by more than this.
 */
export const GPS_TOLERANCE_CAP_M = 30;
/** Fixes vaguer than this are rejected outright: ask the employee to retry. */
export const MAX_ACCEPTED_ACCURACY_M = 150;
export const DEFAULT_RADIUS_M = 100;
export const MIN_RADIUS_M = 10;
export const MAX_RADIUS_M = 5000;

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance between two points, in metres (haversine). */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Odoo stores "no coordinates" as 0.0 / 0.0. */
export function hasCoordinates(lat: unknown, lon: unknown): boolean {
    const la = Number(lat);
    const lo = Number(lon);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
    if (la === 0 && lo === 0) return false;
    return Math.abs(la) <= 90 && Math.abs(lo) <= 180;
}

export function clampRadius(value: unknown, fallback: number = DEFAULT_RADIUS_M): number {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, Math.round(n)));
}

export interface GeofenceResult {
    inside: boolean;
    /** The site the employee is inside, or the closest one when outside. */
    site: WorkSite | null;
    distance_m: number | null;
    tolerance_m: number;
}

export function evaluateGeofence(sites: WorkSite[], position: DevicePosition): GeofenceResult {
    const accuracy = Number(position.accuracy);
    const tolerance = Number.isFinite(accuracy) && accuracy > 0 ? Math.min(accuracy, GPS_TOLERANCE_CAP_M) : 0;

    let best: { site: WorkSite; distance: number; slack: number } | null = null;
    for (const site of sites) {
        const distance = distanceMeters(position.latitude, position.longitude, site.latitude, site.longitude);
        // slack < 0 means inside. Compare sites by how far outside the fence the
        // employee is, so a big site 80 m away beats a small one 60 m away.
        const slack = distance - tolerance - site.radius_m;
        if (!best || slack < best.slack) best = { site, distance, slack };
    }

    if (!best) return { inside: false, site: null, distance_m: null, tolerance_m: tolerance };
    return {
        inside: best.slack <= 0,
        site: best.site,
        distance_m: Math.round(best.distance),
        tolerance_m: Math.round(tolerance),
    };
}
