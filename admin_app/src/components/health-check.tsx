'use client';

import { useEffect, useState } from 'react';
import { HealthDot } from './health-dot';

interface Props {
    slug: string;
    manual?: boolean;
}

export function HealthCheck({ slug, manual = false }: Props) {
    const [status, setStatus] = useState<'ok' | 'error' | 'unknown'>('unknown');
    const [latency, setLatency] = useState<number | undefined>(undefined);
    const [reason, setReason] = useState('');
    const [loading, setLoading] = useState(false);

    async function fetchHealth() {
        setLoading(true);
        try {
            const res = await fetch(`/api/admin/health/${slug}`);
            const data = await res.json();
            setStatus(data.ok ? 'ok' : 'error');
            setLatency(data.latency_ms);
            setReason(data.ok ? '' : String(data.error ?? ''));
        } catch {
            setStatus('error');
            setReason('The console could not reach the Shadow server.');
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        if (!manual) fetchHealth();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slug, manual]);

    if (manual) {
        return (
            <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                <button
                    type="button"
                    title={reason || undefined}
                    onClick={fetchHealth}
                    disabled={loading}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                        background: 'transparent', border: 'none', cursor: loading ? 'not-allowed' : 'pointer',
                        fontSize: 13, color: 'var(--text-2)', opacity: loading ? 0.5 : 1,
                        fontFamily: 'inherit', padding: 0,
                    }}
                >
                    {loading ? <HealthDot status="unknown" /> : status === 'unknown'
                        ? <span style={{ fontSize: 13, color: 'var(--accent-ink)', fontWeight: 500 }}>Test connection</span>
                        : <HealthDot status={status} latency={latency} />}
                </button>
                {!loading && reason && (
                    <span role="status" style={{ fontSize: 12, color: 'var(--neg)', maxWidth: 320, textAlign: 'right', lineHeight: 1.4 }}>
                        {reason}
                    </span>
                )}
            </span>
        );
    }

    return (
        <span title={reason || undefined}>
            <HealthDot status={loading ? 'unknown' : status} latency={latency} />
        </span>
    );
}
