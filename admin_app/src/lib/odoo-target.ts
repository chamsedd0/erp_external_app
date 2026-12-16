/**
 * Odoo Online (`<name>.odoo.com`) and Odoo.sh (`<name>.dev.odoo.com`) name the
 * database after the first label of the host. Mirrors backend/src/lib/odooTarget.ts,
 * which also applies this on save, so the form only pre-fills and tidies.
 */
const HOSTED_ODOO_SUFFIX = '.odoo.com';

function hostedHostname(odooUrl: string): string | null {
    const raw = odooUrl.trim();
    if (!raw) return null;
    try {
        const host = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
        return host.endsWith(HOSTED_ODOO_SUFFIX) ? host : null;
    } catch {
        return null;
    }
}

/** The database name for an Odoo-hosted URL, or null for self-hosted servers. */
export function deriveOdooDbFromUrl(odooUrl: string): string | null {
    const host = hostedHostname(odooUrl);
    return host ? host.split('.')[0] : null;
}

/** Replaces an empty value or a piece of the host name (e.g. `name.dev`) with the real database name. */
export function normalizeOdooDb(rawDb: string, odooUrl: string): string {
    const db = rawDb.trim();
    const host = hostedHostname(odooUrl);
    if (!host) return db;
    const lowered = db.toLowerCase();
    if (!db || lowered === host || host.startsWith(`${lowered}.`)) return host.split('.')[0];
    return db;
}
