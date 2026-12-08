'use server';

import { cookies } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, companyApi, publicApi, SESSION_COOKIE, SESSION_MAX_AGE } from './api';

export interface ActionState {
    ok?: boolean;
    error?: string;
    message?: string;
    /** Step of the sign-in form, or a one-time value to show (invite code). */
    step?: 'code';
    company_code?: string;
    email?: string;
    value?: string;
}

function field(form: FormData, name: string): string {
    const v = form.get(name);
    return typeof v === 'string' ? v.trim() : '';
}

function failed(error: unknown): ActionState {
    unstable_rethrow(error);
    if (error instanceof ApiError) return { error: error.message };
    return { error: 'Shadow could not be reached. Try again in a moment.' };
}

// ── Sign-in ───────────────────────────────────────────────────────────────────

export async function requestCode(_prev: ActionState, form: FormData): Promise<ActionState> {
    const company_code = field(form, 'company_code');
    const email = field(form, 'email');
    if (!company_code || !email) return { error: 'Enter your company code and work email.' };
    try {
        const res = await publicApi<{ message: string }>('/auth/request-code', { company_code, email });
        return { step: 'code', company_code, email, message: res.message };
    } catch (error) {
        return failed(error);
    }
}

export async function verifyCode(prev: ActionState, form: FormData): Promise<ActionState> {
    const company_code = field(form, 'company_code');
    const email = field(form, 'email');
    const code = field(form, 'code');
    try {
        const res = await publicApi<{ token: string }>('/auth/verify', { company_code, email, code });
        (await cookies()).set(SESSION_COOKIE, res.token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: SESSION_MAX_AGE,
            path: '/',
        });
    } catch (error) {
        return { ...prev, step: 'code', company_code, email, ...failed(error) };
    }
    redirect('/');
}

export async function signOut(): Promise<void> {
    (await cookies()).delete(SESSION_COOKIE);
    redirect('/login');
}

// ── Employees and phones ──────────────────────────────────────────────────────

export async function inviteEmployee(_prev: ActionState, form: FormData): Promise<ActionState> {
    const id = Number(field(form, 'employee_id'));
    try {
        const res = await companyApi<{ invite_code: string; name: string | null; expires_at: string }>(`/employees/${id}/invite`, { method: 'POST' });
        revalidatePath('/employees');
        return { ok: true, value: res.invite_code, message: `Give ${res.name ?? 'the employee'} this code to activate the app. It works for 24 hours.` };
    } catch (error) {
        return failed(error);
    }
}

export async function removeAccess(_prev: ActionState, form: FormData): Promise<ActionState> {
    const id = Number(field(form, 'employee_id'));
    try {
        await companyApi(`/employees/${id}/access`, { method: 'DELETE' });
        revalidatePath('/employees');
        return { ok: true, message: 'Access removed. They can be invited again later.' };
    } catch (error) {
        return failed(error);
    }
}

export async function releasePhone(_prev: ActionState, form: FormData): Promise<ActionState> {
    const id = Number(field(form, 'employee_id'));
    try {
        await companyApi(`/phones/${id}`, { method: 'DELETE' });
        revalidatePath('/phones');
        return { ok: true, message: 'Phone released. The employee can check in from a new phone.' };
    } catch (error) {
        return failed(error);
    }
}

// ── Check-in rules ────────────────────────────────────────────────────────────

export async function saveCheckin(_prev: ActionState, form: FormData): Promise<ActionState> {
    const radius = Number(field(form, 'default_radius_m'));
    if (!Number.isInteger(radius) || radius < 20 || radius > 5000) return { error: 'The radius must be between 20 and 5,000 metres.' };
    try {
        await companyApi('/checkin', {
            method: 'PUT',
            body: JSON.stringify({
                geofence_enabled: form.get('geofence_enabled') === 'on',
                require_biometric: form.get('require_biometric') === 'on',
                default_radius_m: radius,
            }),
        });
        revalidatePath('/checkin');
        return { ok: true, message: 'Saved. The app uses the new rules from the next check-in.' };
    } catch (error) {
        return failed(error);
    }
}

// ── Requests to Shadow ────────────────────────────────────────────────────────

export async function sendRequest(_prev: ActionState, form: FormData): Promise<ActionState> {
    const title = field(form, 'title');
    if (title.length < 3) return { error: 'Give the request a short title.' };
    try {
        await companyApi('/requests', {
            method: 'POST',
            body: JSON.stringify({ kind: field(form, 'kind') || 'change', title, details: field(form, 'details') }),
        });
        revalidatePath('/requests');
        revalidatePath('/');
        return { ok: true, message: 'Sent. Shadow replies with an estimate before any paid work starts.' };
    } catch (error) {
        return failed(error);
    }
}

export async function decideRequest(_prev: ActionState, form: FormData): Promise<ActionState> {
    const id = field(form, 'request_id');
    const decision = field(form, 'decision') === 'approve' ? 'approve' : 'decline';
    try {
        await companyApi(`/requests/${encodeURIComponent(id)}/${decision}`, { method: 'POST', body: JSON.stringify({}) });
        revalidatePath('/requests');
        revalidatePath('/');
        return { ok: true, message: decision === 'approve' ? 'Approved. Shadow will schedule the work.' : 'Declined.' };
    } catch (error) {
        return failed(error);
    }
}

// ── Admins ────────────────────────────────────────────────────────────────────

export async function addAdmin(_prev: ActionState, form: FormData): Promise<ActionState> {
    try {
        await companyApi('/admins', {
            method: 'POST',
            body: JSON.stringify({ name: field(form, 'name'), email: field(form, 'email'), role: field(form, 'role') || 'hr_admin' }),
        });
        revalidatePath('/admins');
        return { ok: true, message: 'Added. They sign in with their email and the company code.' };
    } catch (error) {
        return failed(error);
    }
}

export async function removeAdmin(_prev: ActionState, form: FormData): Promise<ActionState> {
    try {
        await companyApi(`/admins/${encodeURIComponent(field(form, 'admin_id'))}`, { method: 'DELETE' });
        revalidatePath('/admins');
        return { ok: true, message: 'Removed. Their session ends at once.' };
    } catch (error) {
        return failed(error);
    }
}
