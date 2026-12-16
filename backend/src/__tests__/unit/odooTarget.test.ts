import { deriveOdooDbFromUrl, describeOdooError, normalizeOdooDb, normalizeOdooUrl } from '../../lib/odooTarget';

describe('normalizeOdooUrl', () => {
    it('keeps a clean URL as is', () => {
        expect(normalizeOdooUrl('https://acme.odoo.com')).toBe('https://acme.odoo.com');
    });

    it('trims spaces and trailing slashes', () => {
        expect(normalizeOdooUrl('  https://acme.odoo.com///  ')).toBe('https://acme.odoo.com');
    });

    it('adds https:// when the scheme is missing', () => {
        expect(normalizeOdooUrl('acme.odoo.com')).toBe('https://acme.odoo.com');
    });

    it('drops Odoo web-client paths pasted from the browser', () => {
        expect(normalizeOdooUrl('https://acme.odoo.com/odoo/action-123?debug=1')).toBe('https://acme.odoo.com');
        expect(normalizeOdooUrl('https://acme.odoo.com/web#action=12')).toBe('https://acme.odoo.com');
        expect(normalizeOdooUrl('https://acme.odoo.com/web/login')).toBe('https://acme.odoo.com');
    });

    it('keeps a port and plain http for self-hosted servers', () => {
        expect(normalizeOdooUrl('http://10.0.0.5:8069/')).toBe('http://10.0.0.5:8069');
    });

    it('returns empty and unparseable values untouched (trimmed)', () => {
        expect(normalizeOdooUrl('')).toBe('');
        expect(normalizeOdooUrl('  not a url  ')).toBe('not a url');
    });
});

describe('deriveOdooDbFromUrl', () => {
    it('uses the subdomain for Odoo Online', () => {
        expect(deriveOdooDbFromUrl('https://acme.odoo.com')).toBe('acme');
    });

    it('uses the subdomain for Odoo.sh builds on .dev.odoo.com', () => {
        expect(deriveOdooDbFromUrl('https://technostream-stg-mo-44203507.dev.odoo.com')).toBe('technostream-stg-mo-44203507');
    });

    it('returns null for self-hosted domains', () => {
        expect(deriveOdooDbFromUrl('https://erp.acme.example')).toBeNull();
        expect(deriveOdooDbFromUrl('')).toBeNull();
    });
});

describe('normalizeOdooDb', () => {
    const url = 'https://technostream-stg-mo-44203507.dev.odoo.com';

    it('strips the hosting domain when it was typed into the database field', () => {
        expect(normalizeOdooDb('technostream-stg-mo-44203507.dev', url)).toBe('technostream-stg-mo-44203507');
        expect(normalizeOdooDb('technostream-stg-mo-44203507.dev.odoo.com', url)).toBe('technostream-stg-mo-44203507');
    });

    it('keeps a correct hosted name', () => {
        expect(normalizeOdooDb('technostream-stg-mo-44203507', url)).toBe('technostream-stg-mo-44203507');
    });

    it('fills an empty database from a hosted URL', () => {
        expect(normalizeOdooDb('', url)).toBe('technostream-stg-mo-44203507');
    });

    it('never rewrites a database that is not part of the host name', () => {
        expect(normalizeOdooDb('testdb', 'https://test.odoo.com')).toBe('testdb');
        expect(normalizeOdooDb('acme_prod', 'https://erp.acme.example')).toBe('acme_prod');
    });

    it('trims whitespace', () => {
        expect(normalizeOdooDb('  acme_prod ', 'https://erp.acme.example')).toBe('acme_prod');
    });
});

describe('describeOdooError', () => {
    const fault = (faultString: string) =>
        Object.assign(new Error(`XML-RPC fault: ${faultString}`), { faultString, faultCode: 1 });

    it('explains a missing database', () => {
        const err = fault('Traceback (most recent call last):\n  File "x.py"\nKeyError: \'shop.dev\'\npsycopg2.OperationalError: connection to server failed: FATAL:  database "shop.dev" does not exist\n');
        expect(describeOdooError(err)).toBe('Database "shop.dev" does not exist on this Odoo server. Check the database name.');
    });

    it('explains wrong credentials', () => {
        expect(describeOdooError(new Error('Authentication failed (uid is false)')))
            .toMatch(/wrong username or password/i);
        expect(describeOdooError(fault('Access Denied'))).toMatch(/wrong username or password/i);
    });

    it('explains network failures', () => {
        expect(describeOdooError(Object.assign(new Error('getaddrinfo ENOTFOUND x'), { code: 'ENOTFOUND' })))
            .toMatch(/server address not found/i);
        expect(describeOdooError(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })))
            .toMatch(/refused/i);
        expect(describeOdooError(Object.assign(new Error('socket hang up'), { code: 'ETIMEDOUT' })))
            .toMatch(/did not answer in time/i);
    });

    it('explains a URL that is not an Odoo server', () => {
        expect(describeOdooError(new Error('Unknown XML-RPC tag \'html\'')))
            .toMatch(/not as an odoo server/i);
    });

    it('falls back to the last line of an unknown fault, kept short', () => {
        const msg = describeOdooError(fault(`Traceback\n  File "y"\nValueError: ${'z'.repeat(500)}`));
        expect(msg.startsWith('ValueError: ')).toBe(true);
        expect(msg.length).toBeLessThanOrEqual(200);
    });

    it('handles non-Error values', () => {
        expect(describeOdooError(undefined)).toBe('Connection failed');
    });
});
