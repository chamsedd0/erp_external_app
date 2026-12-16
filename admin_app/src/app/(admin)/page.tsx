import Link from 'next/link';
import { Plus, ChevronRight } from 'lucide-react';
import { api } from '@/lib/api';
import type { Tenant } from '@/lib/types';
import { currentStep, setupSteps, type CertificationOutcome } from '@/lib/setup-steps';
import { DSCard, DSCardHeader, DSStatCard } from '@/components/ui/primitives';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Overview' };

const RENEWAL_WINDOW_DAYS = 14;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const monthly = (t: Tenant) => t.billing_monthly_amount ?? t.monthly_amount ?? 0;
const daysUntil = (iso: string) => Math.round((new Date(iso).getTime() - Date.now()) / 86400000);

interface AttentionItem {
    slug: string;
    name: string;
    reason: string;
    action: string;
    tone: string;
    rank: number;
}

/** What the operator should act on today, most urgent first. */
function buildAttention(tenants: Tenant[], certStatus: Record<string, CertificationOutcome>): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const t of tenants) {
        const base = { slug: t.slug, name: t.name.trim() };
        const s = t.subscription_status;
        // Setup first, with the same wording as the client page's checklist.
        const setup = s === 'cancelled' ? null : currentStep(setupSteps({
            tenant: t, certStatus: certStatus[t.slug] ?? null, appUsers: t.registered_app_users ?? 0,
        }));
        if (setup) {
            items.push({ ...base, reason: `${setup.title}: ${setup.text}`, action: setup.action?.label ?? 'Open', tone: setup.failed ? 'var(--neg)' : 'var(--warn)', rank: 2 });
        }
        if (s === 'overdue') {
            const late = t.subscription_renewal ? Math.abs(daysUntil(t.subscription_renewal)) : 0;
            items.push({ ...base, reason: `Payment ${late} days late, ${money(monthly(t))} a month`, action: 'Follow up', tone: 'var(--neg)', rank: 0 });
        } else if (s === 'suspended') {
            items.push({ ...base, reason: 'Employees are locked out until payment', action: 'Review', tone: 'var(--warn)', rank: 1 });
        } else if (t.subscription_renewal && (s === 'active' || s === 'trial')) {
            const d = daysUntil(t.subscription_renewal);
            if (d < 0) {
                const what = s === 'trial' ? `Trial ended ${-d} days ago` : `Renewal date passed ${-d} days ago, not marked paid`;
                items.push({ ...base, reason: what, action: s === 'trial' ? 'Convert or extend' : 'Mark paid or overdue', tone: 'var(--warn)', rank: 1 });
            } else if (d <= RENEWAL_WINDOW_DAYS) {
                const what = s === 'trial' ? 'Trial ends' : 'Renews';
                items.push({ ...base, reason: `${what} in ${d} ${d === 1 ? 'day' : 'days'}`, action: s === 'trial' ? 'Convert' : 'Send invoice', tone: 'var(--accent)', rank: 3 });
            }
        }
        if (!t.enabled && s !== 'cancelled') {
            items.push({ ...base, reason: 'App access is switched off for this client', action: 'Check', tone: 'var(--warn)', rank: 1 });
        }
    }
    return items.sort((a, b) => a.rank - b.rank);
}

export default async function OverviewPage() {
    const [stats, tenants] = await Promise.all([
        api.getPlatformStats().catch(() => null),
        api.listTenants().catch(() => [] as Tenant[]),
    ]);

    const live = tenants.filter((t) => t.subscription_status !== 'cancelled');
    // Same rule as the backend's monthly_revenue: active and overdue clients are billed.
    const billed = tenants.filter((t) => isBilled(t.subscription_status));
    const unpaid = billed.filter((t) => t.subscription_status === 'overdue').length;
    const appUsers = tenants.reduce((sum, t) => sum + (t.registered_app_users ?? 0), 0);
    const pipeline = live.filter((t) => !isBilled(t.subscription_status)).reduce((s, t) => s + monthly(t), 0);
    // Go-live results only matter for clients without a company code yet (few).
    const notActivated = tenants.filter(t => !t.subscription_number && t.subscription_status !== 'cancelled');
    const certStatus: Record<string, CertificationOutcome> = Object.fromEntries(await Promise.all(
        notActivated.map(async t => [t.slug, await api.getLatestCertification(t.slug).then(r => r.run?.status ?? null).catch(() => null)] as const),
    ));
    const attention = buildAttention(tenants, certStatus);
    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    return (
        <div className="page page-fade">
            <div className="page-head">
                <div>
                    <h1 className="page-title">Overview</h1>
                    <div className="page-sub">{today}</div>
                </div>
                <Link href="/clients/new" className="btn btn-primary">
                    <Plus size={16} strokeWidth={1.5} />
                    Add client
                </Link>
            </div>

            {!stats && (
                <div style={{ marginBottom: 16, padding: '12px 16px', borderRadius: 'var(--r-control)', background: 'var(--warn-soft)', border: '1px solid var(--warn-line)', color: 'var(--warn)', fontSize: 13 }}>
                    The Shadow server did not answer, so these figures may be incomplete. Check the API address and admin secret.
                </div>
            )}

            <div className="grid-stats" style={{ marginBottom: 16 }}>
                <DSStatCard label="Monthly revenue" value={stats ? money(stats.monthly_revenue) : '—'} subtitle={`from ${billed.length} billed ${billed.length === 1 ? 'client' : 'clients'}${unpaid > 0 ? `, ${unpaid} unpaid` : ''}`} />
                <DSStatCard label="Clients" value={live.length} subtitle={stats ? `${stats.trial} on trial, ${stats.overdue} overdue` : undefined} />
                <DSStatCard label="Employees on the app" value={appUsers.toLocaleString('en-US')} subtitle="registered across all clients" />
                <DSStatCard label="Phones connected" value={stats?.total_push_tokens ?? '—'} subtitle="receiving push notifications" />
            </div>

            <div className="grid-main">
                <RevenueByClient tenants={live} pipeline={pipeline} />
                <AttentionCard items={attention} />
            </div>
        </div>
    );
}

function isBilled(status: string): boolean {
    return status === 'active' || status === 'overdue';
}

function RevenueByClient({ tenants, pipeline }: { tenants: Tenant[]; pipeline: number }) {
    const rows = [...tenants].sort((a, b) => monthly(b) - monthly(a)).slice(0, 8);
    const max = Math.max(1, ...rows.map(monthly));

    return (
        <DSCard>
            <DSCardHeader
                title="Revenue by client"
                subtitle={pipeline > 0 ? `${money(pipeline)} a month more once trials and setups convert` : 'Monthly amount per client'}
                action={<Link href="/billing" className="link" style={{ fontSize: 13 }}>Billing</Link>}
            />
            {rows.length === 0 ? (
                <EmptyLine text="No clients yet. Add the first one to start billing." />
            ) : (
                <div style={{ padding: '4px 20px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {rows.map((t) => {
                        const billed = isBilled(t.subscription_status);
                        const late = t.subscription_status === 'overdue';
                        return (
                            <Link key={t.slug} href={`/clients/${t.slug}`} className="rev-row">
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
                                    <span style={{ color: 'var(--text)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name.trim()}</span>
                                    <span className="num" style={{ fontWeight: 500, color: billed ? 'var(--text)' : 'var(--text-3)' }}>{money(monthly(t))}</span>
                                </div>
                                <div style={{ height: 8, marginTop: 8, borderRadius: 4, background: 'var(--raised)', overflow: 'hidden' }}>
                                    <div style={{ width: `${Math.max(2, (monthly(t) / max) * 100)}%`, height: '100%', borderRadius: 4, background: late ? 'var(--neg)' : billed ? 'var(--accent)' : 'var(--line-strong)' }} />
                                </div>
                            </Link>
                        );
                    })}
                    <div style={{ display: 'flex', gap: 16, marginTop: 4 }} className="meta">
                        <Legend color="var(--accent)" label="Billed" />
                        <Legend color="var(--neg)" label="Billed, payment late" />
                        <Legend color="var(--line-strong)" label="Not billed yet (trial, setup)" />
                    </div>
                </div>
            )}
        </DSCard>
    );
}

function AttentionCard({ items }: { items: AttentionItem[] }) {
    return (
        <DSCard>
            <DSCardHeader
                title="Needs attention"
                subtitle={items.length ? `${items.length} ${items.length === 1 ? 'thing' : 'things'} to act on` : 'Nothing waiting on you'}
            />
            {items.length === 0 ? (
                <EmptyLine text={`No unpaid invoices, no unfinished setups and no renewals in the next ${RENEWAL_WINDOW_DAYS} days.`} />
            ) : (
                <div style={{ borderTop: '1px solid var(--line-soft)' }}>
                    {items.map((it, i) => (
                        <Link key={`${it.slug}-${i}`} href={`/clients/${it.slug}`} className="row-hover attention-row">
                            <span className="oct" style={{ color: it.tone, marginTop: 5 }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)' }}>{it.name}</div>
                                <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 2 }}>{it.reason}</div>
                            </div>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, color: 'var(--accent-ink)', fontWeight: 500, whiteSpace: 'nowrap' }}>
                                {it.action}
                                <ChevronRight size={16} strokeWidth={1.5} />
                            </span>
                        </Link>
                    ))}
                </div>
            )}
        </DSCard>
    );
}

function Legend({ color, label }: { color: string; label: string }) {
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 8, borderRadius: 2, background: color }} />
            {label}
        </span>
    );
}

function EmptyLine({ text }: { text: string }) {
    return <div style={{ padding: '24px 20px 28px', fontSize: 14, color: 'var(--text-3)' }}>{text}</div>;
}

