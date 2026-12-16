import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Pencil } from 'lucide-react';
import { api } from '@/lib/api';
import type { CertificationRun, Tenant } from '@/lib/types';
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

interface NextStep {
    text: string;
    tone: 'neg' | 'warn' | 'accent';
    link?: { href: string; label: string };
}

/**
 * Setup comes first: until a client has a company code, nobody can sign in
 * to the app, whatever its subscription status says.
 */
function setupStep(t: Tenant, cert: CertificationRun | null): NextStep | null {
    if (!t.odoo_url || !t.odoo_db || t.has_odoo_login === false) {
        return { text: 'Add the Odoo address, database and login.', tone: 'accent', link: { href: `/clients/${t.slug}/edit`, label: 'Edit details' } };
    }
    if (t.subscription_number) return null;
    if (!cert) {
        return {
            text: 'Employees cannot sign in yet because this client has no company code. First run the Go-live test with one employee picked from their Odoo (no barcode or PIN needed).',
            tone: 'accent',
            link: { href: '?tab=certification', label: 'Open Go-live test' },
        };
    }
    if (cert.status === 'fail') {
        return { text: 'The last Go-live test failed. Open it to see what to fix in Odoo, then run it again.', tone: 'warn', link: { href: '?tab=certification', label: 'Open Go-live test' } };
    }
    return {
        text: 'The Go-live test passed. Activate the client to create the company code employees sign in with.',
        tone: 'accent',
        link: { href: '?tab=billing', label: 'Activate in Billing' },
    };
}

/** One sentence telling the operator what this client needs next, or null. */
function nextStep(t: Tenant, cert: CertificationRun | null): NextStep | null {
    const setup = setupStep(t, cert);
    if (setup) return setup;
    switch (t.subscription_status) {
        case 'trial':
            if (t.subscription_renewal && new Date(t.subscription_renewal).getTime() < Date.now()) {
                return { text: `The trial ended on ${fmtDate(t.subscription_renewal)} and nothing changes on its own. Set it to Active once paid, or extend the date in Edit details.`, tone: 'warn' };
            }
            return { text: `On trial. Employees enter company code ${t.subscription_number} in the app and sign in with their work email. Send a quotation from Billing before the trial ends to convert it.`, tone: 'accent' };
        case 'overdue':
            return { text: 'The renewal is unpaid. Send the invoice again from Billing, or suspend access from Danger zone.', tone: 'neg' };
        case 'suspended':
            return { text: 'Employees cannot use the app. Set the status back to Active from Billing once paid.', tone: 'warn' };
        default:
            return t.enabled ? null : { text: 'App access is switched off. Turn it back on from Danger zone.', tone: 'warn' };
    }
}

export default async function ClientDetailPage({
    params,
    searchParams,
}: {
    params: Promise<{ slug: string }>;
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
    const [{ slug }, query] = await Promise.all([params, searchParams]);
    const initialTab = typeof query.tab === 'string' ? query.tab : undefined;

    const [tenant, stats, certification] = await Promise.all([
        api.getTenant(slug).catch(() => null),
        api.getTenantStats(slug).catch(() => null),
        api.getLatestCertification(slug).then(r => r.run).catch(() => null),
    ]);

    if (!tenant) notFound();

    const step = nextStep(tenant, certification);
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
                    <span>
                        <b style={{ fontWeight: 500 }}>Next step.</b> {step.text}
                        {step.link && <> <Link href={step.link.href} className="link">{step.link.label}</Link></>}
                    </span>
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

            {/* key: a "Next step" link changes ?tab=, so the tabs remount on that tab */}
            <ClientDetailTabs key={initialTab ?? 'overview'} tenant={tenant} stats={stats} initialTab={initialTab} />
        </div>
    );
}
