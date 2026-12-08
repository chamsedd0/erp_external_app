/** The portal arch from the app icon, drawn flat in one colour. */
export function ShadowMark({ size = 24 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <rect width="24" height="24" rx="6" fill="#2563EB" />
            <path d="M7.5 18V11a4.5 4.5 0 0 1 9 0v7" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            <circle cx="12" cy="6.2" r="1.3" fill="#FFFFFF" />
        </svg>
    );
}

export function fmtDate(value?: string | null): string {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function fmtDateTime(value?: string | null): string {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function fmtMoney(amount: number): string {
    return `$${Math.round(amount).toLocaleString('en-US')}`;
}

export function daysFromNow(value?: string | null): number | null {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return null;
    return Math.ceil((date.getTime() - Date.now()) / 86_400_000);
}
