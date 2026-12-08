'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Users, Smartphone, MapPin, ReceiptText, MessageSquareText, History, ShieldCheck, LogOut } from 'lucide-react';
import { ShadowMark } from './brand';
import { signOut } from '@/lib/actions';
import { CompanyRole, ROLE_LABEL, canSeeBilling } from '@/lib/types';

interface NavItem {
    href: string;
    label: string;
    icon: typeof Home;
    show: (role: CompanyRole) => boolean;
}

const NAV: NavItem[] = [
    { href: '/',          label: 'Home',              icon: Home,              show: () => true },
    { href: '/employees', label: 'Employees',         icon: Users,             show: () => true },
    { href: '/phones',    label: 'Phones',            icon: Smartphone,        show: () => true },
    { href: '/checkin',   label: 'Check-in rules',    icon: MapPin,            show: () => true },
    { href: '/billing',   label: 'Plan and billing',  icon: ReceiptText,       show: canSeeBilling },
    { href: '/requests',  label: 'Requests to Shadow', icon: MessageSquareText, show: () => true },
    { href: '/activity',  label: 'Activity',          icon: History,           show: () => true },
    { href: '/admins',    label: 'Admins',            icon: ShieldCheck,       show: role => role === 'owner' },
];

function isActive(pathname: string, href: string) {
    return href === '/' ? pathname === '/' : pathname.startsWith(href);
}

export function Sidebar({ companyName, adminName, role }: { companyName: string; adminName: string; role: CompanyRole }) {
    const pathname = usePathname();
    return (
        <aside className="sidebar">
            <div className="sidebar-brand">
                <ShadowMark />
                <div style={{ minWidth: 0 }}>
                    <div className="sidebar-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{companyName}</div>
                    <div className="sidebar-by">on Shadow</div>
                </div>
            </div>

            <nav aria-label="Main" className="sidebar-nav">
                {NAV.filter(item => item.show(role)).map(({ href, label, icon: Icon }) => {
                    const active = isActive(pathname, href);
                    return (
                        <Link key={href} href={href} className="side-link" data-active={active || undefined} aria-current={active ? 'page' : undefined}>
                            <Icon size={16} strokeWidth={1.5} />
                            <span>{label}</span>
                        </Link>
                    );
                })}
            </nav>

            <div className="sidebar-foot">
                <div className="sidebar-who">
                    <span className="oct" style={{ color: '#4CC38A' }} />
                    {adminName} · {ROLE_LABEL[role]}
                </div>
                <form action={signOut}>
                    <button type="submit" className="side-link" style={{ width: '100%', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit' }}>
                        <LogOut size={16} strokeWidth={1.5} />
                        <span>Sign out</span>
                    </button>
                </form>
            </div>
        </aside>
    );
}
