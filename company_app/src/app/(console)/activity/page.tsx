import { companyApi } from '@/lib/api';
import type { AuditEvent } from '@/lib/types';
import { DSPageHeader, Th } from '@/components/ui/primitives';
import { fmtDateTime } from '@/components/brand';

export const metadata = { title: 'Activity' };

const ACTION_TEXT: Record<string, string> = {
    signed_in: 'Signed in to the console',
    'employee.invited': 'Invited an employee',
    'employee.access_removed': 'Removed an employee\'s access',
    'phone.released': 'Released a check-in phone',
    'checkin.rules_changed': 'Changed check-in rules',
    'request.submitted': 'Sent a request',
    'request.approved': 'Approved an estimate',
    'request.declined': 'Declined an estimate',
    'admin.added': 'Added a console admin',
    'admin.removed': 'Removed a console admin',
    'attendance.device_reset': 'Released a check-in phone',
    'change_request.estimated': 'Sent an estimate',
    'change_request.in_progress': 'Started work on a request',
    'change_request.done': 'Finished a request',
    'change_request.declined': 'Declined a request',
    'company_admin.added': 'Added a console admin',
    'company_admin.removed': 'Removed a console admin',
};

function describe(e: AuditEvent): string {
    const d = e.details ?? {};
    const extra = [d.name, d.title].find(v => typeof v === 'string') as string | undefined;
    const id = typeof d.employee_id === 'number' && !extra ? `employee ${d.employee_id}` : undefined;
    return [extra ?? id].filter(Boolean).join(' · ');
}

export default async function ActivityPage() {
    const { events } = await companyApi<{ events: AuditEvent[] }>('/audit?limit=200');
    return (
        <div className="page page-fade">
            <DSPageHeader title="Activity" subtitle="Who did what in your console, including anything Shadow support did" />
            <div className="table-card">
                <table className="table">
                    <thead><tr><Th label="When" /><Th label="Who" /><Th label="What" /><Th label="About" /></tr></thead>
                    <tbody>
                        {events.length === 0 && <tr><td colSpan={4} style={{ padding: 32, textAlign: 'center', color: 'var(--text-2)' }}>Nothing has happened yet.</td></tr>}
                        {events.map(e => (
                            <tr key={e.id} className="row-hover">
                                <td className="num" style={{ fontSize: 13, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>{fmtDateTime(e.timestamp)}</td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                        <span className="oct" style={{ color: e.actor === 'Shadow support' ? 'var(--accent)' : 'var(--line-strong)' }} />
                                        {e.actor}
                                    </span>
                                </td>
                                <td>{ACTION_TEXT[e.action] ?? e.action}</td>
                                <td style={{ color: 'var(--text-2)', fontSize: 13 }}>{describe(e) || '—'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
