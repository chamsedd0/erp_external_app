import Link from 'next/link';
import { companyApi } from '@/lib/api';
import { canSeeBilling, type Billing, type Me } from '@/lib/types';
import { DSCard, DSPageHeader, DSStatusBadge, DetailRow, MiniStat } from '@/components/ui/primitives';
import { fmtDate, fmtMoney } from '@/components/brand';

export const metadata = { title: 'Plan and billing' };

const FREQUENCY: Record<string, string> = { monthly: 'Monthly', quarterly: 'Every 3 months', yearly: 'Yearly' };

export default async function BillingPage() {
    const me = await companyApi<Me>('/me');
    if (!canSeeBilling(me.admin.role)) {
        return (
            <div className="page page-fade">
                <DSPageHeader title="Plan and billing" />
                <div className="next-step"><span className="oct" />Only your company owner can see the plan and billing.</div>
            </div>
        );
    }
    const b = await companyApi<Billing>('/billing');
    const perSeat = b.billing_source === 'registered_app_users' && b.price_per_employee;

    return (
        <div className="page page-fade">
            <DSPageHeader
                title="Plan and billing"
                subtitle="What you pay Shadow, and when"
                action={me.admin.role === 'owner' ? <Link href="/requests?new=seats" className="btn btn-secondary">Ask for more seats or another plan</Link> : undefined}
            />

            <div className="grid-stats">
                <MiniStat label="Plan" value={b.plan.name} subtitle={b.plan.support ? `Support: ${b.plan.support}` : undefined} />
                <MiniStat label="Per month" value={fmtMoney(b.monthly_amount)} subtitle={perSeat ? `${b.seats_used} employees × ${fmtMoney(b.price_per_employee!)}` : 'fixed price'} />
                <MiniStat label="Seats used" value={b.plan.seat_limit > 0 ? `${b.seats_used} of ${b.plan.seat_limit}` : String(b.seats_used)} />
                <MiniStat label="Next renewal" value={fmtDate(b.renewal)} subtitle={FREQUENCY[b.frequency] ?? b.frequency} />
            </div>

            <div className="grid-2" style={{ marginTop: 16 }}>
                <DSCard padding={20}>
                    <h2 className="section-title">Subscription</h2>
                    <div style={{ marginTop: 8 }}>
                        <DetailRow label="Status" value={<DSStatusBadge status={b.status} />} />
                        <DetailRow label="Started" value={fmtDate(b.started)} />
                        <DetailRow label="Billed" value={FREQUENCY[b.frequency] ?? b.frequency} />
                        <DetailRow label="How the price is set" value={perSeat ? 'Per employee on the app' : 'Fixed monthly price'} last />
                    </div>
                </DSCard>
                <DSCard padding={20}>
                    <h2 className="section-title">Invoices and quotations</h2>
                    <p style={{ margin: '12px 0 0', color: 'var(--text-2)', fontSize: 14, lineHeight: '22px' }}>
                        Shadow emails quotations and invoices to your company contact. Payment happens outside this console. To change seats or plan, send a request: Shadow replies with the new price before anything changes.
                    </p>
                </DSCard>
            </div>
        </div>
    );
}
