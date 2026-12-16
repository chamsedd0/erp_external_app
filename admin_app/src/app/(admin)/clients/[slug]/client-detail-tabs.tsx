'use client';

import { useState, useTransition, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import type { Tenant, TenantStats, DeviceEntry, NotificationEntry, ErrorLogEntry, ActivationEntry, InviteResult, TenantDiagnostics, CertificationEmployeeInput, CertificationMode, CertificationRun, CertificationScenarioResult, OdooCompany } from '@/lib/types';
import {
    DSTabs,
    DSCard,
    DSCardHeader,
    DSCardContent,
    DSStatusBadge,
    DSPlanBadge,
    MonoChip,
    Btn,
    DSDialog,
    Th,
    DetailRow,
    DSRenewalBadge,
    DSField,
    DSTextInput,
    DSSelectInput,
} from '@/components/ui/primitives';
import { HealthCheck } from '@/components/health-check';
import { AttendanceTab } from '@/components/attendance-tab';
import { CompanyConsoleTab } from '@/components/company-console-tab';
import { OdooEmployeePicker } from '@/components/odoo-employee-picker';
import { GoLiveCompanies } from '@/components/go-live-companies';
import { deleteTenantAction, toggleEnabledAction, updateStatusAction, clearErrorsAction, activateTenantAction } from '@/lib/actions';
import {
    LayoutGrid,
    CreditCard,
    Smartphone,
    Bell,
    ShieldAlert,
    CheckCircle2,
    XCircle,
    Info,
    PauseCircle,
    Trash2,
    ExternalLink,
    Hash,
    AlertTriangle,
    Send,
    Fingerprint,
    Zap,
    UserPlus,
    Activity,
    RefreshCw,
    ClipboardCheck,
    ShieldCheck,
    Plus,
    Minus,
    MapPin,
    Users,
} from 'lucide-react';

interface Props {
    tenant: Tenant;
    stats: TenantStats | null;
    /** Tab to open first, e.g. from a "Next step" link (?tab=certification). */
    initialTab?: string;
}

const TAB_ICON = { size: 16, strokeWidth: 1.5 };
const TAB_ITEMS = [
    { value: 'overview',      label: 'Overview',        icon: <LayoutGrid {...TAB_ICON} /> },
    { value: 'billing',       label: 'Billing',         icon: <CreditCard {...TAB_ICON} /> },
    { value: 'devices',       label: 'Phones',          icon: <Smartphone {...TAB_ICON} /> },
    { value: 'attendance',    label: 'Mobile check-in', icon: <MapPin {...TAB_ICON} /> },
    { value: 'company',       label: 'Company console', icon: <Users {...TAB_ICON} /> },
    { value: 'notifications', label: 'Notifications',   icon: <Bell {...TAB_ICON} /> },
    { value: 'certification', label: 'Go-live test',    icon: <ClipboardCheck {...TAB_ICON} /> },
    { value: 'diagnostics',   label: 'Diagnostics',     icon: <Activity {...TAB_ICON} /> },
    { value: 'errors',        label: 'Error log',       icon: <AlertTriangle {...TAB_ICON} /> },
    { value: 'danger',        label: 'Danger zone',     icon: <ShieldAlert {...TAB_ICON} /> },
];

export function ClientDetailTabs({ tenant, stats, initialTab }: Props) {
    const router = useRouter();
    const [tab, setTab] = useState(() => TAB_ITEMS.some(t => t.value === initialTab) ? initialTab! : 'overview');
    const [isPending, startTransition] = useTransition();
    const [statusMsg, setStatusMsg] = useState('');
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [confirmDisable, setConfirmDisable] = useState(false);

    function doAction(fn: () => Promise<void>) {
        startTransition(async () => {
            try {
                await fn();
                setStatusMsg('');
                router.refresh();
            } catch (err: unknown) {
                setStatusMsg(err instanceof Error ? err.message : 'Action failed');
            }
        });
    }

    const fmtDate = (d?: string | null) => {
        const date = d ? new Date(d) : null;
        if (!date || Number.isNaN(date.getTime())) return '—';
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    return (
        <>
            <DSTabs value={tab} onChange={setTab} items={TAB_ITEMS} />

            <div style={{ marginTop: 16 }}>
                {/* ── Overview ─────────────────────────────────────────────────── */}
                {tab === 'overview' && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
                        {/* Connection */}
                        <DSCard>
                            <DSCardHeader
                                title="Connection"
                                subtitle="Odoo XML-RPC endpoint"
                                action={<HealthCheck slug={tenant.slug} manual />}
                            />
                            <DSCardContent>
                                <DetailRow label="URL" value={
                                    <a href={tenant.odoo_url} target="_blank" rel="noopener noreferrer"
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, color: 'var(--accent)' }}>
                                        {tenant.odoo_url.replace(/^https?:\/\//, '').slice(0, 40)}
                                        <ExternalLink size={11} />
                                    </a>
                                } />
                                <DetailRow label="Database" value={<MonoChip size={12}>{tenant.odoo_db}</MonoChip>} />
                                <DetailRow label="Odoo login" value={<span style={{ fontSize: 13, color: tenant.has_odoo_login === false ? 'var(--neg)' : 'var(--text-2)' }}>{tenant.has_odoo_login === false ? 'Not saved' : 'Saved (hidden)'}</span>} />
                                <DetailRow label="HR Email"  value={<span style={{ fontSize: 13, color: 'var(--text-2)' }}>{tenant.hr_email}</span>} last />
                            </DSCardContent>
                        </DSCard>

                        {/* Contact */}
                        <DSCard>
                            <DSCardHeader title="Contact" />
                            <DSCardContent>
                                <DetailRow label="Name" value={<span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>{tenant.contact_name}</span>} />
                                <DetailRow label="Email" value={
                                    <a href={`mailto:${tenant.contact_email}`} style={{ fontSize: 13, color: 'var(--accent)' }}>
                                        {tenant.contact_email}
                                    </a>
                                } />
                                <DetailRow label="Phone" value={<span style={{ fontSize: 13, color: 'var(--text-2)' }}>{tenant.contact_phone ?? '—'}</span>} last />
                            </DSCardContent>
                        </DSCard>

                        {/* Subscription */}
                        <DSCard>
                            <DSCardHeader title="Subscription" />
                            <DSCardContent>
                                {tenant.subscription_number && (
                                    <DetailRow label="Sub. number" value={
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                            <Fingerprint size={13} color="#2563EB" />
                                            <MonoChip size={13}>{tenant.subscription_number}</MonoChip>
                                        </span>
                                    } />
                                )}
                                <DetailRow label="Plan"      value={<DSPlanBadge plan={tenant.subscription_plan} />} />
                                <DetailRow label="Status"    value={<DSStatusBadge status={tenant.subscription_status} />} />
                                <DetailRow label="Frequency" value={<span style={{ fontSize: 13, color: 'var(--text-2)', textTransform: 'capitalize' }}>{tenant.billing_frequency ?? 'monthly'}</span>} />
                                <DetailRow label="Amount"    value={<span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>${(stats?.billing_monthly_amount ?? tenant.billing_monthly_amount ?? tenant.monthly_amount).toLocaleString('en-US')}/mo</span>} />
                                <DetailRow label="Started"   value={<span style={{ fontSize: 13, color: 'var(--text-2)' }}>{fmtDate(tenant.subscription_start)}</span>} />
                                <DetailRow label="Renewal"   value={<DSRenewalBadge date={tenant.subscription_renewal} />} last />
                            </DSCardContent>
                        </DSCard>

                        {/* Activity */}
                        <DSCard>
                            <DSCardHeader title="Activity" />
                            <DSCardContent>
                                <DetailRow label="Registered users"     value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{stats?.registered_app_users ?? '—'}</span>} />
                                <DetailRow label="Active devices"       value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{stats?.active_devices ?? '—'}</span>} />
                                <DetailRow label="Unassigned devices"   value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{stats?.unassigned_devices ?? 0}</span>} />
                                <DetailRow label="Total notifications"  value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{stats?.notifications_total ?? '—'}</span>} />
                                <DetailRow label="Unread"               value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{stats?.notifications_unread ?? '—'}</span>} />
                                <DetailRow label="Last sync"            value={<span suppressHydrationWarning style={{ fontSize: 13, color: 'var(--text-2)' }}>{stats?.last_sync ? new Date(stats.last_sync).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'}</span>} />
                                <DetailRow label="Created"              value={<span style={{ fontSize: 13, color: 'var(--text-2)' }}>{fmtDate(tenant.created_at)}</span>} last />
                            </DSCardContent>
                        </DSCard>

                        {tenant.notes && (
                            <DSCard style={{ gridColumn: 'span 2' }}>
                                <DSCardHeader title="Internal Notes" />
                                <DSCardContent>
                                    <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                                        {tenant.notes}
                                    </div>
                                </DSCardContent>
                            </DSCard>
                        )}
                    </div>
                )}

                {/* ── Billing ──────────────────────────────────────────────────── */}
                {tab === 'billing' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {!tenant.subscription_number && <ActivateClientCard tenant={tenant} onOpenTest={() => setTab('certification')} />}
                    <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 16 }}>
                        <DSCard>
                            <DSCardHeader title="Subscription" action={<DSStatusBadge status={tenant.subscription_status} />} />
                            <DSCardContent>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12, marginBottom: 16 }}>
                                    {[
                                        { label: 'Monthly amount', value: `$${(stats?.billing_monthly_amount ?? tenant.billing_monthly_amount ?? tenant.monthly_amount).toLocaleString('en-US')}` },
                                        { label: 'Registered users', value: String(stats?.registered_app_users ?? tenant.registered_app_users ?? 0) },
                                        { label: 'Plan', value: tenant.subscription_plan },
                                        { label: 'Started', value: tenant.subscription_start ? fmtDate(tenant.subscription_start) : '—' },
                                        { label: 'Next renewal', value: tenant.subscription_renewal ? fmtDate(tenant.subscription_renewal) : 'Pending activation' },
                                    ].map(({ label, value }) => (
                                        <div key={label} style={{ background: 'var(--bg-subtle)', borderRadius: 8, padding: 12 }}>
                                            <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', letterSpacing: 0, marginBottom: 4 }}>{label}</div>
                                            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)', textTransform: 'capitalize' }}>{value}</div>
                                        </div>
                                    ))}
                                </div>
                                <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 14 }}>
                                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', letterSpacing: 0, marginBottom: 8 }}>
                                        Quick status change
                                    </div>
                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {(['active', 'trial', 'overdue', 'suspended', 'cancelled'] as const).map((s) => {
                                            const isActive = tenant.subscription_status === s;
                                            return (
                                                <button
                                                    key={s}
                                                    disabled={isPending || isActive}
                                                    onClick={() => !isActive && doAction(() => updateStatusAction(tenant.slug, s))}
                                                    style={{
                                                        padding: '6px 12px', borderRadius: 6,
                                                        fontSize: 12, fontWeight: 500, textTransform: 'capitalize',
                                                        background: isActive ? 'var(--text)' : '#fff',
                                                        color: isActive ? '#fff' : 'var(--text-2)',
                                                        border: `1px solid ${isActive ? 'var(--text)' : 'var(--line)'}`,
                                                        cursor: isActive ? 'default' : 'pointer',
                                                        opacity: isPending && !isActive ? 0.5 : 1,
                                                        fontFamily: 'inherit',
                                                    }}
                                                >
                                                    {s}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    {statusMsg && <div style={{ fontSize: 12, color: 'var(--neg)', marginTop: 8 }}>{statusMsg}</div>}
                                </div>
                            </DSCardContent>
                        </DSCard>

                        {/* Invoice sending card */}
                        <InvoiceCard slug={tenant.slug} contactEmail={tenant.contact_email} />
                    </div>
                    </div>
                )}

                {/* ── Devices ──────────────────────────────────────────────────── */}
                {tab === 'devices' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        <ActivationInviteCard slug={tenant.slug} />
                        <DevicesTab slug={tenant.slug} statCount={stats?.active_devices ?? 0} />
                    </div>
                )}

                {/* ── Attendance (mobile check-in) ─────────────────────────────── */}
                {tab === 'attendance' && (
                    <AttendanceTab slug={tenant.slug} />
                )}

                {/* ── Company console: the client's own admins and their requests ─ */}
                {tab === 'company' && (
                    <CompanyConsoleTab slug={tenant.slug} companyCode={tenant.subscription_number} />
                )}

                {/* ── Notifications ────────────────────────────────────────────── */}
                {tab === 'notifications' && (
                    <NotificationsTab slug={tenant.slug} />
                )}

                {tab === 'certification' && (
                    <CertificationTab slug={tenant.slug} hasCompanyCode={Boolean(tenant.subscription_number)} onOpenBilling={() => setTab('billing')} />
                )}

                {tab === 'diagnostics' && (
                    <DiagnosticsTab slug={tenant.slug} />
                )}

                {/* ── Errors ───────────────────────────────────────────────────── */}
                {tab === 'errors' && (
                    <ErrorsTab slug={tenant.slug} />
                )}

                {/* ── Danger Zone ──────────────────────────────────────────────── */}
                {tab === 'danger' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                        {/* Disable/enable card */}
                        <DSCard style={{ borderColor: 'var(--warn-line)', background: 'var(--warn-soft)' }}>
                            <div style={{ padding: 20, display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                                <div style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--warn-soft)', color: 'var(--warn)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                    <PauseCircle size={18} />
                                </div>
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--warn)' }}>
                                        {tenant.enabled ? 'Disable tenant' : 'Re-enable tenant'}
                                    </div>
                                    <div style={{ fontSize: 13, color: 'var(--warn)', marginTop: 2, lineHeight: 1.5 }}>
                                        {tenant.enabled
                                            ? 'Pauses mobile sync and push notifications. Billing continues unchanged. Data is retained.'
                                            : 'Resume mobile sync and push notifications for this tenant.'}
                                    </div>
                                </div>
                                <Btn variant="outline" onClick={() => setConfirmDisable(true)}>
                                    {tenant.enabled ? 'Disable' : 'Re-enable'}
                                </Btn>
                            </div>
                        </DSCard>

                        {/* Delete card */}
                        <DSCard style={{ borderColor: 'var(--neg-line)', background: 'var(--neg-soft)' }}>
                            <div style={{ padding: 20, display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                                <div style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--neg-soft)', color: 'var(--neg)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                    <Trash2 size={18} />
                                </div>
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--neg)' }}>Delete tenant</div>
                                    <div style={{ fontSize: 13, color: 'var(--neg)', marginTop: 2, lineHeight: 1.5 }}>
                                        Draft tenants are permanently deleted. Activated tenants are cancelled and kept so their SP number remains reserved.
                                    </div>
                                </div>
                                <Btn variant="danger" leftIcon={<Trash2 size={14} />} onClick={() => setConfirmDelete(true)}>
                                    Delete
                                </Btn>
                            </div>
                        </DSCard>
                    </div>
                )}
            </div>

            {/* Disable/enable dialog */}
            <DSDialog
                open={confirmDisable}
                onClose={() => setConfirmDisable(false)}
                title={tenant.enabled ? 'Disable this tenant?' : 'Re-enable this tenant?'}
                description={
                    tenant.enabled
                        ? 'Mobile sync and push notifications will stop immediately. Billing remains unchanged.'
                        : 'Mobile sync resumes for all registered devices.'
                }
                footer={
                    <>
                        <Btn variant="secondary" onClick={() => setConfirmDisable(false)}>Cancel</Btn>
                        <Btn
                            disabled={isPending}
                            onClick={() => {
                                doAction(() => toggleEnabledAction(tenant.slug, !tenant.enabled));
                                setConfirmDisable(false);
                            }}
                        >
                            {tenant.enabled ? 'Disable' : 'Re-enable'}
                        </Btn>
                    </>
                }
            />

            {/* Delete dialog */}
            <DSDialog
                open={confirmDelete}
                onClose={() => setConfirmDelete(false)}
                title={`Delete ${tenant.name}?`}
                description={tenant.subscription_number ? `This will cancel ${tenant.slug} and preserve its SP number for history.` : `This will permanently remove ${tenant.slug} and all associated draft data. Cannot be undone.`}
                danger={`${stats?.active_devices ?? 0} device(s) · ${stats?.notifications_total ?? 0} notification(s) will be erased.`}
                footer={
                    <>
                        <Btn variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Btn>
                        <Btn
                            variant="danger"
                            disabled={isPending}
                            onClick={() => {
                                doAction(() => deleteTenantAction(tenant.slug));
                                setConfirmDelete(false);
                            }}
                        >
                            {isPending ? 'Deleting…' : tenant.subscription_number ? 'Cancel tenant' : 'Delete permanently'}
                        </Btn>
                    </>
                }
            />
        </>
    );
}

// ─── Devices tab ──────────────────────────────────────────────────────────────

function ActivationInviteCard({ slug }: { slug: string }) {
    const [employeeId, setEmployeeId] = useState('');
    const [invite, setInvite] = useState<InviteResult | null>(null);
    const [activations, setActivations] = useState<ActivationEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const loadActivations = useCallback(() => {
        fetch(`/api/admin/activations/${slug}`)
            .then((r) => r.json())
            .then((data) => setActivations(Array.isArray(data.activations) ? data.activations : []))
            .catch(() => setActivations([]));
    }, [slug]);

    useEffect(() => {
        loadActivations();
    }, [loadActivations]);

    async function createInvite() {
        const parsed = Number(employeeId);
        if (!Number.isInteger(parsed) || parsed <= 0) {
            setError('Enter a valid Odoo employee ID.');
            return;
        }
        setLoading(true);
        setError('');
        setInvite(null);
        try {
            const res = await fetch(`/api/admin/invites/${slug}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ employee_id: parsed }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to create invite');
            setInvite(data);
            setEmployeeId('');
            loadActivations();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to create invite');
        } finally {
            setLoading(false);
        }
    }

    return (
        <DSCard>
            <DSCardHeader title="Employee Activation" subtitle={`${activations.length} portal credential${activations.length === 1 ? '' : 's'}`} />
            <DSCardContent>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', marginBottom: 12 }}>
                    <DSField label="Employee ID">
                        <DSTextInput value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} placeholder="Odoo employee id" inputMode="numeric" />
                    </DSField>
                    <Btn onClick={createInvite} disabled={loading} leftIcon={<UserPlus size={14} />}>
                        {loading ? 'Creating...' : 'Create Invite'}
                    </Btn>
                </div>
                {error && <div style={{ fontSize: 13, color: 'var(--neg)', marginBottom: 10 }}>{error}</div>}
                {invite && (
                    <div style={{ padding: 12, border: '1px solid var(--accent-line)', borderRadius: 8, background: 'var(--accent-soft)', marginBottom: 12 }}>
                        <div style={{ fontSize: 12, color: 'var(--accent-ink)', marginBottom: 6 }}>Single-use invite code</div>
                        <MonoChip size={14}>{invite.invite_code}</MonoChip>
                        <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 6 }}>
                            Employee {invite.employee_id}{invite.name ? ` - ${invite.name}` : ''} - expires {new Date(invite.expires_at).toLocaleString('en-US')}
                        </div>
                    </div>
                )}
                {activations.length > 0 && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {activations.slice(0, 8).map((a) => (
                            <MonoChip key={a.employeeId} size={12}>#{a.employeeId} {a.workEmail ?? a.name ?? ''}</MonoChip>
                        ))}
                    </div>
                )}
            </DSCardContent>
        </DSCard>
    );
}

function DiagnosticsTab({ slug }: { slug: string }) {
    const [data, setData] = useState<TenantDiagnostics | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await fetch(`/api/admin/diagnostics/${slug}`);
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'Failed to load diagnostics');
            setData(json);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, [slug]);

    useEffect(() => { load(); }, [load]);

    async function refreshSchema(model?: string) {
        setRefreshing(true);
        setError('');
        try {
            const res = await fetch(`/api/admin/schema-refresh/${slug}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(model ? { model } : {}),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'Schema refresh failed');
            await load();
        } catch (err: any) {
            setError(err.message);
        } finally {
            setRefreshing(false);
        }
    }

    const rows = Object.entries(data?.schemas ?? {});
    const unsupportedRequiredCount = rows.reduce(
        (sum, [, report]) => sum + Object.keys(report.unsupported_required_fields ?? {}).length,
        0
    );

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <DSCard>
                <DSCardHeader
                    title="Tenant Diagnostics"
                    subtitle="Odoo compatibility, schema state, unsupported custom fields, and monitor health."
                    action={<Btn variant="outline" leftIcon={<RefreshCw size={14} />} onClick={() => refreshSchema()} disabled={refreshing}>Refresh all schemas</Btn>}
                />
                <DSCardContent>
                    {loading && <div style={{ fontSize: 13, color: 'var(--text-2)' }}>Loading diagnostics...</div>}
                    {error && <div style={{ fontSize: 13, color: 'var(--neg)' }}>{error}</div>}
                    {data && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                            <div style={{ background: 'var(--bg-subtle)', borderRadius: 8, padding: 12 }}>
                                <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-3)' }}>Odoo</div>
                                <div style={{ marginTop: 6, fontSize: 18, fontWeight: 600, color: data.odoo.ok ? 'var(--pos)' : 'var(--neg)' }}>
                                    {data.odoo.ok ? `v${data.odoo.version ?? 'unknown'}` : 'Offline'}
                                </div>
                            </div>
                            <div style={{ background: 'var(--bg-subtle)', borderRadius: 8, padding: 12 }}>
                                <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-3)' }}>Unsupported required</div>
                                <div style={{ marginTop: 6, fontSize: 18, fontWeight: 600, color: unsupportedRequiredCount ? 'var(--neg)' : 'var(--text)' }}>{unsupportedRequiredCount}</div>
                            </div>
                            <div style={{ background: 'var(--bg-subtle)', borderRadius: 8, padding: 12 }}>
                                <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-3)' }}>Last monitor run</div>
                                <div style={{ marginTop: 6, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                                    {data.monitor?.last_run_at ? new Date(data.monitor.last_run_at).toLocaleString('en-US') : 'Never'}
                                </div>
                            </div>
                        </div>
                    )}
                </DSCardContent>
            </DSCard>

            {rows.length > 0 && (
                <DSCard>
                    <DSCardHeader title="Custom field compatibility" />
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                            <thead>
                                <tr>
                                    <Th label="Model" />
                                    <Th label="Schema" />
                                    <Th label="Supported" />
                                    <Th label="Unsupported" />
                                    <Th label="Required unsupported" />
                                    <Th label="Cached" />
                                    <Th label="Action" />
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map(([model, report]) => (
                                    <tr key={model} className="row-hover">
                                        <td style={{ padding: 12 }}><MonoChip>{model}</MonoChip></td>
                                        <td style={{ padding: 12, fontSize: 13, color: report.schema_available ? 'var(--pos)' : 'var(--neg)' }}>{report.schema_available ? 'Available' : 'Missing'}</td>
                                        <td style={{ padding: 12, fontSize: 13 }}>{Object.keys(report.custom_fields ?? {}).length}</td>
                                        <td style={{ padding: 12, fontSize: 13 }}>{Object.keys(report.unsupported_fields ?? {}).length}</td>
                                        <td style={{ padding: 12, fontSize: 13, color: Object.keys(report.unsupported_required_fields ?? {}).length ? 'var(--neg)' : 'var(--text-2)' }}>{Object.keys(report.unsupported_required_fields ?? {}).length}</td>
                                        <td style={{ padding: 12, fontSize: 12, color: 'var(--text-2)' }}>{report.schema_cached_at ? new Date(report.schema_cached_at).toLocaleString('en-US') : 'No cache'}</td>
                                        <td style={{ padding: 12 }}><Btn size="sm" variant="ghost" disabled={refreshing} onClick={() => refreshSchema(model)}>Refresh</Btn></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </DSCard>
            )}
        </div>
    );
}

function DevicesTab({ slug, statCount }: { slug: string; statCount: number }) {
    const [devices, setDevices] = useState<DeviceEntry[] | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        fetch(`/api/admin/devices/${slug}`)
            .then((r) => r.json())
            .then(setDevices)
            .catch(() => setError('Failed to load devices'))
            .finally(() => setLoading(false));
    }, [slug]);

    const fmtTime = (s: string) =>
        new Date(s).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

    return (
        <DSCard>
            <DSCardHeader
                title="Registered Devices"
                subtitle={`${statCount} push token${statCount !== 1 ? 's' : ''}`}
            />
            {loading ? (
                <div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--text-3)' }}>Loading…</div>
            ) : error ? (
                <div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--neg)' }}>{error}</div>
            ) : !devices || devices.length === 0 ? (
                <div style={{ padding: '64px 20px', textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', width: 48, height: 48, borderRadius: 12, background: 'var(--raised)', color: 'var(--text-3)', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                        <Smartphone size={22} />
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>No devices registered</div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 4 }}>
                        Devices appear here when employees enable push notifications.
                    </div>
                </div>
            ) : (
                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                        <thead>
                            <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--line)' }}>
                                <Th label="Employee ID" />
                                <Th label="Token Preview" />
                                <Th label="Registered" />
                            </tr>
                        </thead>
                        <tbody>
                            {devices.map((d) => (
                                <tr key={d.employeeId} className="row-hover" style={{ borderTop: '1px solid var(--line-soft)' }}>
                                    <td style={{ padding: '12px 16px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                                            <Hash size={12} color="#6B7487" />{d.employeeId}
                                        </span>
                                    </td>
                                    <td style={{ padding: '12px 16px' }}>
                                        <code className="mono" style={{ fontSize: 12, color: 'var(--text-2)', background: 'var(--raised)', padding: '2px 6px', borderRadius: 4 }}>
                                            {d.token_preview}
                                        </code>
                                    </td>
                                    <td style={{ padding: '12px 16px', fontSize: 13, color: 'var(--text-2)' }}>{fmtTime(d.registered_at)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </DSCard>
    );
}

// ─── Activate client card ─────────────────────────────────────────────────────

function ActivateClientCard({ tenant, onOpenTest }: { tenant: Tenant; onOpenTest: () => void }) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState('');

    async function handleActivate() {
        setPending(true);
        setError('');
        setDone('');
        const result = await activateTenantAction(tenant.slug);
        setPending(false);
        if (!result.success) {
            setError(result.error ?? 'Activation failed');
        } else {
            setDone(`Done. The company code is ${result.subscription_number}. Employees enter it in the app, then sign in with their work email.`);
            setTimeout(() => router.refresh(), 1200);
        }
    }

    return (
        <DSCard style={{ borderColor: 'var(--accent-line)', background: 'var(--accent-soft)' }}>
            <DSCardHeader
                title="Activate client"
                subtitle="Creates the company code employees enter in the app"
            />
            <DSCardContent>
                <div style={{ marginBottom: 14, fontSize: 13, color: 'var(--accent-ink)', lineHeight: 1.6 }}>
                    This client has no company code yet, so nobody can sign in to the app.
                    Run the <strong>Go-live test</strong> with one employee first, then click Activate.
                    {tenant.subscription_status === 'draft'
                        ? <> The client moves to <strong>Trial</strong>.</>
                        : <> The status stays <strong>{tenant.subscription_status}</strong>.</>}
                </div>
                {error && (
                    <div style={{ fontSize: 13, color: 'var(--neg)', padding: '8px 12px', background: 'var(--neg-soft)', borderRadius: 6, border: '1px solid var(--neg-line)', marginBottom: 10 }}>
                        {/certification/i.test(error)
                            ? 'Run the Go-live test first. Activation needs a test that passed or passed with warnings.'
                            : error}
                    </div>
                )}
                {done && (
                    <div style={{ fontSize: 13, color: 'var(--pos)', padding: '8px 12px', background: 'var(--pos-soft)', borderRadius: 6, border: '1px solid var(--pos-line)', marginBottom: 10 }}>
                        {done}
                    </div>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Btn onClick={handleActivate} disabled={pending} leftIcon={<Zap size={14} />}>
                        {pending ? 'Activating…' : 'Activate client'}
                    </Btn>
                    <Btn variant="outline" onClick={onOpenTest} leftIcon={<ClipboardCheck size={14} />}>
                        Open Go-live test
                    </Btn>
                </div>
            </DSCardContent>
        </DSCard>
    );
}

// ─── Quotation card ───────────────────────────────────────────────────────────

function InvoiceCard({ slug, contactEmail }: { slug: string; contactEmail: string }) {
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

    async function handleSend() {
        setSending(true);
        setResult(null);
        try {
            const res = await fetch(`/api/admin/send-quotation/${slug}`, { method: 'POST' });
            const data = await res.json();
            if (res.ok) {
                setResult({ ok: true, message: `Quotation ${data.quotation_number} sent to ${contactEmail}` });
            } else {
                setResult({ ok: false, message: data.error ?? 'Failed to send quotation' });
            }
        } catch {
            setResult({ ok: false, message: 'Network error — could not send quotation' });
        } finally {
            setSending(false);
        }
    }

    return (
        <DSCard>
            <DSCardHeader title="Quotation" subtitle="Send a service quotation for client approval" />
            <DSCardContent>
                <div style={{ marginBottom: 12, fontSize: 13, color: 'var(--text-2)' }}>
                    Will be sent to: <strong style={{ color: 'var(--text)' }}>{contactEmail || '—'}</strong>
                </div>
                <Btn
                    leftIcon={<Send size={14} />}
                    onClick={handleSend}
                    disabled={sending || !contactEmail}
                >
                    {sending ? 'Sending…' : 'Send Quotation'}
                </Btn>
                {result && (
                    <div style={{
                        marginTop: 10, padding: '10px 12px', borderRadius: 8, fontSize: 13,
                        background: result.ok ? 'var(--pos-soft)' : 'var(--neg-soft)',
                        border: `1px solid ${result.ok ? 'var(--pos-line)' : 'var(--neg-line)'}`,
                        color: result.ok ? 'var(--pos)' : 'var(--neg)',
                    }}>
                        {result.message}
                    </div>
                )}
            </DSCardContent>
        </DSCard>
    );
}

// ─── Notifications tab ────────────────────────────────────────────────────────

// ─── Errors tab ───────────────────────────────────────────────────────────────

const CERT_STATUS_META: Record<string, { bg: string; color: string; label: string }> = {
    pass: { bg: 'var(--pos-soft)', color: 'var(--pos)', label: 'PASS' },
    warn: { bg: 'var(--warn-soft)', color: 'var(--warn)', label: 'WARN' },
    fail: { bg: 'var(--neg-soft)', color: 'var(--neg)', label: 'FAIL' },
    skipped: { bg: 'var(--raised)', color: 'var(--text-2)', label: 'SKIP' },
};

const LOGIN_METHODS = [
    { value: 'odoo_employee', label: 'Pick from Odoo' },
    { value: 'barcode_pin', label: 'Barcode + PIN' },
    { value: 'employee_id_pin', label: 'Employee ID + PIN' },
    { value: 'work_email_pin', label: 'Work Email + PIN' },
    { value: 'activation_invite', label: 'Activation PIN' },
];

/** A test row; the company is kept only in the console to track coverage. */
type TestRow = CertificationEmployeeInput & { company_id?: number; company_name?: string };

/** Matches the backend's MAX_CERTIFICATION_EMPLOYEES: one per company in a large group. */
const MAX_TEST_EMPLOYEES = 20;

const NEW_TEST_EMPLOYEE = (n: number, company?: OdooCompany): TestRow => ({
    label: `Employee ${n}`, identifier: '', pin: '', work_email: '', login_method: 'odoo_employee',
    ...(company ? { company_id: company.id, company_name: company.name } : {}),
});

function CertificationTab({ slug, hasCompanyCode, onOpenBilling }: { slug: string; hasCompanyCode: boolean; onOpenBilling: () => void }) {
    const router = useRouter();
    const [latest, setLatest] = useState<CertificationRun | null>(null);
    const [history, setHistory] = useState<CertificationRun[]>([]);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState(false);
    const [error, setError] = useState('');
    const [overrideNote, setOverrideNote] = useState('');
    const [mode, setMode] = useState<CertificationMode>('safe');
    const [includeAttachments, setIncludeAttachments] = useState(true);
    const [includeWrongCompany, setIncludeWrongCompany] = useState(true);
    const [includeOptionalModules, setIncludeOptionalModules] = useState(true);
    const [employees, setEmployees] = useState<TestRow[]>([NEW_TEST_EMPLOYEE(1)]);

    const load = useCallback(() => {
        setLoading(true);
        Promise.all([
            fetch(`/api/admin/certification/${slug}/latest`).then(r => r.json()),
            fetch(`/api/admin/certification/${slug}/runs`).then(r => r.json()),
        ])
            .then(([latestRes, runsRes]) => {
                setLatest(latestRes.run ?? null);
                setHistory(runsRes.runs ?? []);
                setError('');
            })
            .catch(() => setError('Failed to load certification reports'))
            .finally(() => setLoading(false));
    }, [slug]);

    useEffect(() => { load(); }, [load]);

    function updateEmployee(index: number, patch: Partial<TestRow>) {
        setEmployees(current => current.map((employee, i) => i === index ? { ...employee, ...patch } : employee));
    }

    function addEmployee() {
        if (employees.length >= MAX_TEST_EMPLOYEES) return;
        setEmployees(current => [...current, NEW_TEST_EMPLOYEE(current.length + 1)]);
    }

    /** One row per company that has no test employee yet; reuses the empty starter row. */
    function addRowPerCompany(companies: OdooCompany[]) {
        setEmployees(current => {
            const kept = current.filter(row => row.identifier.trim() || row.company_id);
            const added = companies.map((company, i) => NEW_TEST_EMPLOYEE(kept.length + i + 1, company));
            return [...kept, ...added].slice(0, MAX_TEST_EMPLOYEES);
        });
    }

    const coveredCompanyIds = new Set(
        employees.filter(row => row.identifier.trim() && row.company_id).map(row => row.company_id as number),
    );

    function removeEmployee(index: number) {
        setEmployees(current => current.length === 1 ? current : current.filter((_, i) => i !== index));
    }

    async function runCertification() {
        setRunning(true);
        setError('');
        try {
            const payload = {
                mode,
                employees: employees.map(({ company_id: _company, company_name: _companyName, ...employee }) => ({
                    ...employee,
                    identifier: employee.identifier.trim(),
                    work_email: employee.work_email?.trim() || undefined,
                    pin: employee.pin || undefined,
                })),
                options: {
                    include_attachments: includeAttachments,
                    include_wrong_company_tests: includeWrongCompany,
                    include_optional_modules: includeOptionalModules,
                },
            };
            const res = await fetch(`/api/admin/certification/${slug}/run`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error ?? 'Certification failed');
            setLatest(data);
            load();
            router.refresh(); // the page's "Next step" depends on the latest test
        } catch (err: any) {
            setError(err.message ?? 'Certification failed');
        } finally {
            setRunning(false);
        }
    }

    async function approveOverride() {
        if (!latest) return;
        setError('');
        try {
            const res = await fetch(`/api/admin/certification/${slug}/override`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: latest.id, note: overrideNote }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error ?? 'Override failed');
            setOverrideNote('');
            load();
        } catch (err: any) {
            setError(err.message ?? 'Override failed');
        }
    }

    const blocking = latest?.scenarios.filter(s => s.status === 'fail' && s.severity === 'blocking') ?? [];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <DSCard>
                <DSCardHeader
                    title="Go-live test"
                    subtitle="Checks that the app works with this client's Odoo before employees get the company code"
                    action={<Btn variant="outline" leftIcon={<RefreshCw size={14} />} onClick={load} disabled={loading}>Refresh</Btn>}
                />
                <DSCardContent>
                    {loading ? (
                        <div style={{ fontSize: 13, color: 'var(--text-3)' }}>Loading certification status...</div>
                    ) : !latest ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14, borderRadius: 10, background: 'var(--warn-soft)', border: '1px solid var(--warn-line)' }}>
                            <ShieldCheck size={20} color="#B45309" />
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--warn)' }}>Not run yet</div>
                                <div style={{ fontSize: 13, color: 'var(--warn)', marginTop: 2 }}>
                                    Pick one employee below and click Run test. Safe mode only reads from Odoo.
                                    When it passes, activate the client from Billing to get the company code.
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                            <div style={{ padding: 16, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--line)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                                    <span style={{
                                        display: 'inline-flex', alignItems: 'center', padding: '4px 10px', borderRadius: 999,
                                        fontSize: 12, fontWeight: 600, letterSpacing: 0,
                                        background: CERT_STATUS_META[latest.status].bg,
                                        color: CERT_STATUS_META[latest.status].color,
                                    }}>
                                        {CERT_STATUS_META[latest.status].label}
                                    </span>
                                    <MonoChip>{latest.mode.toUpperCase()}</MonoChip>
                                    {latest.odoo_version && <MonoChip>Odoo {latest.odoo_version}</MonoChip>}
                                </div>
                                <DetailRow label="Run ID" value={<MonoChip>{latest.id.slice(0, 8)}</MonoChip>} />
                                <DetailRow label="Finished" value={<span style={{ fontSize: 13, color: 'var(--text-2)' }}>{latest.finished_at ? new Date(latest.finished_at).toLocaleString('en-US') : 'Running'}</span>} />
                                <DetailRow label="Employees tested" value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{latest.employees.length}</span>} last />
                            </div>
                            <div data-keep-cols style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
                                {([
                                    ['Pass', latest.summary.passed, 'var(--pos)'],
                                    ['Warn', latest.summary.warnings, 'var(--warn)'],
                                    ['Fail', latest.summary.failed, 'var(--neg)'],
                                    ['Skip', latest.summary.skipped, 'var(--text-2)'],
                                    ['Blocking', latest.summary.blocking_failures, 'var(--neg)'],
                                ] as Array<[string, number, string]>).map(([label, value, color]) => (
                                    <div key={label} style={{ padding: 12, borderRadius: 10, background: '#fff', border: '1px solid var(--line)', textAlign: 'center' }}>
                                        <div style={{ fontSize: 20, fontWeight: 600, color }}>{value}</div>
                                        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-3)' }}>{label}</div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    {!loading && latest && latest.status !== 'fail' && !hasCompanyCode && (
                        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: 12, borderRadius: 10, background: 'var(--pos-soft)', border: '1px solid var(--pos-line)' }}>
                            <span style={{ fontSize: 13, color: 'var(--pos)', flex: 1 }}>
                                Test passed. Next: activate the client to create the company code employees sign in with.
                            </span>
                            <Btn onClick={onOpenBilling} leftIcon={<Zap size={14} />}>Go to Activate</Btn>
                        </div>
                    )}
                    {error && <div style={{ marginTop: 12, fontSize: 13, color: 'var(--neg)', padding: 10, borderRadius: 8, background: 'var(--neg-soft)', border: '1px solid var(--neg-line)' }}>{error}</div>}
                </DSCardContent>
            </DSCard>

            <DSCard>
                <DSCardHeader title="Run the test" subtitle="Pick an employee from Odoo. No barcode or PIN needed: employees sign in to the app with their work email." />
                <DSCardContent>
                    <GoLiveCompanies slug={slug} coveredCompanyIds={coveredCompanyIds} onAddRowPerCompany={addRowPerCompany} />
                    <div style={{ display: 'grid', gridTemplateColumns: '180px 1fr', gap: 14, marginBottom: 16 }}>
                        <DSField label="Mode">
                            <DSSelectInput value={mode} onChange={e => setMode(e.target.value as CertificationMode)} options={[
                                { value: 'safe', label: 'Safe - no Odoo records' },
                                { value: 'write', label: 'Write - creates labeled records' },
                            ]} />
                        </DSField>
                        <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
                            {[
                                ['Attachments', includeAttachments, setIncludeAttachments],
                                ['Wrong-company tests', includeWrongCompany, setIncludeWrongCompany],
                                ['Optional modules', includeOptionalModules, setIncludeOptionalModules],
                            ].map(([label, checked, setter]) => (
                                <label key={label as string} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, color: 'var(--text-2)', height: 36 }}>
                                    <input type="checkbox" checked={checked as boolean} onChange={e => (setter as (v: boolean) => void)(e.target.checked)} />
                                    {label as string}
                                </label>
                            ))}
                        </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {employees.map((employee, index) => employee.login_method === 'odoo_employee' ? (
                            <div key={index} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 36px', gap: 8, alignItems: 'start', padding: 10, border: '1px solid var(--line)', borderRadius: 10 }}>
                                <DSField label="How to find them">
                                    <DSSelectInput value={employee.login_method} onChange={e => updateEmployee(index, { login_method: e.target.value as CertificationEmployeeInput['login_method'], identifier: '' })} options={LOGIN_METHODS} />
                                </DSField>
                                <div>
                                    {employee.company_name && (
                                        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>{employee.company_name}</div>
                                    )}
                                    <OdooEmployeePicker
                                        slug={slug}
                                        value={employee.identifier}
                                        companyId={employee.company_id}
                                        onPick={picked => updateEmployee(index, {
                                            identifier: picked ? String(picked.id) : '',
                                            label: picked?.name ?? `Employee ${index + 1}`,
                                            company_id: picked?.company_id ?? employee.company_id,
                                            company_name: picked?.company_name ?? employee.company_name,
                                        })}
                                    />
                                </div>
                                <div style={{ paddingTop: 29 }}>
                                    <Btn variant="ghost" onClick={() => removeEmployee(index)} disabled={employees.length === 1} aria-label="Remove employee">
                                        <Minus size={14} />
                                    </Btn>
                                </div>
                            </div>
                        ) : (
                            <div key={index} style={{ display: 'grid', gridTemplateColumns: '1fr 170px 1fr 1fr 120px 36px', gap: 8, alignItems: 'end', padding: 10, border: '1px solid var(--line)', borderRadius: 10 }}>
                                <DSField label="Label">
                                    <DSTextInput value={employee.label ?? ''} onChange={e => updateEmployee(index, { label: e.target.value })} />
                                </DSField>
                                <DSField label="How to find them">
                                    <DSSelectInput value={employee.login_method} onChange={e => updateEmployee(index, { login_method: e.target.value as CertificationEmployeeInput['login_method'], identifier: '' })} options={LOGIN_METHODS} />
                                </DSField>
                                <DSField label="Identifier">
                                    <DSTextInput value={employee.identifier} onChange={e => updateEmployee(index, { identifier: e.target.value })} placeholder="barcode, id, or email" />
                                </DSField>
                                <DSField label="Work email">
                                    <DSTextInput value={employee.work_email ?? ''} onChange={e => updateEmployee(index, { work_email: e.target.value })} />
                                </DSField>
                                <DSField label="PIN">
                                    <DSTextInput type="password" value={employee.pin ?? ''} onChange={e => updateEmployee(index, { pin: e.target.value })} />
                                </DSField>
                                <Btn variant="ghost" onClick={() => removeEmployee(index)} disabled={employees.length === 1} aria-label="Remove employee">
                                    <Minus size={14} />
                                </Btn>
                            </div>
                        ))}
                    </div>

                    <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                        <Btn variant="outline" leftIcon={<Plus size={14} />} onClick={addEmployee} disabled={employees.length >= MAX_TEST_EMPLOYEES}>Add employee</Btn>
                        <Btn leftIcon={<ClipboardCheck size={14} />} onClick={runCertification} disabled={running || employees.some(e => !e.identifier.trim())}>
                            {running ? 'Running the test…' : 'Run test'}
                        </Btn>
                    </div>
                </DSCardContent>
            </DSCard>

            {blocking.length > 0 && (
                <DSCard style={{ borderColor: 'var(--neg-line)', background: 'var(--neg-soft)' }}>
                    <DSCardHeader title="Blocking Issues" subtitle="These failures block activation unless explicitly overridden" />
                    <DSCardContent>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {blocking.map(issue => (
                                <div key={issue.id} style={{ padding: 10, borderRadius: 8, background: '#fff', border: '1px solid var(--neg-line)' }}>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--neg)' }}>{issue.label}</div>
                                    <div style={{ fontSize: 12, color: 'var(--neg)', marginTop: 3 }}>{issue.message}</div>
                                </div>
                            ))}
                        </div>
                    </DSCardContent>
                </DSCard>
            )}

            {latest?.status === 'fail' && (
                <DSCard style={{ borderColor: 'var(--warn-line)', background: 'var(--warn-soft)' }}>
                    <DSCardHeader title="Force Approval Override" subtitle="Allows activation despite the failed certification. This is audited." />
                    <DSCardContent>
                        <DSField label="Override note" hint="Minimum 10 characters. Include the business reason and accepted risk.">
                            <DSTextInput value={overrideNote} onChange={e => setOverrideNote(e.target.value)} placeholder="Example: Tenant accepts missing helpdesk module for phase 1" />
                        </DSField>
                        <div style={{ marginTop: 10 }}>
                            <Btn variant="outline" onClick={approveOverride} disabled={overrideNote.trim().length < 10}>Approve Override</Btn>
                        </div>
                    </DSCardContent>
                </DSCard>
            )}

            {latest && (
                <CertificationResultsTable scenarios={latest.scenarios} />
            )}

            {history.length > 1 && (
                <DSCard>
                    <DSCardHeader title="Recent Runs" subtitle={`${history.length} reports stored`} />
                    <DSCardContent>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {history.slice(0, 10).map(run => (
                                <span key={run.id} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 999,
                                    background: CERT_STATUS_META[run.status].bg, color: CERT_STATUS_META[run.status].color,
                                    fontSize: 12, fontWeight: 600,
                                }}>
                                    {run.status.charAt(0).toUpperCase() + run.status.slice(1)} <span style={{ opacity: 0.75 }}>{new Date(run.started_at).toLocaleDateString()}</span>
                                </span>
                            ))}
                        </div>
                    </DSCardContent>
                </DSCard>
            )}
        </div>
    );
}

function CertificationResultsTable({ scenarios }: { scenarios: CertificationScenarioResult[] }) {
    return (
        <DSCard>
            <DSCardHeader title="Scenario Results" subtitle={`${scenarios.length} checks`} />
            <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                    <thead>
                        <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--line)' }}>
                            <Th label="Group" />
                            <Th label="Scenario" />
                            <Th label="Status" />
                            <Th label="Severity" />
                            <Th label="Employee" />
                            <Th label="Duration" align="right" />
                        </tr>
                    </thead>
                    <tbody>
                        {scenarios.map(scenario => {
                            const meta = CERT_STATUS_META[scenario.status];
                            return (
                                <tr key={scenario.id} className="row-hover" style={{ borderTop: '1px solid var(--line-soft)' }}>
                                    <td style={{ padding: '12px 16px' }}><MonoChip>{scenario.group}</MonoChip></td>
                                    <td style={{ padding: '12px 16px', maxWidth: 420 }}>
                                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{scenario.label}</div>
                                        {scenario.message && <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>{scenario.message}</div>}
                                    </td>
                                    <td style={{ padding: '12px 16px' }}>
                                        <span style={{
                                            display: 'inline-flex', padding: '3px 8px', borderRadius: 999,
                                            background: meta.bg, color: meta.color, fontSize: 12, fontWeight: 600,
                                        }}>
                                            {meta.label}
                                        </span>
                                    </td>
                                    <td style={{ padding: '12px 16px', fontSize: 12, color: scenario.severity === 'blocking' ? 'var(--neg)' : 'var(--text-2)', fontWeight: 600 }}>
                                        {scenario.severity}
                                    </td>
                                    <td style={{ padding: '12px 16px', fontSize: 12, color: 'var(--text-2)' }}>
                                        {scenario.employee_id ? `#${scenario.employee_id}` : '-'}
                                    </td>
                                    <td style={{ padding: '12px 16px', textAlign: 'right', fontSize: 12, color: 'var(--text-3)' }}>
                                        {scenario.duration_ms}ms
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </DSCard>
    );
}

const STATUS_COLOR: Record<number, string> = {
    500: 'var(--neg)',
    502: 'var(--warn)',
    503: 'var(--warn)',
};

function ErrorsTab({ slug }: { slug: string }) {
    const [errors, setErrors] = useState<ErrorLogEntry[] | null>(null);
    const [loading, setLoading] = useState(true);
    const [clearing, setClearing] = useState(false);
    const [error, setError] = useState('');
    const router = useRouter();

    useEffect(() => {
        fetch(`/api/admin/errors/${slug}`)
            .then(r => r.json())
            .then(d => setErrors(d.errors ?? []))
            .catch(() => setError('Failed to load error log'))
            .finally(() => setLoading(false));
    }, [slug]);

    async function handleClear() {
        if (!confirm('Clear all error log entries? This cannot be undone.')) return;
        setClearing(true);
        try {
            await clearErrorsAction(slug);
            setErrors([]);
            router.refresh();
        } catch {
            setError('Failed to clear errors');
        } finally {
            setClearing(false);
        }
    }

    const fmtTime = (s: string) =>
        new Date(s).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

    return (
        <DSCard>
            <DSCardHeader
                title="Error Log"
                subtitle="Backend 5xx errors triggered by this tenant's employees"
                action={errors && errors.length > 0 ? (
                    <Btn variant="outline" onClick={handleClear} disabled={clearing}>
                        {clearing ? 'Clearing…' : 'Clear log'}
                    </Btn>
                ) : undefined}
            />
            {loading ? (
                <div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--text-3)' }}>Loading…</div>
            ) : error ? (
                <div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--neg)' }}>{error}</div>
            ) : !errors || errors.length === 0 ? (
                <div style={{ padding: '64px 20px', textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', width: 48, height: 48, borderRadius: 12, background: 'var(--pos-soft)', color: 'var(--pos)', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                        <CheckCircle2 size={22} />
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>No errors recorded</div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 4 }}>
                        Backend 5xx responses will appear here automatically.
                    </div>
                </div>
            ) : (
                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                        <thead>
                            <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--line)' }}>
                                <Th label="Timestamp" />
                                <Th label="Method" />
                                <Th label="Path" />
                                <Th label="Status" />
                                <Th label="Employee" />
                                <Th label="Error" />
                            </tr>
                        </thead>
                        <tbody>
                            {errors.map((e, i) => (
                                <tr key={i} className="row-hover" style={{ borderTop: '1px solid var(--line-soft)' }}>
                                    <td style={{ padding: '10px 16px', fontSize: 12, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
                                        {fmtTime(e.timestamp)}
                                    </td>
                                    <td style={{ padding: '10px 16px' }}>
                                        <span style={{
                                            fontSize: 12, fontWeight: 600, letterSpacing: 0,
                                            padding: '2px 6px', borderRadius: 4,
                                            background: e.method === 'POST' ? 'var(--accent-soft)' : 'var(--raised)',
                                            color: e.method === 'POST' ? 'var(--accent-ink)' : 'var(--text-2)',
                                        }}>
                                            {e.method}
                                        </span>
                                    </td>
                                    <td style={{ padding: '10px 16px' }}>
                                        <code style={{ fontSize: 12, color: 'var(--text-2)', background: 'var(--raised)', padding: '2px 6px', borderRadius: 4 }}>
                                            {e.path}
                                        </code>
                                    </td>
                                    <td style={{ padding: '10px 16px' }}>
                                        <span style={{
                                            fontSize: 12, fontWeight: 600,
                                            color: STATUS_COLOR[e.status] ?? 'var(--neg)',
                                        }}>
                                            {e.status}
                                        </span>
                                    </td>
                                    <td style={{ padding: '10px 16px', fontSize: 12, color: 'var(--text-2)' }}>
                                        {e.employee_id ? `#${e.employee_id}` : '—'}
                                    </td>
                                    <td style={{ padding: '10px 16px', maxWidth: 320 }}>
                                        <div style={{ fontSize: 12, color: 'var(--neg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                            title={e.error}>
                                            {e.error}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </DSCard>
    );
}

const TYPE_META: Record<string, { icon: React.ReactNode; label: string; bg: string; color: string }> = {
    request_approved: { icon: <CheckCircle2 size={13} />, label: 'Approved', bg: 'var(--pos-soft)', color: 'var(--pos)' },
    request_rejected: { icon: <XCircle size={13} />,     label: 'Rejected', bg: 'var(--neg-soft)', color: 'var(--neg)' },
    system:           { icon: <Info size={13} />,         label: 'System',   bg: 'var(--accent-soft)', color: 'var(--accent)' },
};

const LIMIT = 30;

function NotificationsTab({ slug }: { slug: string }) {
    const [items, setItems] = useState<NotificationEntry[]>([]);
    const [total, setTotal] = useState(0);
    const [offset, setOffset] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(
        (off: number) => {
            setLoading(true);
            fetch(`/api/admin/notifications/${slug}?limit=${LIMIT}&offset=${off}`)
                .then((r) => r.json())
                .then((data) => {
                    setTotal(data.total ?? 0);
                    setItems((prev) => (off === 0 ? data.items ?? [] : [...prev, ...(data.items ?? [])]));
                    setOffset(off + LIMIT);
                })
                .catch(() => setError('Failed to load notifications'))
                .finally(() => setLoading(false));
        },
        [slug]
    );

    useEffect(() => { load(0); }, [load]);

    const fmtTime = (s: string) => {
        const ms = Date.now() - new Date(s).getTime();
        const min = Math.round(ms / 60000);
        if (min < 60) return `${min}m ago`;
        const h = Math.round(min / 60);
        if (h < 24) return `${h}h ago`;
        return `${Math.round(h / 24)}d ago`;
    };

    return (
        <DSCard>
            <DSCardHeader title="Notification History" subtitle={`${total} total`} />
            {loading && items.length === 0 ? (
                <div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--text-3)' }}>Loading…</div>
            ) : error ? (
                <div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--neg)' }}>{error}</div>
            ) : items.length === 0 ? (
                <div style={{ padding: '64px 20px', textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', width: 48, height: 48, borderRadius: 12, background: 'var(--raised)', color: 'var(--text-3)', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                        <Bell size={22} />
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>No notifications sent yet</div>
                </div>
            ) : (
                <>
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                            <thead>
                                <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--line)' }}>
                                    <Th label="Type" />
                                    <Th label="Message" />
                                    <Th label="Employee" />
                                    <Th label="" />
                                    <Th label="When" align="right" />
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((n) => {
                                    const m = TYPE_META[n.type] ?? TYPE_META.system;
                                    return (
                                        <tr key={n.id} className="row-hover" style={{ borderTop: '1px solid var(--line-soft)' }}>
                                            <td style={{ padding: '12px 16px' }}>
                                                <span style={{
                                                    display: 'inline-flex', alignItems: 'center', gap: 5,
                                                    padding: '3px 8px', borderRadius: 999,
                                                    background: m.bg, color: m.color,
                                                    fontSize: 12, fontWeight: 600, letterSpacing: 0,
                                                }}>
                                                    {m.icon}{m.label}
                                                </span>
                                            </td>
                                            <td style={{ padding: '12px 16px', maxWidth: 320 }}>
                                                <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>{n.title}</div>
                                                <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 1 }}>{n.message}</div>
                                            </td>
                                            <td style={{ padding: '12px 16px' }}>
                                                <code className="mono" style={{ fontSize: 12, color: 'var(--text-2)' }}>#{n.employeeId}</code>
                                            </td>
                                            <td style={{ padding: '12px 16px' }}>
                                                <span style={{
                                                    display: 'inline-block', width: 8, height: 8, borderRadius: 999,
                                                    background: n.read ? 'var(--line-strong)' : 'var(--accent)',
                                                }} title={n.read ? 'Read' : 'Unread'} />
                                            </td>
                                            <td style={{ padding: '12px 16px', textAlign: 'right', fontSize: 12, color: 'var(--text-3)' }}>
                                                {fmtTime(n.timestamp)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {items.length < total && (
                        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--line-soft)', textAlign: 'center' }}>
                            <button
                                onClick={() => load(offset)}
                                disabled={loading}
                                style={{
                                    background: 'none', border: 'none', cursor: loading ? 'not-allowed' : 'pointer',
                                    fontSize: 13, color: 'var(--text-2)', opacity: loading ? 0.5 : 1, fontFamily: 'inherit',
                                }}
                            >
                                {loading ? 'Loading…' : `Load more (${total - items.length} remaining)`}
                            </button>
                        </div>
                    )}
                </>
            )}
        </DSCard>
    );
}
