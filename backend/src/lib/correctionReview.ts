import { config } from '../config';
import type { TenantConfig } from './tenantStore';
import { getModelSchema } from './schemaCache';
import { relationId } from './odooCompatibility';

/**
 * When a tenant enforces location and/or biometric check-in, an employee must
 * not be able to write attendance records directly through the correction form
 * — that would get around both rules. Instead the correction becomes a request
 * for HR to apply in Odoo:
 *   1. a To-Do activity on the employee, assigned to their attendance manager
 *      (Odoo 17+ attendance_manager_id) or their manager's user,
 *   2. an internal note on the employee's chatter,
 *   3. an email to the tenant's HR address.
 * At least one channel must succeed or the request fails.
 */

export function attendanceRulesEnforced(cfg: TenantConfig): boolean {
    return cfg.attendance_geofence_enabled !== false || cfg.attendance_require_biometric !== false;
}

export interface CorrectionRequest {
    employee_id: number;
    check_in: string;
    check_out?: string;
    reason?: string;
    timezone?: string;
    custom_values?: Record<string, any>;
    attachments?: Array<{ name: string; data: string; mimetype: string }>;
}

export interface CorrectionReviewResult {
    delivered: Array<'odoo_activity' | 'odoo_note' | 'email'>;
    failed_attachments: string[];
}

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function validTimezone(tz: string | undefined): string {
    if (!tz) return 'UTC';
    try {
        new Intl.DateTimeFormat('en-GB', { timeZone: tz });
        return tz;
    } catch {
        return 'UTC';
    }
}

function formatWhen(iso: string, tz: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return `${d.toLocaleString('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })} (${tz})`;
}

function displayValue(v: any): string {
    if (Array.isArray(v)) return v.length === 2 && typeof v[1] === 'string' ? v[1] : v.join(', ');
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v ?? '');
}

export async function sendCorrectionForReview(
    tenantId: string,
    tenantConfig: TenantConfig,
    client: any,
    uid: number,
    ctx: Record<string, any>,
    body: CorrectionRequest,
    customFields: Record<string, any>,
): Promise<CorrectionReviewResult> {
    const employeeId = body.employee_id;
    const tz = validTimezone(body.timezone);

    // Who should approve it.
    const empSchema = await getModelSchema(tenantId, client, uid, 'hr.employee');
    const empFields = ['name', 'parent_id', 'attendance_manager_id']
        .filter(f => Object.keys(empSchema).length === 0 || f in empSchema);
    let employee: any = null;
    try {
        employee = (await client.searchRead(uid, 'hr.employee', [['id', '=', employeeId]], empFields) as any[])?.[0] ?? null;
    } catch { /* still deliver by email */ }

    let approverUserId = relationId(employee?.attendance_manager_id);
    const managerId = relationId(employee?.parent_id);
    if (!approverUserId && managerId) {
        try {
            const mgr = (await client.searchRead(uid, 'hr.employee', [['id', '=', managerId]], ['user_id'], true) as any[])?.[0];
            approverUserId = relationId(mgr?.user_id);
        } catch { /* no manager user */ }
    }

    const employeeName = String(employee?.name || `Employee #${employeeId}`);
    const rows: Array<[string, string]> = [
        ['Employee', employeeName],
        ['Check-in', formatWhen(body.check_in, tz)],
        ['Check-out', body.check_out ? formatWhen(body.check_out, tz) : '— (not provided)'],
        ['Reason', body.reason?.trim() || '— (not provided)'],
    ];
    for (const [name, value] of Object.entries(body.custom_values ?? {})) {
        if (value === undefined || value === null || value === '') continue;
        rows.push([String(customFields[name]?.string || name), displayValue(value)]);
    }
    if (body.attachments?.length) rows.push(['Attachments', `${body.attachments.length} file(s) on the employee record`]);

    const intro = 'Submitted from the Shadow app. Location / Face ID check-in is enforced, so this was NOT applied automatically — please review it and, if correct, create or fix the attendance in Odoo.';
    const html = `<p>${escapeHtml(intro)}</p><ul>${rows.map(([k, v]) => `<li><b>${escapeHtml(k)}:</b> ${escapeHtml(v)}</li>`).join('')}</ul>`;
    const plain = `Attendance correction request — ${intro}\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}`;

    const delivered: CorrectionReviewResult['delivered'] = [];

    if (approverUserId) {
        try {
            await client.callMethod(uid, 'hr.employee', 'activity_schedule', [employeeId], {
                act_type_xmlid: 'mail.mail_activity_data_todo',
                summary: `Attendance correction request — ${employeeName}`,
                note: html,
                user_id: approverUserId,
            }, ctx);
            delivered.push('odoo_activity');
        } catch { /* fall through to the other channels */ }
    }

    try {
        await client.callMethod(uid, 'hr.employee', 'message_post', [employeeId], {
            body: plain, message_type: 'comment', subtype_xmlid: 'mail.mt_note',
        }, ctx);
        delivered.push('odoo_note');
    } catch { /* chatter may be unavailable */ }

    let failedAttachments: string[] = [];
    if (body.attachments?.length) {
        try {
            const result = await client.uploadAttachments(uid, body.attachments, 'hr.employee', employeeId, ctx);
            failedAttachments = result?.failed ?? [];
        } catch {
            failedAttachments = body.attachments.map(a => a.name);
        }
    }

    if (tenantConfig.hr_email && config.resendApiKey) {
        try {
            const r = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    from: config.resendFromEmail,
                    to: tenantConfig.hr_email,
                    subject: `Attendance correction request — ${employeeName}`,
                    html,
                }),
            });
            if (r.ok) delivered.push('email');
        } catch { /* best-effort */ }
    }

    return { delivered, failed_attachments: failedAttachments };
}
