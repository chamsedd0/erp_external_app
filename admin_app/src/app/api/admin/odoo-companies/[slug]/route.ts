import { api } from '@/lib/api';
import { requireAdmin } from '@/lib/require-admin';
import { NextRequest, NextResponse } from 'next/server';

export async function GET(
    _req: NextRequest,
    { params }: { params: Promise<{ slug: string }> }
) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    try {
        return NextResponse.json(await api.listOdooCompanies(slug));
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Could not load companies from Odoo';
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
