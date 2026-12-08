import { clampRadius, distanceMeters, evaluateGeofence, hasCoordinates, type WorkSite } from '../../lib/geofence';
import { findRadiusField } from '../../lib/workSites';

const office: WorkSite = { partner_id: 1, name: 'HQ', latitude: 33.5731, longitude: -7.5898, radius_m: 50, radius_source: 'odoo' };
// ~0.0009° of latitude ≈ 100 m
const factory: WorkSite = { partner_id: 2, name: 'Factory', latitude: 33.6000, longitude: -7.5000, radius_m: 300, radius_source: 'default' };

describe('distanceMeters', () => {
    it('is ~0 for the same point', () => {
        expect(distanceMeters(office.latitude, office.longitude, office.latitude, office.longitude)).toBeCloseTo(0, 5);
    });

    it('matches a known distance (0.001° latitude ≈ 111 m)', () => {
        expect(distanceMeters(33.5731, -7.5898, 33.5741, -7.5898)).toBeGreaterThan(110);
        expect(distanceMeters(33.5731, -7.5898, 33.5741, -7.5898)).toBeLessThan(112);
    });
});

describe('hasCoordinates', () => {
    it('treats Odoo 0.0 / 0.0 as unset', () => {
        expect(hasCoordinates(0, 0)).toBe(false);
        expect(hasCoordinates(false, false)).toBe(false);
        expect(hasCoordinates(33.5, -7.5)).toBe(true);
        expect(hasCoordinates(95, 0)).toBe(false);
    });
});

describe('clampRadius', () => {
    it('falls back for empty values and clamps extremes', () => {
        expect(clampRadius(0, 100)).toBe(100);
        expect(clampRadius(null, 100)).toBe(100);
        expect(clampRadius(3)).toBe(10);
        expect(clampRadius(99999)).toBe(5000);
        expect(clampRadius(50.4)).toBe(50);
    });
});

describe('evaluateGeofence', () => {
    it('accepts a position inside the radius', () => {
        const r = evaluateGeofence([office], { latitude: 33.5733, longitude: -7.5898, accuracy: 5 });
        expect(r.inside).toBe(true);
        expect(r.site?.name).toBe('HQ');
        expect(r.distance_m).toBeLessThan(50);
    });

    it('rejects a position outside the radius and reports the distance', () => {
        const r = evaluateGeofence([office], { latitude: 33.5741, longitude: -7.5898, accuracy: 5 });
        expect(r.inside).toBe(false);
        expect(r.distance_m).toBeGreaterThan(100);
        expect(r.site?.name).toBe('HQ');
    });

    it('gives the benefit of GPS accuracy, capped at 30 m', () => {
        // ~67 m away from a 50 m fence
        const pos = { latitude: 33.5737, longitude: -7.5898 };
        expect(evaluateGeofence([office], { ...pos, accuracy: 0 }).inside).toBe(false);
        expect(evaluateGeofence([office], { ...pos, accuracy: 20 }).inside).toBe(true);
        // a vague 500 m fix only buys 30 m
        expect(evaluateGeofence([office], { latitude: 33.5741, longitude: -7.5898, accuracy: 500 }).inside).toBe(false);
    });

    it('allows any of several sites', () => {
        const r = evaluateGeofence([office, factory], { latitude: 33.6010, longitude: -7.5000, accuracy: 10 });
        expect(r.inside).toBe(true);
        expect(r.site?.name).toBe('Factory');
    });

    it('is outside when there are no sites', () => {
        expect(evaluateGeofence([], { latitude: 1, longitude: 1 }).inside).toBe(false);
    });
});

describe('findRadiusField', () => {
    it('prefers x_attendance_radius', () => {
        expect(findRadiusField({ x_attendance_radius: { type: 'integer' }, x_studio_radius: { type: 'float' } })).toBe('x_attendance_radius');
    });

    it('accepts a numeric Studio field named like radius', () => {
        expect(findRadiusField({ x_studio_radios: { type: 'float' } })).toBe('x_studio_radios');
    });

    it('ignores non-numeric and non-custom fields', () => {
        expect(findRadiusField({ x_studio_radius: { type: 'char' }, radius: { type: 'integer' } })).toBeNull();
    });
});
