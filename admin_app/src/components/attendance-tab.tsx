'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AttendanceOverview } from '@/lib/types';
import { DSCard, DSCardHeader, DSCardContent, Btn, Th, DetailRow } from '@/components/ui/primitives';
import { CheckCircle2, XCircle, MapPin, Smartphone, Hash, RefreshCw } from 'lucide-react';

/**
 * Mobile check-in: is the tenant's Odoo ready for geofencing, and which phones
 * are linked. Settings themselves (on/off, default radius) live in Edit client.
 */
export function AttendanceTab({ slug }: { slug: string }) {
    const [data, setData] = useState<AttendanceOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await fetch(`/api/admin/attendance/${slug}`);
            const body = await res.json();
            if (!res.ok) throw new Error(body.error ?? 'Failed to load');
            setData(body);
        } catch (e: any) {
            setError(e.message ?? 'Failed to load');
        } finally {
            setLoading(false);
        }
    }, [slug]);

    useEffect(() => { load(); }, [load]);

    async function setupField() {
        setBusy('field');
        setMessage(null);
        try {
            const res = await fetch(`/api/admin/attendance/${slug}`, { method: 'POST' });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error ?? 'Failed');
            setMessage({
                ok: !body.warning,
                text: body.warning ?? (body.field_created
                    ? 'Added "Attendance radius (m)" to Odoo contacts (Partner Assignment → Geolocation).'
                    : 'The radius field already exists in Odoo.'),
            });
            await load();
        } catch (e: any) {
            setMessage({ ok: false, text: e.message });
        } finally {
            setBusy(null);
        }
    }

    async function resetDevice(employeeId: number) {
        if (!confirm(`Unlink the check-in phone of employee #${employeeId}? Their next check-in will link the phone they use.`)) return;
        setBusy(`dev-${employeeId}`);
        setMessage(null);
        try {
            const res = await fetch(`/api/admin/attendance/${slug}/devices/${employeeId}`, { method: 'DELETE' });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error ?? 'Failed');
            setMessage({ ok: true, text: `Phone unlinked for employee #${employeeId}.` });
            await load();
        } catch (e: any) {
            setMessage({ ok: false, text: e.message });
        } finally {
            setBusy(null);
        }
    }

    const yesNo = (ok: boolean | undefined, yes: string, no: string) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: ok ? 'var(--pos)' : 'var(--neg)' }}>
            {ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}{ok ? yes : no}
        </span>
    );

    if (loading && !data) {
        return <DSCard><div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--text-3)' }}>Loading…</div></DSCard>;
    }
    if (error && !data) {
        return <DSCard><div style={{ padding: '48px 20px', textAlign: 'center', fontSize: 13, color: 'var(--neg)' }}>{error}</div></DSCard>;
    }
    if (!data) return null;

    const fmt = (s: string) => new Date(s).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {message && (
                <div style={{
                    padding: '10px 14px', borderRadius: 8, fontSize: 13,
                    background: message.ok ? 'var(--pos-soft)' : 'var(--neg-soft)',
                    border: `1px solid ${message.ok ? 'var(--pos-line)' : 'var(--neg-line)'}`,
                    color: message.ok ? 'var(--pos)' : 'var(--neg)',
                }}>{message.text}</div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
                <DSCard>
                    <DSCardHeader title="Rules" subtitle="Change these in Edit client" />
                    <DSCardContent>
                        <DetailRow label="Location check" value={yesNo(data.settings.geofence_enabled, 'Required', 'Off')} />
                        <DetailRow label="Default radius" value={<span style={{ fontSize: 13, color: 'var(--text)' }}>{data.settings.default_radius_m} m</span>} />
                        <DetailRow label="Face ID / fingerprint" value={yesNo(data.settings.require_biometric, 'Required, one phone per employee', 'Off')} last />
                    </DSCardContent>
                </DSCard>

                <DSCard>
                    <DSCardHeader
                        title="Odoo setup"
                        subtitle="Office location = employee's Work Address contact"
                        action={<Btn size="sm" variant="ghost" onClick={load} leftIcon={<RefreshCw size={13} />}>Recheck</Btn>}
                    />
                    <DSCardContent>
                        {!data.odoo.ok ? (
                            <div style={{ fontSize: 13, color: 'var(--neg)' }}>Could not reach Odoo: {data.odoo.error}</div>
                        ) : (
                            <>
                                <DetailRow label="Lat / Long on contacts" value={yesNo(data.odoo.geo_supported, 'Available', 'Install "Partners Geolocation" (base_geolocalize)')} />
                                <DetailRow label="Radius field" value={
                                    data.odoo.radius_field
                                        ? yesNo(true, data.odoo.radius_field, '')
                                        : <Btn size="sm" onClick={setupField} disabled={busy !== null || !data.odoo.geo_supported} leftIcon={<MapPin size={13} />}>
                                            {busy === 'field' ? 'Adding…' : 'Add radius field to Odoo'}
                                        </Btn>
                                } last />
                            </>
                        )}
                        <p style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 12, lineHeight: 1.5 }}>
                            In Odoo, open the employee&apos;s Work Address (or their Work Location&apos;s address) in Contacts →
                            Partner Assignment → set Lat / Long (or &ldquo;Compute based on address&rdquo;) and the radius.
                            Contacts without a radius use the default above.
                        </p>
                    </DSCardContent>
                </DSCard>
            </div>

            <DSCard>
                <DSCardHeader title="Linked check-in phones" subtitle={`${data.devices.length} employee${data.devices.length !== 1 ? 's' : ''}`} />
                {data.devices.length === 0 ? (
                    <div style={{ padding: '48px 20px', textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', width: 48, height: 48, borderRadius: 12, background: 'var(--raised)', color: 'var(--text-3)', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                            <Smartphone size={22} />
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--text-2)' }}>A phone is linked the first time an employee checks in.</div>
                    </div>
                ) : (
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                            <thead>
                                <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--line)' }}>
                                    <Th label="Employee ID" />
                                    <Th label="Phone" />
                                    <Th label="Linked" />
                                    <Th label="" />
                                </tr>
                            </thead>
                            <tbody>
                                {data.devices.map(d => (
                                    <tr key={d.employee_id} className="row-hover" style={{ borderTop: '1px solid var(--line-soft)' }}>
                                        <td style={{ padding: '12px 16px' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                                                <Hash size={12} color="#6B7487" />{d.employee_id}
                                            </span>
                                        </td>
                                        <td style={{ padding: '12px 16px', fontSize: 13, color: 'var(--text-2)' }}>
                                            {d.device_name ?? 'Unknown'}{d.platform ? ` (${d.platform})` : ''}
                                        </td>
                                        <td style={{ padding: '12px 16px', fontSize: 13, color: 'var(--text-2)' }}>{fmt(d.enrolled_at)}</td>
                                        <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                                            <Btn size="sm" variant="secondary" disabled={busy !== null} onClick={() => resetDevice(d.employee_id)}>
                                                {busy === `dev-${d.employee_id}` ? 'Resetting…' : 'Reset phone'}
                                            </Btn>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </DSCard>
        </div>
    );
}
