import { randomUUID } from 'crypto';
import { redisDel, redisDelIfValue, redisGet, redisSAdd, redisSetNX, redisSMembers, redisSRem, redisSet } from './redis';
import { normalizeOdooDb, normalizeOdooUrl } from './odooTarget';

const TENANTS_KEY = 'shadow:tenants';
const TENANT_INDEX_KEY = 'shadow:tenant_slugs';
const SUBSCRIPTION_LOCK_KEY = 'shadow:subscription_number_lock';
const tenantKey = (slug: string) => `shadow:tenant:${slug}`;

export interface TenantConfig {
    // ── Odoo connection ───────────────────────────────────────────────────────
    name: string;
    hr_email: string;
    odoo_url: string;
    odoo_db: string;
    odoo_username: string;
    odoo_password: string;

    // ── Primary contact ───────────────────────────────────────────────────────
    contact_name: string;
    contact_email: string;
    contact_phone?: string;

    // ── Subscription / billing ────────────────────────────────────────────────
    subscription_plan: string;    // plan id — 'starter' | 'professional' | 'enterprise' or any custom plan
    subscription_status: 'trial' | 'active' | 'overdue' | 'suspended' | 'cancelled' | 'draft';
    subscription_start: string;   // 'YYYY-MM-DD'
    subscription_renewal: string; // 'YYYY-MM-DD' — next billing date
    monthly_amount: number;       // USD/month
    max_employees?: number;       // plan seat cap; per-user billing uses app registrations

    // ── Admin flags ───────────────────────────────────────────────────────────
    enabled: boolean;
    created_at: string;           // ISO timestamp
    notes?: string;

    // ── Identity ──────────────────────────────────────────────────────────────
    subscription_number?: string;   // 'SP-00001' — employee-facing login code (auto-generated)
    billing_frequency?: 'monthly' | 'quarterly' | 'yearly';

    // ── Mobile check-in / check-out ───────────────────────────────────────────
    /** Only allow punching inside the radius of the employee's work address. */
    attendance_geofence_enabled?: boolean;
    /** Radius used when the Odoo contact has no radius of its own (metres). */
    attendance_default_radius_m?: number;
    /** Require Face ID / fingerprint on a phone bound to the employee. */
    attendance_require_biometric?: boolean;
}

/**
 * Apply safe defaults for any new fields that may be missing on existing tenants
 * (backwards-compatible migration).
 */
export function applyTenantDefaults(raw: Partial<TenantConfig>): TenantConfig {
    // Normalised on every read and save, so a mistyped URL or database name
    // (e.g. "<name>.dev" on Odoo.sh) is corrected for saved tenants too.
    const odooUrl = normalizeOdooUrl(raw.odoo_url ?? '');
    return {
        name: raw.name ?? '',
        hr_email: raw.hr_email ?? '',
        odoo_url: odooUrl,
        odoo_db: normalizeOdooDb(raw.odoo_db ?? '', odooUrl),
        odoo_username: raw.odoo_username ?? '',
        odoo_password: raw.odoo_password ?? '',

        contact_name: raw.contact_name ?? '',
        contact_email: raw.contact_email ?? raw.hr_email ?? '',
        contact_phone: raw.contact_phone,

        subscription_plan: raw.subscription_plan ?? 'starter',
        subscription_status: raw.subscription_status ?? 'active',
        subscription_start: raw.subscription_start ?? new Date().toISOString().split('T')[0],
        subscription_renewal: raw.subscription_renewal ?? '',
        monthly_amount: raw.monthly_amount ?? 0,
        max_employees: raw.max_employees ?? 0,

        enabled: raw.enabled ?? true,
        created_at: raw.created_at ?? new Date().toISOString(),
        notes: raw.notes,

        subscription_number: raw.subscription_number ?? '',
        billing_frequency: raw.billing_frequency ?? 'monthly',

        attendance_geofence_enabled: raw.attendance_geofence_enabled ?? true,
        attendance_default_radius_m: raw.attendance_default_radius_m ?? 100,
        attendance_require_biometric: raw.attendance_require_biometric ?? true,
    };
}

/**
 * Calculate the next visible subscription number in SP-XXXXX format.
 * Call this while holding withSubscriptionNumberLock when assigning a tenant.
 */
export async function generateSubscriptionNumber(): Promise<string> {
    const next = highestExistingSubscriptionNumber(await tenantStore.listTenants()) + 1;
    return `SP-${String(next).padStart(5, '0')}`;
}

export async function withSubscriptionNumberLock<T>(work: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const deadline = Date.now() + 10_000;

    while (Date.now() < deadline) {
        if (await redisSetNX(SUBSCRIPTION_LOCK_KEY, token, 15)) {
            try {
                return await work();
            } finally {
                await redisDelIfValue(SUBSCRIPTION_LOCK_KEY, token).catch(() => undefined);
            }
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    throw new Error('Could not acquire subscription number lock');
}

/**
 * Resolve any external tenant code (SP-XXXXX or raw slug) to the internal slug.
 * Returns null if nothing matches.
 *
 * Resolution order:
 *   1. Direct slug match — fast path, keeps backward compat for old clients sending slugs
 *   2. subscription_number scan — for new clients sending SP-XXXXX codes
 */
export async function resolveToSlug(code: string): Promise<string | null> {
    const all = await readAll();
    // Fast path: exact slug match (old clients, admin tooling)
    if (all[code]) return code;
    if (all[code.trim().toLowerCase()]) return code.trim().toLowerCase();
    // SP number path: case-insensitive scan
    const normalised = code.trim().toUpperCase();
    const match = Object.entries(all).find(
        ([, cfg]) => cfg.subscription_number?.toUpperCase() === normalised
    );
    return match ? match[0] : null;
}

async function readAll(): Promise<Record<string, TenantConfig>> {
    const indexed = await readIndexedTenants();
    if (Object.keys(indexed).length > 0) return indexed;

    try {
        const raw = await redisGet(TENANTS_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, Partial<TenantConfig>>;
        // Normalise every entry so callers always get a fully-shaped object
        return Object.fromEntries(
            Object.entries(parsed).map(([slug, cfg]) => [slug, applyTenantDefaults(cfg)])
        );
    } catch {
        return {};
    }
}

function highestExistingSubscriptionNumber(all: Record<string, TenantConfig>): number {
    const nums = Object.values(all)
        .map(t => t.subscription_number)
        .filter(Boolean)
        .map(n => parseInt((n as string).replace('SP-', ''), 10))
        .filter(n => !isNaN(n));
    return nums.length > 0 ? Math.max(...nums) : 0;
}

async function readIndexedTenants(): Promise<Record<string, TenantConfig>> {
    try {
        const slugs = await redisSMembers(TENANT_INDEX_KEY);
        if (!slugs || slugs.length === 0) return {};

        const entries = await Promise.all(
            slugs.map(async slug => {
                const raw = await redisGet(tenantKey(slug));
                if (!raw) return null;
                return [slug, applyTenantDefaults(JSON.parse(raw) as Partial<TenantConfig>)] as const;
            })
        );

        return Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, TenantConfig]>);
    } catch {
        return {};
    }
}

async function readLegacyRaw(): Promise<Record<string, any>> {
    try {
        const raw = await redisGet(TENANTS_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

export const tenantStore = {
    getTenant: async (slug: string): Promise<TenantConfig | null> => {
        try {
            const raw = await redisGet(tenantKey(slug));
            if (raw) {
                const parsed = JSON.parse(raw) as Partial<TenantConfig>;
                if ('name' in parsed || 'odoo_url' in parsed || 'subscription_status' in parsed) {
                    return applyTenantDefaults(parsed);
                }
            }
        } catch { /* fall through to legacy blob */ }
        const legacy = await readAll();
        return legacy[slug] ?? null;
    },

    saveTenant: async (slug: string, cfg: TenantConfig): Promise<void> => {
        const existingRaw = await redisGet(tenantKey(slug)).catch(() => null);
        const legacyRaw = await readLegacyRaw();
        const existing = existingRaw ? JSON.parse(existingRaw) as Partial<TenantConfig> : legacyRaw[slug] as Partial<TenantConfig> | undefined;
        const next = {
            ...cfg,
            created_at: existing?.created_at ?? cfg.created_at ?? new Date().toISOString(),
        };
        await redisSet(tenantKey(slug), JSON.stringify(next));
        await redisSAdd(TENANT_INDEX_KEY, slug);

        // Keep the legacy blob in sync for one release so old deployments do not go blind.
        legacyRaw[slug] = next;
        await redisSet(TENANTS_KEY, JSON.stringify(legacyRaw));
    },

    deleteTenant: async (slug: string): Promise<void> => {
        await redisDel(tenantKey(slug));
        await redisSRem(TENANT_INDEX_KEY, slug);

        const rawAll = await readLegacyRaw();
        delete rawAll[slug];
        await redisSet(TENANTS_KEY, JSON.stringify(rawAll));
    },

    listTenants: async (): Promise<Record<string, TenantConfig>> => {
        return readAll();
    },
};
