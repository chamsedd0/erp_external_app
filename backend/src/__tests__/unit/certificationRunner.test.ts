import { runTenantCertification, sanitizeForCertification } from '../../lib/certificationRunner';
import { getOdooClient } from '../../odoo/client';
import { getCustomFieldReport } from '../../lib/schemaCache';
import { SAMPLE_TENANT } from '../routes/helpers';

jest.mock('../../odoo/client');
jest.mock('../../lib/schemaCache');

const mockGetOdooClient = getOdooClient as jest.MockedFunction<typeof getOdooClient>;
const mockGetCustomFieldReport = getCustomFieldReport as jest.MockedFunction<typeof getCustomFieldReport>;

function makeClient() {
    return {
        authenticate: jest.fn().mockResolvedValue(1),
        getVersion: jest.fn().mockResolvedValue(17),
        getSchema: jest.fn().mockResolvedValue({ id: { string: 'ID', type: 'integer', required: false } }),
        searchEmployee: jest.fn().mockResolvedValue([{ id: 42, name: 'Alice', company_id: [1, 'Main'], work_email: 'alice@test.com' }]),
        searchRead: jest.fn(async (_uid: number, model: string, domain: any[] = []) => {
            if (model === 'res.company') return [{ id: 1, name: 'Main' }, { id: 2, name: 'Other' }];
            if (model === 'hr.employee') {
                // Company coverage probe: only company 1 ("Main") has employees by default.
                if (domain[0]?.[0] === 'company_id') return domain[0][2] === 1 ? [{ id: 42 }] : [];
                return [{ id: 42, name: 'Alice', company_id: [1, 'Main'], work_email: 'alice@test.com' }];
            }
            if (model === 'product.product') return [{ id: 5, name: 'Travel', company_id: false }];
            if (model === 'hr.leave.type') return [{ id: 6, name: 'Annual' }];
            return [];
        }),
        createRecord: jest.fn(),
        writeRecord: jest.fn(),
        uploadAttachments: jest.fn(),
        callMethod: jest.fn(),
        createAttachment: jest.fn(),
    };
}

const EMPTY_REPORT = {
    custom_fields: {},
    schema_available: true,
    unsupported_fields: {},
    unsupported_required_fields: {},
    schema_cached_at: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
    jest.clearAllMocks();
    mockGetCustomFieldReport.mockResolvedValue(EMPTY_REPORT);
});

describe('certification runner', () => {
    it('redacts credentials and binary payloads from stored details', () => {
        const sanitized = sanitizeForCertification({
            pin: '1234',
            barcode: 'EMP007',
            token: 'secret-token',
            nested: { datas: 'base64payload', ok: 'visible' },
        });

        expect(sanitized).toEqual({
            pin: '[REDACTED]',
            barcode: '[REDACTED]',
            token: '[REDACTED]',
            nested: { datas: '[REDACTED]', ok: 'visible' },
        });
    });

    it('safe mode does not call create, write, or upload paths', async () => {
        const client = makeClient();
        mockGetOdooClient.mockReturnValue(client as any);

        const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
            mode: 'safe',
            employees: [{ identifier: 'EMP007', pin: '1234', login_method: 'barcode_pin' }],
            options: { include_optional_modules: false, include_wrong_company_tests: true, include_attachments: true },
        });

        expect(run.status).toBe('pass');
        expect(client.createRecord).not.toHaveBeenCalled();
        expect(client.writeRecord).not.toHaveBeenCalled();
        expect(client.uploadAttachments).not.toHaveBeenCalled();
        expect(JSON.stringify(run)).not.toContain('1234');
        expect(JSON.stringify(run)).not.toContain('EMP007');
    });

    it('odoo_employee tests an employee picked from Odoo without a barcode or PIN', async () => {
        const client = makeClient();
        mockGetOdooClient.mockReturnValue(client as any);

        const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
            mode: 'safe',
            employees: [{ identifier: '42', login_method: 'odoo_employee' }],
            options: { include_optional_modules: false, include_wrong_company_tests: false, include_attachments: false },
        });

        expect(run.status).toBe('pass');
        expect(client.searchEmployee).not.toHaveBeenCalled();
        const calls = client.searchRead.mock.calls as unknown as Array<[number, string, unknown[]]>;
        const lookup = calls.find(([, model]) => model === 'hr.employee');
        expect(lookup?.[2]).toEqual([['id', '=', 42]]);
        expect(run.scenarios.find(s => s.id === 'employee.1.login')?.status).toBe('pass');
    });

    it('odoo_employee fails the login check for an employee that does not exist', async () => {
        const client = makeClient();
        client.searchRead.mockImplementation(async (_uid: number, model: string) =>
            model === 'res.company' ? [{ id: 1, name: 'Main' }] : []);
        mockGetOdooClient.mockReturnValue(client as any);

        const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
            mode: 'safe',
            employees: [{ identifier: '999', login_method: 'odoo_employee' }],
            options: { include_optional_modules: false, include_wrong_company_tests: false, include_attachments: false },
        });

        expect(run.scenarios.find(s => s.id === 'employee.1.login')?.status).toBe('fail');
        expect(run.status).toBe('fail');
    });

    describe('company coverage', () => {
        const NO_EXTRAS = { include_optional_modules: false, include_wrong_company_tests: false, include_attachments: false };

        /** Two companies with employees; employee 42 is in company 1, employee 43 in company 2. */
        function twoCompanyClient() {
            const client = makeClient();
            client.searchRead.mockImplementation(async (_uid: number, model: string, domain: any[] = []) => {
                if (model === 'res.company') return [{ id: 1, name: 'Technostream - KSA' }, { id: 2, name: 'Technostream - UAE' }, { id: 3, name: 'Empty Co' }];
                if (model === 'hr.employee') {
                    const [field, , value] = domain[0] ?? [];
                    if (field === 'company_id') return value === 3 ? [] : [{ id: value === 1 ? 42 : 43 }];
                    if (field === 'id' && value === 43) return [{ id: 43, name: 'Omar', company_id: [2, 'Technostream - UAE'], work_email: 'omar@test.com' }];
                    return [{ id: 42, name: 'Alice', company_id: [1, 'Technostream - KSA'], work_email: 'alice@test.com' }];
                }
                if (model === 'product.product') return [{ id: 5, name: 'Travel', company_id: false }];
                if (model === 'hr.leave.type') return [{ id: 6, name: 'Annual' }];
                return [];
            });
            return client;
        }

        it('warns and names the company that has employees but was not tested', async () => {
            mockGetOdooClient.mockReturnValue(twoCompanyClient() as any);

            const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
                mode: 'safe', employees: [{ identifier: '42', login_method: 'odoo_employee' }], options: NO_EXTRAS,
            });

            const coverage = run.scenarios.find(s => s.id === 'coverage.companies');
            expect(coverage?.status).toBe('warn');
            expect(coverage?.severity).toBe('warning');
            expect(coverage?.message).toContain('Technostream - UAE');
            expect(coverage?.message).not.toContain('Empty Co');
            // A warning still allows activation: some companies in a group may not use the app.
            expect(run.status).toBe('warn');
        });

        it('passes when one employee from every company with employees was tested', async () => {
            mockGetOdooClient.mockReturnValue(twoCompanyClient() as any);

            const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
                mode: 'safe',
                employees: [{ identifier: '42', login_method: 'odoo_employee' }, { identifier: '43', login_method: 'odoo_employee' }],
                options: NO_EXTRAS,
            });

            expect(run.scenarios.find(s => s.id === 'coverage.companies')?.status).toBe('pass');
            expect(run.status).toBe('pass');
        });

        it('keeps each employee\'s checks in input order when they run in parallel', async () => {
            mockGetOdooClient.mockReturnValue(twoCompanyClient() as any);

            const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
                mode: 'safe',
                employees: [{ identifier: '42', login_method: 'odoo_employee' }, { identifier: '43', login_method: 'odoo_employee' }],
                options: NO_EXTRAS,
            });

            const ids = run.scenarios.map(s => s.id).filter(id => /^(employee|company)\./.test(id));
            expect(ids).toEqual([
                'employee.1.login', 'employee.42.work_email', 'employee.42.profile', 'company.42.valid_context',
                'employee.2.login', 'employee.43.work_email', 'employee.43.profile', 'company.43.valid_context',
            ]);
            expect(run.employees.map(e => e.employee_id)).toEqual([42, 43]);
        });

        it('a failed lookup for one employee does not shift the next employee\'s checks', async () => {
            const client = twoCompanyClient();
            const base = client.searchRead.getMockImplementation()!;
            client.searchRead.mockImplementation(async (uid: number, model: string, domain: any[] = []) => {
                if (model === 'hr.employee' && domain[0]?.[0] === 'id' && domain[0][2] === 999) throw new Error('RPC down');
                return base(uid, model, domain);
            });
            mockGetOdooClient.mockReturnValue(client as any);

            const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
                mode: 'safe',
                employees: [{ identifier: '999', login_method: 'odoo_employee' }, { identifier: '43', login_method: 'odoo_employee' }],
                options: NO_EXTRAS,
            });

            expect(run.scenarios.find(s => s.id === 'employee.1.login')?.status).toBe('fail');
            expect(run.scenarios.find(s => s.id === 'employee.2.login')?.status).toBe('pass');
            expect(run.scenarios.find(s => s.id === 'employee.43.profile')?.status).toBe('pass');
        });

        it('warns when an employee picked from Odoo has no work email', async () => {
            const client = twoCompanyClient();
            const base = client.searchRead.getMockImplementation()!;
            client.searchRead.mockImplementation(async (uid: number, model: string, domain: any[] = []) => {
                const rows: any = await base(uid, model, domain);
                return model === 'hr.employee' && domain[0]?.[0] === 'id'
                    ? rows.map((r: any) => ({ ...r, work_email: false }))
                    : rows;
            });
            mockGetOdooClient.mockReturnValue(client as any);

            const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
                mode: 'safe',
                employees: [{ identifier: '42', login_method: 'odoo_employee' }, { identifier: '43', login_method: 'odoo_employee' }],
                options: NO_EXTRAS,
            });

            const emailCheck = run.scenarios.find(s => s.id === 'employee.42.work_email');
            expect(emailCheck?.status).toBe('warn');
            expect(emailCheck?.message).toMatch(/no work email/i);
            expect(run.status).toBe('warn');
        });

        it('passes on a database with a single company', async () => {
            const client = makeClient();
            mockGetOdooClient.mockReturnValue(client as any);
            client.searchRead.mockImplementation(async (_uid: number, model: string, domain: any[] = []) => {
                if (model === 'res.company') return [{ id: 1, name: 'Main' }];
                if (model === 'hr.employee') return domain[0]?.[0] === 'company_id' ? [{ id: 42 }] : [{ id: 42, name: 'Alice', company_id: [1, 'Main'] }];
                if (model === 'product.product') return [{ id: 5, name: 'Travel', company_id: false }];
                if (model === 'hr.leave.type') return [{ id: 6, name: 'Annual' }];
                return [];
            });

            const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
                mode: 'safe', employees: [{ identifier: '42', login_method: 'odoo_employee' }], options: NO_EXTRAS,
            });

            expect(run.scenarios.find(s => s.id === 'coverage.companies')?.status).toBe('pass');
        });
    });

    it('unsupported required custom fields create a blocking failure', async () => {
        const client = makeClient();
        mockGetOdooClient.mockReturnValue(client as any);
        mockGetCustomFieldReport.mockImplementation(async (_tenant, _client, _uid, model) => ({
            ...EMPTY_REPORT,
            unsupported_fields: model === 'hr.expense'
                ? { x_binary_required: { string: 'Binary Required', type: 'binary', required: true } }
                : {},
            unsupported_required_fields: model === 'hr.expense'
                ? { x_binary_required: { string: 'Binary Required', type: 'binary', required: true } }
                : {},
        } as any));

        const run = await runTenantCertification('testcorp', SAMPLE_TENANT, {
            mode: 'safe',
            employees: [{ identifier: 'EMP007', pin: '1234', login_method: 'barcode_pin' }],
            options: { include_optional_modules: false, include_wrong_company_tests: false, include_attachments: false },
        });

        expect(run.status).toBe('fail');
        expect(run.summary.blocking_failures).toBeGreaterThan(0);
        expect(run.scenarios.find(s => s.id === 'schema.hr.expense')?.message).toContain('Unsupported required custom fields');
    });
});
