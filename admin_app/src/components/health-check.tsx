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
    const [loading, setLoading] = useState(false);

    async function fetchHealth() {
        setLoading(true);
        try {
            const res = await fetch(`/api/admin/health/${slug}`);
            const data = await res.json();
            setStatus(data.ok ? 'ok' : 'error');
            setLatency(data.latency_ms);
        } catch {
            setStatus('error');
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
            <button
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
        );
    }

    return <HealthDot status={loading ? 'unknown' : status} latency={latency} />;
}
