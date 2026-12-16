import { api } from '@/lib/api';
import { requireAdmin } from '@/lib/require-admin';
import { NextRequest, NextResponse } from 'next/server';

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ slug: string }> }
) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    const query = req.nextUrl.searchParams.get('q') ?? '';
    const companyId = Number.parseInt(req.nextUrl.searchParams.get('company_id') ?? '', 10);
    try {
        return NextResponse.json(await api.listOdooEmployees(slug, query, Number.isInteger(companyId) && companyId > 0 ? companyId : undefined));
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Could not load employees from Odoo';
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
