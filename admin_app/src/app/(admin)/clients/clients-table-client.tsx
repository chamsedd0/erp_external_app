'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, Building2 } from 'lucide-react';
import type { Tenant } from '@/lib/types';
import { DSStatusBadge, DSPlanBadge, Th, DSTextInput, DSSelectInput, DSRenewalBadge, STATUS_META } from '@/components/ui/primitives';
import { HealthCheck } from '@/components/health-check';

const PLAN_ORDER: Record<string, number> = { starter: 0, professional: 1, enterprise: 2 };

type SortKey = 'name' | 'plan' | 'status' | 'renewal' | 'amount';

interface Props {
    tenants: Tenant[];
}

const monthly = (t: Tenant) => t.billing_monthly_amount ?? t.monthly_amount ?? 0;
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/[-_]/g, ' ');

function compareRenewal(a: Tenant, b: Tenant) {
    // Clients without a renewal date (setup pending) always sort last
    if (!a.subscription_renewal && !b.subscription_renewal) return 0;
    if (!a.subscription_renewal) return 1;
    if (!b.subscription_renewal) return -1;
    return a.subscription_renewal.localeCompare(b.subscription_renewal);
}

export function ClientsTableClient({ tenants }: Props) {
    const router = useRouter();
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [planFilter, setPlanFilter] = useState('');
    const [sortKey, setSortKey] = useState<SortKey>('name');
    const [sortAsc, setSortAsc] = useState(true);

    const plans = useMemo(() => Array.from(new Set(tenants.map((t) => t.subscription_plan).filter(Boolean))).sort(), [tenants]);

    function toggleSort(key: SortKey) {
        if (sortKey === key) setSortAsc((a) => !a);
        else { setSortKey(key); setSortAsc(true); }
    }

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = tenants.filter((t) => {
            if (statusFilter && t.subscription_status !== statusFilter) return false;
            if (planFilter && t.subscription_plan !== planFilter) return false;
            if (!q) return true;
            return [t.name, t.slug, t.contact_email, t.subscription_number ?? ''].some((v) => v.toLowerCase().includes(q));
        });
        return [...list].sort((a, b) => {
            let cmp = 0;
            if (sortKey === 'name') cmp = a.name.trim().localeCompare(b.name.trim());
            else if (sortKey === 'plan') cmp = (PLAN_ORDER[a.subscription_plan] ?? 99) - (PLAN_ORDER[b.subscription_plan] ?? 99);
            else if (sortKey === 'status') cmp = a.subscription_status.localeCompare(b.subscription_status);
            else if (sortKey === 'renewal') cmp = compareRenewal(a, b);
            else if (sortKey === 'amount') cmp = monthly(a) - monthly(b);
            return sortAsc ? cmp : -cmp;
        });
    }, [tenants, search, statusFilter, planFilter, sortKey, sortAsc]);

    const hasFilters = Boolean(search || statusFilter || planFilter);
    const dir = sortAsc ? 'asc' : 'desc';

    return (
        <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 280px', maxWidth: 360 }}>
                    <DSTextInput
                        type="search"
                        aria-label="Search clients"
                        placeholder="Search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        leftIcon={<Search size={16} strokeWidth={1.5} />}
                    />
                </div>
                <div style={{ width: 180 }}>
                    <DSSelectInput
                        aria-label="Filter by status"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        options={[
                            { value: '', label: 'Any status' },
                            ...Object.entries(STATUS_META).map(([value, m]) => ({ value, label: m.label })),
                        ]}
                    />
                </div>
                <div style={{ width: 160 }}>
                    <DSSelectInput
                        aria-label="Filter by plan"
                        value={planFilter}
                        onChange={(e) => setPlanFilter(e.target.value)}
                        options={[{ value: '', label: 'Any plan' }, ...plans.map((p) => ({ value: p, label: titleCase(p) }))]}
                    />
                </div>
                {hasFilters && (
                    <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => { setSearch(''); setStatusFilter(''); setPlanFilter(''); }}
                    >
                        Clear filters
                    </button>
                )}
                <div className="meta num" style={{ marginLeft: 'auto' }}>
                    {filtered.length} of {tenants.length}
                </div>
            </div>

            <div className="table-card">
                {filtered.length === 0 ? (
                    <div style={{ padding: '64px 20px', textAlign: 'center' }}>
                        <Building2 size={24} strokeWidth={1.5} color="#6B7487" />
                        <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--text)', marginTop: 12 }}>
                            {tenants.length === 0 ? 'No clients yet' : 'No client matches these filters'}
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 4 }}>
                            {tenants.length === 0 ? 'Add a company and connect its Odoo to get started.' : 'Clear the filters to see every client.'}
                        </div>
                        {tenants.length === 0 && (
                            <Link href="/clients/new" className="btn btn-primary" style={{ marginTop: 16 }}>Add client</Link>
                        )}
                    </div>
                ) : (
                    <div style={{ overflowX: 'auto' }}>
                        <table className="table">
                            <thead>
                                <tr>
                                    <Th label="Company" active={sortKey === 'name'} dir={dir} onClick={() => toggleSort('name')} />
                                    <Th label="Status" active={sortKey === 'status'} dir={dir} onClick={() => toggleSort('status')} />
                                    <Th label="Plan" active={sortKey === 'plan'} dir={dir} onClick={() => toggleSort('plan')} />
                                    <Th label="Odoo link" />
                                    <Th label="Next renewal" active={sortKey === 'renewal'} dir={dir} onClick={() => toggleSort('renewal')} />
                                    <Th label="Per month" active={sortKey === 'amount'} dir={dir} onClick={() => toggleSort('amount')} align="right" />
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.map((t) => (
                                    <tr
                                        key={t.slug}
                                        className="row-hover"
                                        style={{ cursor: 'pointer' }}
                                        onClick={() => router.push(`/clients/${t.slug}`)}
                                    >
                                        <td>
                                            <Link href={`/clients/${t.slug}`} className="cell-title" onClick={(e) => e.stopPropagation()}>
                                                {t.name.trim()}
                                            </Link>
                                            <div className="meta mono" style={{ marginTop: 2 }}>
                                                {t.subscription_number ? `${t.subscription_number}  ${t.slug}` : t.slug}
                                            </div>
                                        </td>
                                        <td>
                                            <DSStatusBadge status={t.subscription_status} />
                                            {!t.enabled && <div className="meta" style={{ marginTop: 2 }}>App access off</div>}
                                        </td>
                                        <td><DSPlanBadge plan={t.subscription_plan} /></td>
                                        <td onClick={(e) => e.stopPropagation()}>
                                            {t.subscription_status === 'draft'
                                                ? <span className="meta">Not connected yet</span>
                                                : <HealthCheck slug={t.slug} />}
                                        </td>
                                        <td><DSRenewalBadge date={t.subscription_renewal} /></td>
                                        <td className="num" style={{ textAlign: 'right', color: 'var(--text)' }}>
                                            ${monthly(t).toLocaleString('en-US')}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </>
    );
}
