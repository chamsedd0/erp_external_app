import { Sidebar } from '@/components/sidebar';
import { companyApi } from '@/lib/api';
import type { Me } from '@/lib/types';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
    const me = await companyApi<Me>('/me');
    return (
        <div style={{ display: 'flex', height: '100%' }}>
            <Sidebar companyName={me.company.name} adminName={me.admin.name} role={me.admin.role} />
            <main style={{ flex: 1, overflowY: 'auto' }}>{children}</main>
        </div>
    );
}
