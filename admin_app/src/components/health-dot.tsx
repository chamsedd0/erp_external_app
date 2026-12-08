'use client';

import { DSHealthDot } from './ui/primitives';

interface HealthDotProps {
    status: 'ok' | 'error' | 'unknown';
    latency?: number;
}

/** Odoo connection status, drawn with the console's octagon marker. */
export function HealthDot({ status, latency }: HealthDotProps) {
    const state = status === 'ok' ? 'online' : status === 'error' ? 'error' : 'unknown';
    return <DSHealthDot state={state} latencyMs={latency} />;
}
