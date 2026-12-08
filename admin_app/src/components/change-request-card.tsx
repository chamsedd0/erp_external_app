'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { ChangeRequest, ChangeRequestUpdate } from '@/lib/types';
import { Btn, DSCard } from '@/components/ui/primitives';

const KIND: Record<ChangeRequest['kind'], string> = { change: 'Change', problem: 'Problem', seats: 'Seats', plan: 'Plan' };
const STATUS: Record<ChangeRequest['status'], { label: string; color: string }> = {
    submitted: { label: 'Needs an estimate', color: 'var(--warn)' },
    estimated: { label: 'Waiting for the client', color: 'var(--accent)' },
    approved: { label: 'Approved, not started', color: 'var(--pos)' },
    declined: { label: 'Declined', color: 'var(--neg)' },
    in_progress: { label: 'In progress', color: 'var(--accent)' },
    done: { label: 'Done', color: 'var(--pos)' },
};

const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/**
 * One request from a client company, with the operator's next move:
 * estimate it, start it, finish it, or decline it.
 */
export function ChangeRequestCard({ request, showCompany, onChanged }: {
    request: ChangeRequest;
    showCompany?: boolean;
    onChanged: (updated: ChangeRequest) => void;
}) {
    const [amount, setAmount] = useState(request.estimate?.amount?.toString() ?? '');
    const [hours, setHours] = useState(request.estimate?.hours?.toString() ?? '');
    const [note, setNote] = useState(request.estimate?.note ?? '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const st = STATUS[request.status];
    const canEstimate = request.status === 'submitted' || request.status === 'estimated';

    async function update(data: ChangeRequestUpdate) {
        setBusy(true);
        setError('');
        try {
            const res = await fetch(`/api/admin/company/${request.tenantId}/requests/${request.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error ?? 'Failed');
            onChanged({ ...body.request, company_name: request.company_name });
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Failed');
        } finally {
            setBusy(false);
        }
    }

    function sendEstimate() {
        const value = Number(amount);
        if (!Number.isFinite(value) || value < 0 || amount === '') { setError('Enter the price for this change.'); return; }
        update({ status: 'estimated', amount: value, ...(hours ? { hours: Number(hours) } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
    }

    return (
        <DSCard padding={20}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                    <div className="meta">
                        {showCompany && <><Link className="link" href={`/clients/${request.tenantId}`}>{request.company_name ?? request.tenantId}</Link> · </>}
                        {KIND[request.kind]} · {request.createdBy.name}, {fmtDate(request.createdAt)}
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 500, marginTop: 4 }}>{request.title}</div>
                    {request.details && <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-2)', whiteSpace: 'pre-wrap' }}>{request.details}</p>}
                </div>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, whiteSpace: 'nowrap' }}>
                    <span className="oct" style={{ color: st.color }} />{st.label}
                </span>
            </div>

            {request.estimate && !canEstimate && (
                <div style={{ marginTop: 12, fontSize: 13, color: 'var(--text-2)' }}>
                    Estimate <span className="num" style={{ color: 'var(--text)', fontWeight: 500 }}>{money(request.estimate.amount)}</span>
                    {request.estimate.hours !== undefined && <> · about {request.estimate.hours} h</>}
                </div>
            )}

            {canEstimate && (
                <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: '120px 100px minmax(0, 1fr)', gap: 8, alignItems: 'end' }}>
                    <label style={{ fontSize: 12, color: 'var(--text-3)' }}>Price (USD)
                        <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" className="num"
                            style={{ display: 'block', width: '100%', height: 32, marginTop: 4, padding: '0 8px', border: '1px solid var(--line-strong)', borderRadius: 'var(--r-control)', font: 'inherit', fontSize: 14 }} />
                    </label>
                    <label style={{ fontSize: 12, color: 'var(--text-3)' }}>Hours
                        <input value={hours} onChange={e => setHours(e.target.value)} inputMode="decimal" className="num"
                            style={{ display: 'block', width: '100%', height: 32, marginTop: 4, padding: '0 8px', border: '1px solid var(--line-strong)', borderRadius: 'var(--r-control)', font: 'inherit', fontSize: 14 }} />
                    </label>
                    <label style={{ fontSize: 12, color: 'var(--text-3)' }}>What is included
                        <input value={note} onChange={e => setNote(e.target.value)} maxLength={2000}
                            style={{ display: 'block', width: '100%', height: 32, marginTop: 4, padding: '0 8px', border: '1px solid var(--line-strong)', borderRadius: 'var(--r-control)', font: 'inherit', fontSize: 14 }} />
                    </label>
                </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                {canEstimate && <Btn size="sm" onClick={sendEstimate} disabled={busy}>{request.status === 'estimated' ? 'Send new estimate' : 'Send estimate'}</Btn>}
                {request.status === 'approved' && <Btn size="sm" onClick={() => update({ status: 'in_progress' })} disabled={busy}>Start work</Btn>}
                {(request.status === 'approved' || request.status === 'in_progress') && <Btn size="sm" variant="secondary" onClick={() => update({ status: 'done' })} disabled={busy}>Mark done</Btn>}
                {canEstimate && <Btn size="sm" variant="ghost" onClick={() => { if (confirm('Decline this request? The client sees it as declined.')) update({ status: 'declined' }); }} disabled={busy}>Decline</Btn>}
            </div>
            {error && <div role="alert" style={{ marginTop: 8, fontSize: 13, color: 'var(--neg)' }}>{error}</div>}
        </DSCard>
    );
}
