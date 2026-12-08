'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { Gauge, Building2, ReceiptText, LogOut, Plus, MessageSquareText } from 'lucide-react';

const NAV_ITEMS = [
    { href: '/',        label: 'Overview',        icon: Gauge },
    { href: '/clients', label: 'Clients',         icon: Building2 },
    { href: '/requests', label: 'Requests',       icon: MessageSquareText },
    { href: '/billing', label: 'Billing & plans', icon: ReceiptText },
];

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

function isActive(pathname: string, href: string) {
    if (href === '/') return pathname === '/';
    return pathname.startsWith(href);
}

export function Sidebar() {
    const pathname = usePathname();

    return (
        <aside className="sidebar">
            <div className="sidebar-brand">
                <ShadowMark />
                <div style={{ minWidth: 0 }}>
                    <div className="sidebar-name">Shadow</div>
                    <div className="sidebar-by">by Octagon9</div>
                </div>
            </div>

            <Link href="/clients/new" className="sidebar-add">
                <Plus size={16} strokeWidth={1.5} />
                Add client
            </Link>

            <nav aria-label="Main" className="sidebar-nav">
                {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                    const active = isActive(pathname, href);
                    return (
                        <Link
                            key={href}
                            href={href}
                            className="side-link"
                            data-active={active || undefined}
                            aria-current={active ? 'page' : undefined}
                        >
                            <Icon size={16} strokeWidth={1.5} />
                            <span>{label}</span>
                        </Link>
                    );
                })}
            </nav>

            <div className="sidebar-foot">
                <div className="sidebar-who">
                    <span className="oct" style={{ color: '#4CC38A' }} />
                    Signed in as operator
                </div>
                <button
                    type="button"
                    className="side-link"
                    onClick={() => signOut({ callbackUrl: '/login' })}
                >
                    <LogOut size={16} strokeWidth={1.5} />
                    <span>Sign out</span>
                </button>
            </div>
        </aside>
    );
}
