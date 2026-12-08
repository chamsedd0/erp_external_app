import Link from 'next/link';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import type { Tenant } from '@/lib/types';
import { ClientsTableClient } from './clients-table-client';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Clients' };

export default async function ClientsPage() {
    const tenants = await api.listTenants().catch(() => [] as Tenant[]);
    const active = tenants.filter((t) => t.subscription_status === 'active').length;

    return (
        <div className="page page-fade">
            <div className="page-head">
                <div>
                    <h1 className="page-title">Clients</h1>
                    <div className="page-sub">
                        Companies whose Odoo is connected to Shadow. {tenants.length} in total, {active} active.
                    </div>
                </div>
                <Link href="/clients/new" className="btn btn-primary">
                    <Plus size={16} strokeWidth={1.5} />
                    Add client
                </Link>
            </div>

            <ClientsTableClient tenants={tenants} />
        </div>
    );
}
