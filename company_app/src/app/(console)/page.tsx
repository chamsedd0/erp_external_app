import Link from 'next/link';
import { companyApi } from '@/lib/api';
import type { Me, Overview } from '@/lib/types';
import { DSCard, DSPageHeader, DSStatusBadge, DSStatCard, MonoChip } from '@/components/ui/primitives';
import { daysFromNow, fmtDate } from '@/components/brand';

export const metadata = { title: 'Home' };

function NextSteps({ overview, me }: { overview: Overview; me: Me }) {
    const steps: Array<{ tone: 'accent' | 'warn' | 'neg'; text: React.ReactNode }> = [];
    if (overview.awaiting_your_approval > 0 && me.admin.role === 'owner') {
        steps.push({ tone: 'accent', text: <><Link className="link" href="/requests">{overview.awaiting_your_approval} estimate{overview.awaiting_your_approval > 1 ? 's' : ''}</Link> from Shadow waiting for your approval</> });
    }
    const { used, limit } = overview.seats;
    if (limit > 0 && used >= limit) {
        steps.push({ tone: 'neg', text: <>All {limit} seats are in use. New employees cannot activate the app until you <Link className="link" href="/requests">ask for more seats</Link></> });
    } else if (limit > 0 && used / limit >= 0.85) {
        steps.push({ tone: 'warn', text: <>{limit - used} seats left on your plan</> });
    }
    const days = daysFromNow(overview.renewal);
    if (days !== null && days <= 14) {
        steps.push({ tone: days < 0 ? 'neg' : 'warn', text: days < 0 ? <>Renewal was due {fmtDate(overview.renewal)}, {-days} days ago</> : <>Plan renews {fmtDate(overview.renewal)}, in {days} days</> });
    }
    if (overview.activated_employees === 0) {
        steps.push({ tone: 'accent', text: <>No one is on the app yet. <Link className="link" href="/employees">Invite your first employees</Link></> });
    }
    if (steps.length === 0) {
        return <div className="next-step next-step-accent"><span className="oct" />Nothing needs you right now.</div>;
    }
    return (
        <div style={{ display: 'grid', gap: 8 }}>
            {steps.map((s, i) => <div key={i} className={`next-step next-step-${s.tone}`}><span className="oct" /><span>{s.text}</span></div>)}
        </div>
    );
}

export default async function HomePage() {
    const [me, overview] = await Promise.all([companyApi<Me>('/me'), companyApi<Overview>('/overview')]);
    const { used, limit } = overview.seats;
    const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;

    return (
        <div className="page page-fade">
            <DSPageHeader
                title={`Hello, ${me.admin.name.split(' ')[0]}`}
                subtitle={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>{overview.company.name} {overview.company.code && <MonoChip>{overview.company.code}</MonoChip>} <DSStatusBadge status={overview.company.status} /></span>}
            />

            <NextSteps overview={overview} me={me} />

            <div className="grid-stats" style={{ marginTop: 24 }}>
                <DSCard padding={20}>
                    <div style={{ fontSize: 13, color: 'var(--text-2)' }}>Seats used</div>
                    <div className="num display" style={{ fontSize: 30, lineHeight: '36px', fontWeight: 500, marginTop: 8 }}>
                        {used}<span style={{ fontSize: 15, color: 'var(--text-3)' }}>{limit > 0 ? ` of ${limit}` : ''}</span>
                    </div>
                    {limit > 0 && <div className="seat-track" style={{ marginTop: 12 }}><div className="seat-fill" style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--neg)' : pct >= 85 ? 'var(--warn)' : 'var(--accent)' }} /></div>}
                </DSCard>
                <DSStatCard label="Employees on the app" value={overview.activated_employees} subtitle="activated with a PIN" />
                <DSStatCard label="Phones for check-in" value={overview.phones_for_checkin} subtitle="bound to one employee each" />
                <DSStatCard label="Open requests" value={overview.open_requests} subtitle={overview.awaiting_your_approval ? `${overview.awaiting_your_approval} waiting for approval` : 'with Shadow'} />
            </div>

            <div className="grid-2" style={{ marginTop: 16 }}>
                <DSCard padding={20}>
                    <h2 className="section-title">What you can do here</h2>
                    <ul style={{ margin: '12px 0 0', paddingLeft: 18, color: 'var(--text-2)', fontSize: 14, lineHeight: '24px' }}>
                        <li><Link className="link" href="/employees">Invite employees</Link> and remove access when someone leaves</li>
                        <li><Link className="link" href="/phones">Release a lost phone</Link> so an employee can check in from a new one</li>
                        <li><Link className="link" href="/checkin">Set check-in rules</Link>: on-site radius and Face ID or fingerprint</li>
                        <li><Link className="link" href="/requests">Ask Shadow for a change</Link> and approve the estimate</li>
                    </ul>
                </DSCard>
                <DSCard padding={20}>
                    <h2 className="section-title">What stays in Odoo</h2>
                    <p style={{ margin: '12px 0 0', color: 'var(--text-2)', fontSize: 14, lineHeight: '22px' }}>
                        Approving time off, expenses and timesheets still happens in your Odoo, as today. Employees, departments and work addresses come from Odoo too: add a new hire there first, then invite them here.
                    </p>
                </DSCard>
            </div>
        </div>
    );
}
