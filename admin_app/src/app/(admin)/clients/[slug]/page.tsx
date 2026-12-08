import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Pencil } from 'lucide-react';
import { api } from '@/lib/api';
import type { Tenant } from '@/lib/types';
import { DSStatusBadge, DSPlanBadge, MiniStat } from '@/components/ui/primitives';
import { statusMeta } from '@/lib/status';
import { ClientDetailTabs } from './client-detail-tabs';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    return { title: slug };
}

const fmtDate = (d: string) =>
    new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** One sentence telling the operator what this client needs next, or null. */
function nextStep(t: Tenant): { text: string; tone: 'neg' | 'warn' | 'accent' } | null {
    switch (t.subscription_status) {
        case 'draft':
            return { text: 'Add the Odoo address, database and API user in Edit, then activate the client from Billing.', tone: 'accent' };
        case 'trial':
            if (t.subscription_renewal && new Date(t.subscription_renewal).getTime() < Date.now()) {
                return { text: `The trial ended on ${fmtDate(t.subscription_renewal)} and nothing changes on its own. Set it to Active once paid, or extend the date in Edit details.`, tone: 'warn' };
            }
            return { text: 'On trial. Send a quotation from Billing before the trial ends to convert it.', tone: 'accent' };
        case 'overdue':
            return { text: 'The renewal is unpaid. Send the invoice again from Billing, or suspend access from Danger zone.', tone: 'neg' };
        case 'suspended':
            return { text: 'Employees cannot use the app. Set the status back to Active from Billing once paid.', tone: 'warn' };
        default:
            return t.enabled ? null : { text: 'App access is switched off. Turn it back on from Danger zone.', tone: 'warn' };
    }
}

export default async function ClientDetailPage({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;

    const [tenant, stats] = await Promise.all([
        api.getTenant(slug).catch(() => null),
        api.getTenantStats(slug).catch(() => null),
    ]);

    if (!tenant) notFound();

    const step = nextStep(tenant);
    const amount = stats?.billing_monthly_amount ?? tenant.billing_monthly_amount ?? tenant.monthly_amount;

    return (
        <div className="page page-fade">
            <Link href="/clients" className="back-link">
                <ChevronLeft size={16} strokeWidth={1.5} />
                Clients
            </Link>

            <div className="page-head" style={{ marginBottom: 16 }}>
                <div style={{ minWidth: 0 }}>
                    <h1 className="page-title">{tenant.name.trim()}</h1>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 8, flexWrap: 'wrap' }}>
                        <DSStatusBadge status={tenant.subscription_status} />
                        <DSPlanBadge plan={tenant.subscription_plan} />
                        <span className="meta mono">{tenant.subscription_number ?? tenant.slug}</span>
                        <span className="meta">Client since {fmtDate(tenant.created_at)}</span>
                    </div>
                </div>
                <Link href={`/clients/${slug}/edit`} className="btn btn-secondary">
                    <Pencil size={16} strokeWidth={1.5} />
                    Edit details
                </Link>
            </div>

            {step && (
                <div className={`next-step next-step-${step.tone}`}>
                    <span className="oct" />
                    <span><b style={{ fontWeight: 500 }}>Next step.</b> {step.text}</span>
                </div>
            )}

            <div className="grid-stats" style={{ margin: '16px 0 24px' }}>
                <MiniStat
                    label="Employees on the app"
                    value={stats?.registered_app_users ?? '—'}
                    subtitle={tenant.max_employees ? `of ${tenant.max_employees} seats in the plan` : undefined}
                />
                <MiniStat
                    label="Phones connected"
                    value={stats?.active_devices ?? '—'}
                    subtitle={stats?.unassigned_devices ? `${stats.unassigned_devices} not linked to an employee` : 'for push notifications'}
                />
                <MiniStat
                    label="Notifications sent"
                    value={(stats?.notifications_total ?? 0).toLocaleString('en-US')}
                    subtitle={stats ? `${stats.notifications_unread} not opened yet` : undefined}
                />
                {tenant.subscription_status === 'draft' ? (
                    <MiniStat label="Billing" value="Not started" subtitle={statusMeta('draft').meaning} />
                ) : (
                    <MiniStat
                        label="Next renewal"
                        value={tenant.subscription_renewal ? fmtDate(tenant.subscription_renewal) : '—'}
                        subtitle={`$${amount.toLocaleString('en-US')} a month`}
                    />
                )}
            </div>

            <ClientDetailTabs tenant={tenant} stats={stats} />
        </div>
    );
}
