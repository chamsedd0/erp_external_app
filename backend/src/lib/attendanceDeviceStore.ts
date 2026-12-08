import { createHash, timingSafeEqual } from 'crypto';
import { redisDel, redisGet, redisScan, redisSetNX } from './redis';

/**
 * Binds an employee to ONE phone for mobile check-in / check-out.
 *
 * The phone generates a random secret and keeps it in the OS keystore behind
 * biometrics (Face ID / fingerprint). Only a SHA-256 of it is stored here. Every
 * punch must present the secret, which the phone can only read after a
 * successful biometric prompt — so a colleague who knows the employee's PIN
 * cannot punch for them from another phone, and a stolen JWT alone is useless.
 *
 * Re-binding to a new phone needs a platform admin reset (admin app).
 */

export interface AttendanceDeviceBinding {
    secret_hash: string;
    device_name?: string;
    platform?: string;
    enrolled_at: string;
}

const key = (tenantId: string, employeeId: number) => `shadow:t:${tenantId}:att_device:${employeeId}`;

export function hashDeviceSecret(secret: string): string {
    return createHash('sha256').update(secret, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
}

export const attendanceDeviceStore = {
    async get(tenantId: string, employeeId: number): Promise<AttendanceDeviceBinding | null> {
        const raw = await redisGet(key(tenantId, employeeId));
        if (!raw) return null;
        try {
            return JSON.parse(raw) as AttendanceDeviceBinding;
        } catch {
            return null;
        }
    },

    /**
     * Bind the phone. Returns false when the employee is already bound (to this
     * or another phone) — the caller decides how to report that.
     */
    async enroll(
        tenantId: string,
        employeeId: number,
        secret: string,
        meta: { device_name?: string; platform?: string } = {},
    ): Promise<boolean> {
        const binding: AttendanceDeviceBinding = {
            secret_hash: hashDeviceSecret(secret),
            device_name: meta.device_name?.slice(0, 80),
            platform: meta.platform?.slice(0, 20),
            enrolled_at: new Date().toISOString(),
        };
        return redisSetNX(key(tenantId, employeeId), JSON.stringify(binding));
    },

    /** True when `secret` belongs to the phone this employee is bound to. */
    async verify(tenantId: string, employeeId: number, secret: string): Promise<'ok' | 'not_enrolled' | 'mismatch'> {
        const binding = await attendanceDeviceStore.get(tenantId, employeeId);
        if (!binding) return 'not_enrolled';
        return safeEqualHex(binding.secret_hash, hashDeviceSecret(secret)) ? 'ok' : 'mismatch';
    },

    async reset(tenantId: string, employeeId: number): Promise<void> {
        await redisDel(key(tenantId, employeeId));
    },

    async list(tenantId: string): Promise<Array<{ employee_id: number } & Omit<AttendanceDeviceBinding, 'secret_hash'>>> {
        const keys = await redisScan(`shadow:t:${tenantId}:att_device:*`);
        const rows = await Promise.all(keys.map(async k => {
            const employeeId = Number(k.split(':').pop());
            const raw = await redisGet(k).catch(() => null);
            if (!raw || !Number.isInteger(employeeId)) return null;
            try {
                const { secret_hash: _omit, ...rest } = JSON.parse(raw) as AttendanceDeviceBinding;
                return { employee_id: employeeId, ...rest };
            } catch {
                return null;
            }
        }));
        return rows.filter(Boolean).sort((a, b) => a!.employee_id - b!.employee_id) as any;
    },
};
