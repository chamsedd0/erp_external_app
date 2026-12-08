import { api } from '@/lib/api';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';

/** Odoo readiness + phones linked for check-in. */
export async function GET(
    _req: NextRequest,
    { params }: { params: Promise<{ slug: string }> }
) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    try {
        return NextResponse.json(await api.getAttendance(slug));
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}

/** Add the "Attendance radius (m)" field to Odoo contacts. */
export async function POST(
    _req: NextRequest,
    { params }: { params: Promise<{ slug: string }> }
) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug } = await params;
    try {
        return NextResponse.json(await api.setupAttendanceRadiusField(slug));
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 400 });
    }
}
