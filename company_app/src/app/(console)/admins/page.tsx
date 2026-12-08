import { companyApi } from '@/lib/api';
import { addAdmin, removeAdmin } from '@/lib/actions';
import { ROLE_LABEL, type CompanyAdmin, type Me } from '@/lib/types';
import { DSCard, DSPageHeader, Th } from '@/components/ui/primitives';
import { ActionButton, ActionForm } from '@/components/actions';
import { fmtDate } from '@/components/brand';

export const metadata = { title: 'Admins' };

const ROLE_HELP = [
    { role: 'owner', text: 'Everything, including billing, estimates and admins' },
    { role: 'hr_admin', text: 'Employees, phones, check-in rules and requests. No billing' },
    { role: 'viewer', text: 'Read-only: employees, activity, plan and billing' },
] as const;

export default async function AdminsPage() {
    const me = await companyApi<Me>('/me');
    if (me.admin.role !== 'owner') {
        return (
            <div className="page page-fade">
                <DSPageHeader title="Admins" />
                <div className="next-step"><span className="oct" />Only your company owner manages console admins.</div>
            </div>
        );
    }
    const { admins } = await companyApi<{ admins: CompanyAdmin[] }>('/admins');

    return (
        <div className="page page-fade">
            <DSPageHeader title="Admins" subtitle="The people from your company who can use this console" />
            <div className="grid-main">
                <div className="table-card">
                    <table className="table">
                        <thead><tr><Th label="Name" /><Th label="Role" /><Th label="Last sign-in" /><Th label="" align="right" /></tr></thead>
                        <tbody>
                            {admins.map(a => (
                                <tr key={a.id} className="row-hover">
                                    <td>
                                        <div style={{ fontWeight: 500 }}>{a.name}{a.id === me.admin.id && <span className="meta"> · you</span>}</div>
                                        <div className="meta">{a.email}</div>
                                    </td>
                                    <td>{ROLE_LABEL[a.role]}</td>
                                    <td style={{ color: 'var(--text-2)', fontSize: 13 }}>{a.lastSignInAt ? fmtDate(a.lastSignInAt) : 'Not yet'}</td>
                                    <td style={{ textAlign: 'right' }}>
                                        {a.id !== me.admin.id && (
                                            <ActionButton action={removeAdmin} fields={{ admin_id: a.id }} label="Remove" variant="ghost"
                                                confirm={`Remove ${a.name} from the console? They are signed out at once.`} />
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <DSCard padding={20}>
                    <h2 className="section-title">Add an admin</h2>
                    <div style={{ marginTop: 12 }}>
                        <ActionForm action={addAdmin} submitLabel="Add admin" pendingLabel="Adding" resetOnSuccess>
                            <label htmlFor="name" className="field-label">Name</label>
                            <input id="name" name="name" required maxLength={120} className="field-input" />
                            <label htmlFor="email" className="field-label" style={{ marginTop: 12 }}>Work email</label>
                            <input id="email" name="email" type="email" required className="field-input" />
                            <label htmlFor="role" className="field-label" style={{ marginTop: 12 }}>Role</label>
                            <select id="role" name="role" defaultValue="hr_admin" className="field-input">
                                {ROLE_HELP.map(r => <option key={r.role} value={r.role}>{ROLE_LABEL[r.role]}</option>)}
                            </select>
                            <ul style={{ margin: '12px 0 0', paddingLeft: 18, fontSize: 13, color: 'var(--text-2)', lineHeight: '20px' }}>
                                {ROLE_HELP.map(r => <li key={r.role}><strong style={{ fontWeight: 500, color: 'var(--text)' }}>{ROLE_LABEL[r.role]}</strong>: {r.text}</li>)}
                            </ul>
                        </ActionForm>
                    </div>
                </DSCard>
            </div>
        </div>
    );
}
