import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

/**
 * Server-side client for the Shadow company API. The company token lives in an
 * httpOnly cookie and never reaches browser JavaScript. The company itself is
 * decided by the token on the API side, so nothing here passes a company id.
 */

export const SESSION_COOKIE = 'shadow_company_session';
export const SESSION_MAX_AGE = 10 * 60 * 60; // matches the API token lifetime

export function apiBase(): string {
    const base = process.env.COMPANY_API_URL;
    if (!base) throw new Error('COMPANY_API_URL is not set');
    return base.replace(/\/$/, '');
}

export class ApiError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

async function readError(res: Response): Promise<string> {
    try {
        const body = await res.json() as { error?: string };
        return body.error ?? `Request failed (${res.status})`;
    } catch {
        return `Request failed (${res.status})`;
    }
}

/** Call the API with the signed-in admin's token. Sends to /login when signed out. */
export async function companyApi<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) redirect('/login');
    const res = await fetch(`${apiBase()}/company${path}`, {
        ...init,
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...init.headers },
    });
    if (res.status === 401) redirect('/login?expired=1');
    if (!res.ok) throw new ApiError(res.status, await readError(res));
    return res.json() as Promise<T>;
}

/** Public sign-in calls (no token yet). */
export async function publicApi<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${apiBase()}/company${path}`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!res.ok) throw new ApiError(res.status, await readError(res));
    return res.json() as Promise<T>;
}
