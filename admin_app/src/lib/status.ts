/** Client status labels and plain-language meanings, shared by server and client components. */

export type StatusKey = 'active' | 'trial' | 'overdue' | 'suspended' | 'cancelled' | 'draft';

export const STATUS_META: Record<StatusKey, { label: string; color: string; meaning: string }> = {
    active:    { label: 'Active',          color: 'var(--pos)',    meaning: 'Paying, employees can use the app' },
    trial:     { label: 'Trial',           color: 'var(--accent)', meaning: 'Free period, not billed yet' },
    overdue:   { label: 'Payment overdue', color: 'var(--neg)',    meaning: 'Renewal date passed without payment' },
    suspended: { label: 'Suspended',       color: 'var(--warn)',   meaning: 'App access paused until paid' },
    cancelled: { label: 'Cancelled',       color: 'var(--text-3)', meaning: 'No longer a client' },
    draft:     { label: 'Setup pending',   color: 'var(--text-3)', meaning: 'Setup not finished, see the checklist' },
};

export function statusMeta(status: string) {
    return STATUS_META[status as StatusKey] ?? { label: status, color: 'var(--text-3)', meaning: '' };
}
