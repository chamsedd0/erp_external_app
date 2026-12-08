import crypto from 'crypto';
import { config } from '../config';
import { redisDel, redisGet, redisLPush, redisLRange, redisSet, redisTrim } from './redis';

/**
 * Storage for the company console: the people who run a client company's side
 * of Shadow (owners, HR admins, viewers), their one-time sign-in codes, change
 * requests sent to Shadow, and the company's own audit log.
 *
 * Every key is prefixed with the company's tenant id, so nothing here can be
 * read across companies by a key mix-up.
 */

export type CompanyRole = 'owner' | 'hr_admin' | 'viewer';
export const COMPANY_ROLES: readonly CompanyRole[] = ['owner', 'hr_admin', 'viewer'];

export interface CompanyAdmin {
    id: string;
    tenantId: string;
    email: string;
    name: string;
    role: CompanyRole;
    createdAt: string;
    createdBy: string;
    lastSignInAt?: string;
}

export type ChangeRequestKind = 'change' | 'problem' | 'seats' | 'plan';
export type ChangeRequestStatus = 'submitted' | 'estimated' | 'approved' | 'declined' | 'in_progress' | 'done';

export interface ChangeRequestEvent {
    at: string;
    by: string;
    action: string;
    note?: string;
}

export interface ChangeRequest {
    id: string;
    tenantId: string;
    kind: ChangeRequestKind;
    title: string;
    details: string;
    status: ChangeRequestStatus;
    estimate?: { hours?: number; amount: number; note?: string };
    createdAt: string;
    createdBy: { id: string; name: string };
    updatedAt: string;
    history: ChangeRequestEvent[];
}

export interface CompanyAuditEvent {
    id: string;
    timestamp: string;
    actor: string;
    action: string;
    details?: Record<string, unknown>;
}

const CODE_TTL_SECONDS = 10 * 60;
const CODE_RESEND_SECONDS = 60;
const CODE_MAX_ATTEMPTS = 5;
const AUDIT_MAX = 500;

const adminsKey = (tenantId: string) => `shadow:t:${tenantId}:company:admins`;
const requestsKey = (tenantId: string) => `shadow:t:${tenantId}:company:requests`;
const auditKey = (tenantId: string) => `shadow:t:${tenantId}:company_audit`;
const codeKey = (tenantId: string, email: string) => `shadow:t:${tenantId}:company:code:${hmac(normaliseEmail(email))}`;

function hmac(value: string): string {
    return crypto.createHmac('sha256', config.portalAuthSecret).update(value).digest('hex');
}

export function normaliseEmail(email: string): string {
    return email.trim().toLowerCase();
}

async function readJsonArray<T>(key: string): Promise<T[]> {
    const raw = await redisGet(key);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed as T[] : [];
    } catch {
        return [];
    }
}

interface StoredCode {
    codeHash: string;
    attempts: number;
    sentAt: number;
    expiresAt: number;
}

export type CodeCheck = 'ok' | 'invalid' | 'expired' | 'locked';

export const companyConsoleStore = {
    // ── Admins ────────────────────────────────────────────────────────────────
    async listAdmins(tenantId: string): Promise<CompanyAdmin[]> {
        return readJsonArray<CompanyAdmin>(adminsKey(tenantId));
    },

    async getAdmin(tenantId: string, adminId: string): Promise<CompanyAdmin | null> {
        const admins = await this.listAdmins(tenantId);
        return admins.find(a => a.id === adminId) ?? null;
    },

    async findAdminByEmail(tenantId: string, email: string): Promise<CompanyAdmin | null> {
        const wanted = normaliseEmail(email);
        const admins = await this.listAdmins(tenantId);
        return admins.find(a => a.email === wanted) ?? null;
    },

    async addAdmin(tenantId: string, input: { email: string; name: string; role: CompanyRole; createdBy: string }): Promise<CompanyAdmin> {
        const admins = await this.listAdmins(tenantId);
        const email = normaliseEmail(input.email);
        if (admins.some(a => a.email === email)) {
            throw Object.assign(new Error('This email is already a company admin.'), { statusCode: 409 });
        }
        const admin: CompanyAdmin = {
            id: crypto.randomUUID(),
            tenantId,
            email,
            name: input.name.trim(),
            role: input.role,
            createdAt: new Date().toISOString(),
            createdBy: input.createdBy,
        };
        await redisSet(adminsKey(tenantId), JSON.stringify([...admins, admin]));
        return admin;
    },

    async updateAdmin(tenantId: string, adminId: string, patch: Partial<Pick<CompanyAdmin, 'role' | 'name' | 'lastSignInAt'>>): Promise<CompanyAdmin | null> {
        const admins = await this.listAdmins(tenantId);
        const current = admins.find(a => a.id === adminId);
        if (!current) return null;
        const updated: CompanyAdmin = { ...current, ...patch };
        await redisSet(adminsKey(tenantId), JSON.stringify(admins.map(a => (a.id === adminId ? updated : a))));
        return updated;
    },

    async removeAdmin(tenantId: string, adminId: string): Promise<boolean> {
        const admins = await this.listAdmins(tenantId);
        const remaining = admins.filter(a => a.id !== adminId);
        if (remaining.length === admins.length) return false;
        await redisSet(adminsKey(tenantId), JSON.stringify(remaining));
        return true;
    },

    // ── One-time sign-in codes ────────────────────────────────────────────────
    /** Returns the plain code, or null when one was sent less than a minute ago. */
    async createCode(tenantId: string, email: string): Promise<string | null> {
        const key = codeKey(tenantId, email);
        const existingRaw = await redisGet(key);
        if (existingRaw) {
            const existing = JSON.parse(existingRaw) as StoredCode;
            if (Date.now() - existing.sentAt < CODE_RESEND_SECONDS * 1000) return null;
        }
        const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
        const stored: StoredCode = {
            codeHash: hmac(code),
            attempts: 0,
            sentAt: Date.now(),
            expiresAt: Date.now() + CODE_TTL_SECONDS * 1000,
        };
        await redisSet(key, JSON.stringify(stored), CODE_TTL_SECONDS);
        return code;
    },

    async checkCode(tenantId: string, email: string, code: string): Promise<CodeCheck> {
        const key = codeKey(tenantId, email);
        const raw = await redisGet(key);
        if (!raw) return 'expired';
        const stored = JSON.parse(raw) as StoredCode;
        if (Date.now() > stored.expiresAt) {
            await redisDel(key);
            return 'expired';
        }
        if (stored.attempts >= CODE_MAX_ATTEMPTS) {
            await redisDel(key);
            return 'locked';
        }
        const expected = Buffer.from(stored.codeHash);
        const actual = Buffer.from(hmac(code.trim()));
        const matches = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
        if (!matches) {
            const ttl = Math.max(1, Math.ceil((stored.expiresAt - Date.now()) / 1000));
            await redisSet(key, JSON.stringify({ ...stored, attempts: stored.attempts + 1 }), ttl);
            return 'invalid';
        }
        await redisDel(key);
        return 'ok';
    },

    // ── Change requests ───────────────────────────────────────────────────────
    async listRequests(tenantId: string): Promise<ChangeRequest[]> {
        const requests = await readJsonArray<ChangeRequest>(requestsKey(tenantId));
        return [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async getRequest(tenantId: string, requestId: string): Promise<ChangeRequest | null> {
        const requests = await readJsonArray<ChangeRequest>(requestsKey(tenantId));
        return requests.find(r => r.id === requestId) ?? null;
    },

    async createRequest(tenantId: string, input: { kind: ChangeRequestKind; title: string; details: string; createdBy: { id: string; name: string } }): Promise<ChangeRequest> {
        const requests = await readJsonArray<ChangeRequest>(requestsKey(tenantId));
        const now = new Date().toISOString();
        const request: ChangeRequest = {
            id: crypto.randomUUID(),
            tenantId,
            kind: input.kind,
            title: input.title.trim(),
            details: input.details.trim(),
            status: 'submitted',
            createdAt: now,
            createdBy: input.createdBy,
            updatedAt: now,
            history: [{ at: now, by: input.createdBy.name, action: 'submitted' }],
        };
        await redisSet(requestsKey(tenantId), JSON.stringify([...requests, request]));
        return request;
    },

    async saveRequest(tenantId: string, request: ChangeRequest): Promise<void> {
        const requests = await readJsonArray<ChangeRequest>(requestsKey(tenantId));
        await redisSet(requestsKey(tenantId), JSON.stringify(requests.map(r => (r.id === request.id ? request : r))));
    },

    // ── Audit log ─────────────────────────────────────────────────────────────
    async logEvent(tenantId: string, event: Omit<CompanyAuditEvent, 'id' | 'timestamp'>): Promise<void> {
        const entry: CompanyAuditEvent = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), ...event };
        await Promise.resolve(redisLPush(auditKey(tenantId), JSON.stringify(entry))).catch(() => undefined);
        await Promise.resolve(redisTrim(auditKey(tenantId), 0, AUDIT_MAX - 1)).catch(() => undefined);
    },

    async listEvents(tenantId: string, limit = 100): Promise<CompanyAuditEvent[]> {
        const raw = await Promise.resolve(redisLRange(auditKey(tenantId), 0, Math.max(0, limit - 1))).catch(() => [] as string[]);
        return (raw ?? []).flatMap(line => {
            try { return [JSON.parse(line) as CompanyAuditEvent]; } catch { return []; }
        });
    },
};

/** Moves a request may make, and who may make them. */
export const REQUEST_TRANSITIONS: Record<ChangeRequestStatus, ChangeRequestStatus[]> = {
    submitted: ['estimated', 'declined'],
    estimated: ['approved', 'declined', 'estimated'],
    approved: ['in_progress', 'done'],
    declined: [],
    in_progress: ['done'],
    done: [],
};
