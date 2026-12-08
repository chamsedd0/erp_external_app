import { api } from '@/lib/api';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';

type Ctx = { params: Promise<{ slug: string }> };

/** People from the client company who can use its company console. */
export async function GET(_req: NextRequest, { params }: Ctx) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    try {
        return NextResponse.json(await api.listCompanyAdmins(slug));
    } catch (err: unknown) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 });
    }
}

/** Add a company admin (usually the first owner). */
export async function POST(req: NextRequest, { params }: Ctx) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    try {
        const body = await req.json() as { name?: string; email?: string; role?: 'owner' | 'hr_admin' | 'viewer' };
        return NextResponse.json(await api.addCompanyAdmin(slug, { name: body.name ?? '', email: body.email ?? '', role: body.role ?? 'owner' }));
    } catch (err: unknown) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 400 });
    }
}
