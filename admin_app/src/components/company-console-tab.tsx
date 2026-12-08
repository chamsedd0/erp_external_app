'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ChangeRequest, CompanyAdmin } from '@/lib/types';
import { Btn, DSCard, DSCardContent, DSCardHeader, DSField, DSSelectInput, DSTextInput, Th } from '@/components/ui/primitives';
import { ChangeRequestCard } from '@/components/change-request-card';

const ROLE: Record<CompanyAdmin['role'], string> = { owner: 'Owner', hr_admin: 'HR admin', viewer: 'Viewer' };
const CONSOLE_URL = process.env.NEXT_PUBLIC_COMPANY_CONSOLE_URL ?? '';

/**
 * The client company's own console, seen from our side: who from the company
 * can sign in, and the requests they sent us.
 */
export function CompanyConsoleTab({ slug, companyCode }: { slug: string; companyCode?: string }) {
    const [admins, setAdmins] = useState<CompanyAdmin[] | null>(null);
    const [requests, setRequests] = useState<ChangeRequest[] | null>(null);
    const [error, setError] = useState('');
    const [form, setForm] = useState({ name: '', email: '', role: 'owner' as CompanyAdmin['role'] });
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(async () => {
        setError('');
        try {
            const [a, r] = await Promise.all([
                fetch(`/api/admin/company/${slug}/admins`).then(res => res.json().then(b => (res.ok ? b : Promise.reject(new Error(b.error))))),
                fetch(`/api/admin/company/${slug}/requests`).then(res => res.json().then(b => (res.ok ? b : Promise.reject(new Error(b.error))))),
            ]);
            setAdmins(a.admins);
            setRequests(r.requests);
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Failed to load');
        }
    }, [slug]);

    useEffect(() => { load(); }, [load]);

    async function add() {
        setBusy(true);
        setMessage(null);
        try {
            const res = await fetch(`/api/admin/company/${slug}/admins`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error ?? 'Failed');
            setMessage({ ok: true, text: `${body.admin.name} can now sign in with ${body.admin.email}${companyCode ? ` and company code ${companyCode}` : ''}.` });
            setForm({ name: '', email: '', role: 'hr_admin' });
            await load();
        } catch (e: unknown) {
            setMessage({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
        } finally {
            setBusy(false);
        }
    }

    async function remove(a: CompanyAdmin) {
        if (!confirm(`Remove ${a.name} from the company console? They are signed out at once.`)) return;
        const res = await fetch(`/api/admin/company/${slug}/admins/${a.id}`, { method: 'DELETE' });
        if (!res.ok) { setMessage({ ok: false, text: (await res.json()).error ?? 'Failed' }); return; }
        await load();
    }

    if (error) return <div className="next-step next-step-neg"><span className="oct" />{error}</div>;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="next-step next-step-accent">
                <span className="oct" />
                <span>
                    The company runs its own side here: employees, phones, check-in rules, plan and requests to us.
                    {CONSOLE_URL && <> Console address: <a className="link" href={CONSOLE_URL} target="_blank" rel="noopener noreferrer">{CONSOLE_URL.replace(/^https?:\/\//, '')}</a>.</>}
                    {admins?.length === 0 && ' Add the company owner below to switch it on.'}
                </span>
            </div>

            <div className="grid-main">
                <DSCard padding={0}>
                    <DSCardHeader title="Company admins" subtitle="People from the company who can sign in to their console" />
                    <table className="table">
                        <thead><tr><Th label="Name" /><Th label="Role" /><Th label="Last sign-in" /><Th label="" align="right" /></tr></thead>
                        <tbody>
                            {admins === null && <tr><td colSpan={4} style={{ padding: 24, color: 'var(--text-3)' }}>Loading</td></tr>}
                            {admins?.length === 0 && <tr><td colSpan={4} style={{ padding: 24, color: 'var(--text-2)' }}>No one yet.</td></tr>}
                            {admins?.map(a => (
                                <tr key={a.id} className="row-hover">
                                    <td><div style={{ fontWeight: 500 }}>{a.name}</div><div className="meta">{a.email}</div></td>
                                    <td>{ROLE[a.role]}</td>
                                    <td style={{ fontSize: 13, color: 'var(--text-2)' }}>{a.lastSignInAt ? new Date(a.lastSignInAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Not yet'}</td>
                                    <td style={{ textAlign: 'right' }}><Btn size="sm" variant="ghost" onClick={() => remove(a)}>Remove</Btn></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </DSCard>

                <DSCard>
                    <DSCardHeader title="Add a company admin" />
                    <DSCardContent>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <DSField label="Name"><DSTextInput value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></DSField>
                            <DSField label="Work email"><DSTextInput type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></DSField>
                            <DSField label="Role" hint="The owner can add the rest of their team themselves">
                                <DSSelectInput value={form.role} onChange={e => setForm({ ...form, role: e.target.value as CompanyAdmin['role'] })}
                                    options={[{ value: 'owner', label: 'Owner' }, { value: 'hr_admin', label: 'HR admin' }, { value: 'viewer', label: 'Viewer' }]} />
                            </DSField>
                            <div><Btn onClick={add} disabled={busy || !form.name || !form.email}>{busy ? 'Adding' : 'Add admin'}</Btn></div>
                            {message && <div role="status" style={{ fontSize: 13, color: message.ok ? 'var(--text-2)' : 'var(--neg)' }}>{message.text}</div>}
                        </div>
                    </DSCardContent>
                </DSCard>
            </div>

            <h2 className="section-title" style={{ marginTop: 8 }}>Requests from this company</h2>
            {requests?.length === 0 && <div className="next-step"><span className="oct" />No requests yet.</div>}
            {requests?.map(r => (
                <ChangeRequestCard key={r.id} request={r} onChanged={u => setRequests(list => (list ?? []).map(x => (x.id === u.id ? u : x)))} />
            ))}
        </div>
    );
}
