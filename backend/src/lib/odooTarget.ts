/**
 * Clean-up and diagnosis for the Odoo server a tenant points at.
 *
 * Odoo Online (`<name>.odoo.com`) and Odoo.sh builds (`<name>.dev.odoo.com`)
 * name the database after the first label of the host. People often paste a
 * longer piece of the host (e.g. `<name>.dev`) into the database field; such a
 * database can never exist there, so we strip it back to the real name.
 */

const HOSTED_ODOO_SUFFIX = '.odoo.com';
const MAX_ERROR_LENGTH = 200;
/** Paths of Odoo's web client that people copy from the address bar. */
const WEB_CLIENT_PATH = /^\/(odoo|web)(\/|$)/;

function parseUrl(raw: string): URL | null {
    try {
        return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
        return null;
    }
}

/** Trim, default to https, drop trailing slashes and web-client paths. */
export function normalizeOdooUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const url = parseUrl(trimmed);
    const looksLikeHost = url && (url.hostname.includes('.') || url.hostname === 'localhost');
    if (!url || !looksLikeHost) return trimmed;

    const path = WEB_CLIENT_PATH.test(url.pathname) ? '' : url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${path}`;
}

function hostedHostname(odooUrl: string): string | null {
    const url = odooUrl.trim() ? parseUrl(odooUrl.trim()) : null;
    const host = url?.hostname.toLowerCase();
    return host && host.endsWith(HOSTED_ODOO_SUFFIX) ? host : null;
}

/** The database name of an Odoo Online / Odoo.sh server, or null when it can't be known from the URL. */
export function deriveOdooDbFromUrl(odooUrl: string): string | null {
    const host = hostedHostname(odooUrl);
    return host ? host.split('.')[0] : null;
}

/**
 * Trim the database name and, on Odoo-hosted servers only, replace a value that
 * is a piece of the host name (`name.dev`, `name.dev.odoo.com`) or empty with
 * the real database name. Any other value is left as typed.
 */
export function normalizeOdooDb(rawDb: string, odooUrl: string): string {
    const db = rawDb.trim();
    const host = hostedHostname(odooUrl);
    if (!host) return db;

    const derived = host.split('.')[0];
    const lowered = db.toLowerCase();
    if (!db || lowered === host || host.startsWith(`${lowered}.`)) return derived;
    return db;
}

interface OdooLikeError {
    message?: unknown;
    code?: unknown;
    faultString?: unknown;
}

function lastLine(text: string): string {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    return lines[lines.length - 1] ?? '';
}

/** A short, plain reason for a failed Odoo call, fit to show an operator. */
export function describeOdooError(error: unknown): string {
    if (!error || typeof error !== 'object') return 'Connection failed';
    const { message, code, faultString } = error as OdooLikeError;
    const text = String(faultString ?? message ?? '');

    const missingDb = text.match(/database "([^"]+)" does not exist/);
    if (missingDb) return `Database "${missingDb[1]}" does not exist on this Odoo server. Check the database name.`;

    if (/uid is false|Access Denied|AccessDenied/i.test(text)) {
        return 'Wrong username or password for this database. If the user has two-factor login, use an API key as the password.';
    }

    switch (code) {
        case 'ENOTFOUND':
        case 'EAI_AGAIN':
            return 'Server address not found. Check the Odoo URL.';
        case 'ECONNREFUSED':
            return 'The server refused the connection. Check the URL and port.';
        case 'ETIMEDOUT':
        case 'ESOCKETTIMEDOUT':
        case 'ECONNRESET':
            return 'The server did not answer in time. Check the URL, or try again later.';
        default:
            break;
    }
    if (/certificate|CERT_|self[- ]signed/i.test(text)) return 'The server\'s HTTPS certificate is not valid.';
    if (/Unknown XML-RPC tag|Unexpected end|Invalid XML|Non-whitespace before first tag/i.test(text)) {
        return 'This URL answered, but not as an Odoo server. Check the Odoo URL.';
    }

    const reason = lastLine(text.replace(/^XML-RPC fault:\s*/, '')) || 'Connection failed';
    return reason.length > MAX_ERROR_LENGTH ? `${reason.slice(0, MAX_ERROR_LENGTH - 1)}…` : reason;
}
