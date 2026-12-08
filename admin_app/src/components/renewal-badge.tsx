import { DSRenewalBadge } from './ui/primitives';

/** Kept as a named export for older call sites. */
export function RenewalBadge({ date }: { date: string }) {
    return <DSRenewalBadge date={date} />;
}
