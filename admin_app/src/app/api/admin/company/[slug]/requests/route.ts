import { api } from '@/lib/api';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';

/** Change requests sent by one client company. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    try {
        const { requests } = await api.listChangeRequests();
        return NextResponse.json({ requests: requests.filter(r => r.tenantId === slug) });
    } catch (err: unknown) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 });
    }
}
