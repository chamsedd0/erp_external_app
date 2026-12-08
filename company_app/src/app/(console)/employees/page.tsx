import Link from 'next/link';
import { companyApi } from '@/lib/api';
import { inviteEmployee, removeAccess } from '@/lib/actions';
import { canManage, type EmployeePage, type Me } from '@/lib/types';
import { DSPageHeader, Th } from '@/components/ui/primitives';
import { ActionButton } from '@/components/actions';
import { fmtDate } from '@/components/brand';

export const metadata = { title: 'Employees' };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
    const { q = '', page = '1' } = await searchParams;
    const current = Math.max(1, Number.parseInt(page, 10) || 1);
    const params = new URLSearchParams({ page: String(current), limit: '25', ...(q ? { q } : {}) });
    const [me, data] = await Promise.all([
        companyApi<Me>('/me'),
        companyApi<EmployeePage>(`/employees?${params}`),
    ]);
    const manage = canManage(me.admin.role);
    const pageHref = (p: number) => `/employees?${new URLSearchParams({ page: String(p), ...(q ? { q } : {}) })}`;

    return (
        <div className="page page-fade">
            <DSPageHeader title="Employees" subtitle="Everyone in your Odoo, and whether they are on the app" />

            <form method="get" style={{ display: 'flex', gap: 8, marginBottom: 16, maxWidth: 480 }}>
                <input name="q" defaultValue={q} placeholder="Search by name or work email" className="field-input" aria-label="Search employees" />
                <button type="submit" className="btn btn-secondary">Search</button>
            </form>

            <div className="table-card">
                <table className="table">
                    <thead>
                        <tr>
                            <Th label="Employee" />
                            <Th label="Department" />
                            <Th label="On the app" />
                            <Th label="Last seen" />
                            <Th label="Check-in phone" />
                            {manage && <Th label="" align="right" />}
                        </tr>
                    </thead>
                    <tbody>
                        {data.employees.length === 0 && (
                            <tr><td colSpan={manage ? 6 : 5} style={{ padding: 32, textAlign: 'center', color: 'var(--text-2)' }}>
                                {q ? `No one matches "${q}".` : 'No employees found in your Odoo yet.'}
                            </td></tr>
                        )}
                        {data.employees.map(e => (
                            <tr key={e.id} className="row-hover">
                                <td>
                                    <div style={{ fontWeight: 500 }}>{e.name}</div>
                                    <div className="meta">{[e.job_title, e.work_email].filter(Boolean).join(' · ') || `ID ${e.id}`}</div>
                                </td>
                                <td style={{ color: 'var(--text-2)' }}>{e.department || '—'}</td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                                        <span className="oct" style={{ color: e.app_status === 'active' ? 'var(--pos)' : 'var(--line-strong)' }} />
                                        {e.app_status === 'active' ? `Since ${fmtDate(e.activated_at)}` : 'Not yet'}
                                    </span>
                                </td>
                                <td style={{ color: 'var(--text-2)', fontSize: 13, whiteSpace: 'nowrap' }}>{fmtDate(e.last_seen_at)}</td>
                                <td style={{ color: 'var(--text-2)', fontSize: 13 }}>{e.phone_bound ? 'Bound' : '—'}</td>
                                {manage && (
                                    <td style={{ textAlign: 'right', width: 1 }}>
                                        {e.app_status === 'active' ? (
                                            <ActionButton action={removeAccess} fields={{ employee_id: e.id }} label="Remove access" variant="ghost"
                                                confirm={`Remove ${e.name}'s access to the app? Their PIN and check-in phone are cleared. You can invite them again later.`} />
                                        ) : (
                                            <ActionButton action={inviteEmployee} fields={{ employee_id: e.id }} label="Invite" pendingLabel="Creating code" />
                                        )}
                                    </td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
                <span className="meta">Page {current}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                    {current > 1 && <Link href={pageHref(current - 1)} className="btn btn-sm btn-secondary">Previous</Link>}
                    {data.has_more && <Link href={pageHref(current + 1)} className="btn btn-sm btn-secondary">Next</Link>}
                </div>
            </div>
        </div>
    );
}
