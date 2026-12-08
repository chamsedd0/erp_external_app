import { api } from '@/lib/api';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';

/** Unlink an employee's check-in phone so they can link a new one. */
export async function DELETE(
    _req: NextRequest,
    { params }: { params: Promise<{ slug: string; employeeId: string }> }
) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { slug, employeeId } = await params;
    const id = Number.parseInt(employeeId, 10);
    if (!Number.isInteger(id) || id <= 0) {
        return NextResponse.json({ error: 'Invalid employee id' }, { status: 400 });
    }
    try {
        return NextResponse.json(await api.resetAttendanceDevice(slug, id));
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
