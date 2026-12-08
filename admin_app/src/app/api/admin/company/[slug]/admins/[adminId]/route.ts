import { api } from '@/lib/api';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ slug: string; adminId: string }> }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug, adminId } = await params;
    try {
        return NextResponse.json(await api.removeCompanyAdmin(slug, adminId));
    } catch (err: unknown) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 400 });
    }
}
