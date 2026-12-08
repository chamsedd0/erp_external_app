import { companyApi } from '@/lib/api';
import { releasePhone } from '@/lib/actions';
import { canManage, type Me, type Phone } from '@/lib/types';
import { DSPageHeader, Th } from '@/components/ui/primitives';
import { ActionButton } from '@/components/actions';
import { fmtDate } from '@/components/brand';

export const metadata = { title: 'Phones' };

const PLATFORM: Record<string, string> = { ios: 'iOS', android: 'Android' };

export default async function PhonesPage() {
    const [me, { phones }] = await Promise.all([companyApi<Me>('/me'), companyApi<{ phones: Phone[] }>('/phones')]);
    const manage = canManage(me.admin.role);

    return (
        <div className="page page-fade">
            <DSPageHeader title="Phones" subtitle="Each employee checks in from one phone. Release it when they lose or replace it." />

            <div className="table-card">
                <table className="table">
                    <thead>
                        <tr>
                            <Th label="Employee" />
                            <Th label="Phone" />
                            <Th label="Bound since" />
                            {manage && <Th label="" align="right" />}
                        </tr>
                    </thead>
                    <tbody>
                        {phones.length === 0 && (
                            <tr><td colSpan={manage ? 4 : 3} style={{ padding: 32, textAlign: 'center', color: 'var(--text-2)' }}>
                                No phones yet. A phone is bound the first time an employee checks in with it.
                            </td></tr>
                        )}
                        {phones.map(p => (
                            <tr key={p.employee_id} className="row-hover">
                                <td>
                                    <div style={{ fontWeight: 500 }}>{p.name ?? `Employee ${p.employee_id}`}</div>
                                    <div className="meta">ID {p.employee_id}</div>
                                </td>
                                <td style={{ color: 'var(--text-2)' }}>{[p.device_name, p.platform && (PLATFORM[p.platform] ?? p.platform)].filter(Boolean).join(' · ') || 'Unknown phone'}</td>
                                <td style={{ color: 'var(--text-2)', fontSize: 13 }}>{fmtDate(p.enrolled_at)}</td>
                                {manage && (
                                    <td style={{ textAlign: 'right' }}>
                                        <ActionButton action={releasePhone} fields={{ employee_id: p.employee_id }} label="Release phone" variant="ghost"
                                            confirm={`Release this phone? ${p.name ?? 'The employee'} will bind the next phone they check in with.`} />
                                    </td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
