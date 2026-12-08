import { api } from '@/lib/api';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import type { ChangeRequestUpdate } from '@/lib/types';

/** Estimate, decline, start or finish a change request. */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug, id } = await params;
    try {
        const body = await req.json() as ChangeRequestUpdate;
        return NextResponse.json(await api.updateChangeRequest(slug, id, body));
    } catch (err: unknown) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 400 });
    }
}
