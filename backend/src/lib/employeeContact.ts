import { relationId } from './odooCompatibility';

/**
 * The Odoo contact (res.partner) that stands for an employee, used where Odoo
 * records belong to a contact rather than an employee (helpdesk tickets).
 *
 * Most app users have no Odoo user of their own, so the user's contact alone
 * is not enough. Order:
 *  1. the employee's user contact (unchanged behaviour for employees with a user);
 *  2. hr.employee.work_contact_id, which Odoo 16+ keeps for every employee.
 * Older Odoo versions have no work_contact_id; the read then falls back to the
 * user only, and employees without a user get null.
 */

const BASE_FIELDS = ['id', 'name', 'user_id', 'work_email'];

export interface EmployeeContactRecord {
    id: number;
    name?: string;
    user_id?: unknown;
    work_email?: string | false;
    work_contact_id?: unknown;
}

function isMissingWorkContactField(error: unknown): boolean {
    const text = String((error as any)?.faultString ?? (error as any)?.message ?? error ?? '');
    return /work_contact_id/.test(text) || /Invalid field/i.test(text);
}

/** Reads the employee with its contact fields, or null when not found. */
export async function readEmployeeWithContact(
    client: any,
    uid: number,
    employeeId: number,
): Promise<EmployeeContactRecord | null> {
    const domain = [['id', '=', employeeId]];
    let rows: unknown;
    try {
        rows = await client.searchRead(uid, 'hr.employee', domain, [...BASE_FIELDS, 'work_contact_id'], true);
    } catch (error) {
        // Only Odoo < 16 (no work_contact_id on hr.employee) gets a second read;
        // any other failure is real and goes to the caller.
        if (!isMissingWorkContactField(error)) throw error;
        rows = await client.searchRead(uid, 'hr.employee', domain, BASE_FIELDS, true);
    }
    return Array.isArray(rows) && rows.length > 0 ? rows[0] as EmployeeContactRecord : null;
}

/** The employee's contact id: their user's contact first, then their work contact. */
export async function getEmployeePartnerId(
    client: any,
    uid: number,
    employee: EmployeeContactRecord,
): Promise<number | null> {
    const userId = relationId(employee.user_id);
    if (userId) {
        const users: unknown = await client
            .searchRead(uid, 'res.users', [['id', '=', userId]], ['id', 'partner_id'], true)
            .catch(() => []);
        const partnerId = Array.isArray(users) ? relationId(users[0]?.partner_id) : null;
        if (partnerId) return partnerId;
    }
    return relationId(employee.work_contact_id);
}
