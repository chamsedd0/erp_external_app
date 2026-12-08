import { companyApi } from '@/lib/api';
import { decideRequest, sendRequest } from '@/lib/actions';
import type { ChangeRequest, Me, RequestStatus } from '@/lib/types';
import { DSCard, DSPageHeader } from '@/components/ui/primitives';
import { ActionButton, ActionForm } from '@/components/actions';
import { fmtDate, fmtMoney } from '@/components/brand';

export const metadata = { title: 'Requests to Shadow' };

const KIND_LABEL: Record<ChangeRequest['kind'], string> = { change: 'Change', problem: 'Problem', seats: 'Seats', plan: 'Plan' };
const STEPS: Array<{ key: RequestStatus; label: string }> = [
    { key: 'submitted', label: 'Sent' },
    { key: 'estimated', label: 'Estimate' },
    { key: 'approved', label: 'Approved' },
    { key: 'in_progress', label: 'Being built' },
    { key: 'done', label: 'Done' },
];
const STATUS_TEXT: Record<RequestStatus, { label: string; color: string }> = {
    submitted: { label: 'Waiting for an estimate', color: 'var(--text-3)' },
    estimated: { label: 'Waiting for your approval', color: 'var(--accent)' },
    approved: { label: 'Approved', color: 'var(--pos)' },
    declined: { label: 'Declined', color: 'var(--neg)' },
    in_progress: { label: 'Being built', color: 'var(--accent)' },
    done: { label: 'Done', color: 'var(--pos)' },
};

function Progress({ status }: { status: RequestStatus }) {
    if (status === 'declined') return null;
    const at = STEPS.findIndex(s => s.key === status);
    return (
        <div className="step-line" aria-label={`Step ${at + 1} of ${STEPS.length}`}>
            {STEPS.map((s, i) => <div key={s.key} className="step" data-done={i < at || undefined} data-now={i === at || undefined}>{s.label}</div>)}
        </div>
    );
}

function RequestCard({ r, isOwner }: { r: ChangeRequest; isOwner: boolean }) {
    const st = STATUS_TEXT[r.status];
    return (
        <DSCard padding={20}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                    <div className="meta">{KIND_LABEL[r.kind]} · sent by {r.createdBy.name} on {fmtDate(r.createdAt)}</div>
                    <div style={{ fontSize: 15, fontWeight: 500, marginTop: 4 }}>{r.title}</div>
                    {r.details && <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-2)', whiteSpace: 'pre-wrap' }}>{r.details}</p>}
                </div>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, whiteSpace: 'nowrap' }}>
                    <span className="oct" style={{ color: st.color }} />{st.label}
                </span>
            </div>
            <Progress status={r.status} />
            {r.estimate && (
                <div style={{ marginTop: 16, padding: '12px 16px', borderRadius: 'var(--r-control)', background: 'var(--bg-subtle)', border: '1px solid var(--line)' }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                        <span className="num" style={{ fontSize: 22, fontWeight: 500 }}>{fmtMoney(r.estimate.amount)}</span>
                        {r.estimate.hours !== undefined && <span className="meta">about {r.estimate.hours} hours</span>}
                    </div>
                    {r.estimate.note && <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 4 }}>{r.estimate.note}</div>}
                    {r.status === 'estimated' && isOwner && (
                        <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'flex-start' }}>
                            <ActionButton action={decideRequest} fields={{ request_id: r.id, decision: 'approve' }} label="Approve estimate" variant="primary"
                                confirm={`Approve ${fmtMoney(r.estimate.amount)} for "${r.title}"? This is your written go-ahead for the work.`} />
                            <ActionButton action={decideRequest} fields={{ request_id: r.id, decision: 'decline' }} label="Decline" variant="ghost" />
                        </div>
                    )}
                    {r.status === 'estimated' && !isOwner && <div className="meta" style={{ marginTop: 8 }}>Your company owner approves or declines estimates.</div>}
                </div>
            )}
        </DSCard>
    );
}

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
    const { new: preset } = await searchParams;
    const [me, { requests }] = await Promise.all([companyApi<Me>('/me'), companyApi<{ requests: ChangeRequest[] }>('/requests')]);
    const role = me.admin.role;
    const kinds = role === 'owner' ? ['change', 'problem', 'seats', 'plan'] : ['change', 'problem'];

    return (
        <div className="page page-fade">
            <DSPageHeader title="Requests to Shadow" subtitle="Ask for a change or report a problem. Paid work starts only after you approve an estimate." />
            <div className="grid-main">
                <div style={{ display: 'grid', gap: 12 }}>
                    {requests.length === 0 && <div className="next-step"><span className="oct" />No requests yet.</div>}
                    {requests.map(r => <RequestCard key={r.id} r={r} isOwner={role === 'owner'} />)}
                </div>
                {role !== 'viewer' && (
                    <DSCard padding={20}>
                        <h2 className="section-title">New request</h2>
                        <div style={{ marginTop: 12 }}>
                            <ActionForm action={sendRequest} submitLabel="Send to Shadow" pendingLabel="Sending" resetOnSuccess>
                                <label htmlFor="kind" className="field-label">Type</label>
                                <select id="kind" name="kind" defaultValue={kinds.includes(preset ?? '') ? preset : 'change'} className="field-input">
                                    {kinds.map(k => <option key={k} value={k}>{KIND_LABEL[k as ChangeRequest['kind']]}</option>)}
                                </select>
                                <label htmlFor="title" className="field-label" style={{ marginTop: 12 }}>What do you need</label>
                                <input id="title" name="title" required minLength={3} maxLength={140} className="field-input" placeholder="For example: let drivers log overtime" />
                                <label htmlFor="details" className="field-label" style={{ marginTop: 12 }}>Details</label>
                                <textarea id="details" name="details" maxLength={4000} className="field-input" placeholder="Who uses it, what should happen, any deadline" />
                            </ActionForm>
                        </div>
                    </DSCard>
                )}
            </div>
        </div>
    );
}
