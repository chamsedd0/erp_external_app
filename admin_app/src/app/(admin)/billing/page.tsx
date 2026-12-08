import Link from 'next/link';
import { api } from '@/lib/api';
import type { Tenant, SubscriptionPlan } from '@/lib/types';
import { DSStatCard, DSCard, DSCardHeader, DSCardContent, DSStatusBadge, DSPlanBadge, DSRenewalBadge, Th } from '@/components/ui/primitives';
import { BillingActions } from './billing-actions';
import { PlansManager } from './plans-manager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Billing & plans' };

const DAY = 86400000;
const UPCOMING_DAYS = 14;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const amount = (t: Tenant) => t.billing_monthly_amount ?? t.monthly_amount ?? 0;
const renewalTime = (t: Tenant) => (t.subscription_renewal ? new Date(t.subscription_renewal).getTime() : Number.NaN);

export default async function BillingPage() {
    const [tenants, plans] = await Promise.all([
        api.listTenants().catch(() => [] as Tenant[]),
        api.listPlans().catch(() => [] as SubscriptionPlan[]),
    ]);

    const planMap = new Map(plans.map((p) => [p.id, p]));
    const now = Date.now();

    const billed = tenants.filter((t) => ['active', 'overdue'].includes(t.subscription_status));
    const overdue = tenants.filter((t) => t.subscription_status === 'overdue');
    const mrr = billed.reduce((s, t) => s + amount(t), 0);
    const overdueAmount = overdue.reduce((s, t) => s + amount(t), 0);

    const inWindow = (t: Tenant, days: number) => {
        const r = renewalTime(t);
        return r >= now && r <= now + days * DAY && t.subscription_status !== 'cancelled';
    };
    const dueThisWeek = tenants.filter((t) => inWindow(t, 7));
    const upcoming = tenants.filter((t) => inWindow(t, UPCOMING_DAYS)).sort((a, b) => renewalTime(a) - renewalTime(b));
    const allSubs = tenants
        .filter((t) => t.subscription_status !== 'cancelled')
        .sort((a, b) => (renewalTime(a) || Infinity) - (renewalTime(b) || Infinity));

    return (
        <div className="page page-fade">
            <div className="page-head">
                <div>
                    <h1 className="page-title">Billing & plans</h1>
                    <div className="page-sub">What each client pays, what is due, and the plans you sell</div>
                </div>
            </div>

            <div className="grid-stats" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', marginBottom: 16 }}>
                <DSStatCard label="Monthly revenue" value={money(mrr)} subtitle={`${billed.length} billed ${billed.length === 1 ? 'client' : 'clients'}`} />
                <DSStatCard
                    label="Overdue"
                    value={money(overdueAmount)}
                    subtitle={overdue.length ? `${overdue.length} ${overdue.length === 1 ? 'client has' : 'clients have'} not paid` : 'Everyone has paid'}
                    valueColor={overdueAmount > 0 ? 'var(--neg)' : undefined}
                />
                <DSStatCard label="Due in the next 7 days" value={money(dueThisWeek.reduce((s, t) => s + amount(t), 0))} subtitle={`${dueThisWeek.length} ${dueThisWeek.length === 1 ? 'renewal' : 'renewals'}`} />
            </div>

            <div className="grid-2" style={{ marginBottom: 24, alignItems: 'start' }}>
                <DSCard>
                    <DSCardHeader title="Unpaid" subtitle={overdue.length ? 'Send the invoice again or suspend access' : 'No client is behind on payment'} />
                    {overdue.length > 0 && (
                        <div style={{ borderTop: '1px solid var(--line-soft)' }}>
                            {overdue.map((t) => {
                                const days = Math.max(0, Math.round((now - renewalTime(t)) / DAY));
                                return (
                                    <div key={t.slug} style={{ padding: '16px 20px', borderBottom: '1px solid var(--line-soft)' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                                            <div style={{ minWidth: 0 }}>
                                                <Link href={`/clients/${t.slug}`} className="cell-title">{t.name.trim()}</Link>
                                                <div className="meta" style={{ marginTop: 2 }}>{t.contact_name}, {t.contact_email}</div>
                                            </div>
                                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                <div className="num" style={{ fontSize: 15, color: 'var(--neg)' }}>{money(amount(t))}</div>
                                                <div className="meta" style={{ color: 'var(--neg)' }}>{days} days late</div>
                                            </div>
                                        </div>
                                        <BillingActions slug={t.slug} />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </DSCard>

                <DSCard>
                    <DSCardHeader title="Renewing soon" subtitle={`Next ${UPCOMING_DAYS} days`} />
                    {upcoming.length === 0 ? (
                        <DSCardContent><div style={{ fontSize: 14, color: 'var(--text-3)' }}>No renewals in the next {UPCOMING_DAYS} days</div></DSCardContent>
                    ) : (
                        <div style={{ borderTop: '1px solid var(--line-soft)' }}>
                            {upcoming.map((t) => (
                                <Link key={t.slug} href={`/clients/${t.slug}`} className="row-hover attention-row" style={{ alignItems: 'center' }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div className="cell-title">{t.name.trim()}</div>
                                        <div style={{ marginTop: 2 }}><DSRenewalBadge date={t.subscription_renewal} /></div>
                                    </div>
                                    <span className="num" style={{ color: 'var(--text)' }}>{money(amount(t))}</span>
                                </Link>
                            ))}
                        </div>
                    )}
                </DSCard>
            </div>

            <div className="table-card" style={{ marginBottom: 24 }}>
                <div style={{ padding: '20px 20px 12px' }}>
                    <h2 className="section-title">All subscriptions</h2>
                    <div className="meta" style={{ marginTop: 2 }}>Soonest renewal first</div>
                </div>
                <div style={{ overflowX: 'auto' }}>
                    <table className="table">
                        <thead>
                            <tr>
                                <Th label="Company" />
                                <Th label="Status" />
                                <Th label="Plan" />
                                <Th label="Employees" align="right" />
                                <Th label="Phones" align="right" />
                                <Th label="Next renewal" />
                                <Th label="Per month" align="right" />
                            </tr>
                        </thead>
                        <tbody>
                            {allSubs.map((t) => {
                                const plan = planMap.get(t.subscription_plan);
                                const perEmployee = plan?.pricing_model === 'per_employee';
                                return (
                                    <tr key={t.slug} className="row-hover">
                                        <td>
                                            <Link href={`/clients/${t.slug}`} className="cell-title">{t.name.trim()}</Link>
                                            <div className="meta" style={{ marginTop: 2 }}>{t.contact_email}</div>
                                        </td>
                                        <td><DSStatusBadge status={t.subscription_status} /></td>
                                        <td><DSPlanBadge plan={plan?.name ?? t.subscription_plan} /></td>
                                        <td className="num" style={{ textAlign: 'right' }}>{t.registered_app_users ?? 0}</td>
                                        <td className="num" style={{ textAlign: 'right', color: 'var(--text-2)' }}>{t.active_devices ?? 0}</td>
                                        <td><DSRenewalBadge date={t.subscription_renewal} /></td>
                                        <td style={{ textAlign: 'right' }}>
                                            <div className="num" style={{ color: 'var(--text)' }}>{money(amount(t))}</div>
                                            {perEmployee && (
                                                <div className="meta">
                                                    {t.billing_source === 'manual_override' ? 'manual price' : `$${plan?.price_per_employee} per employee`}
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            <DSCard>
                <DSCardHeader title="Plans you sell" subtitle="Employee limits, prices per billing period and support level. Changes apply to new invoices." />
                <DSCardContent>
                    <PlansManager plans={plans} />
                </DSCardContent>
            </DSCard>
        </div>
    );
}
