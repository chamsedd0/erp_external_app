import Link from 'next/link';
import { api } from '@/lib/api';
import { TenantForm } from '@/components/tenant-form';
import { ChevronLeft } from 'lucide-react';

export const metadata = { title: 'Add client' };

export default async function NewClientPage() {
    const plans = await api.listPlans().catch(() => []);

    return (
        <div className="page page-fade" style={{ maxWidth: 1080 }}>
            <Link href="/clients" className="back-link">
                <ChevronLeft size={16} strokeWidth={1.5} />
                Clients
            </Link>
            <div className="page-head" style={{ display: 'block' }}>
                <h1 className="page-title">Add client</h1>
                <div className="page-sub">Register the company, connect its Odoo and choose a plan. You can save it as setup pending and finish the Odoo part later.</div>
            </div>
            <TenantForm isNew plans={plans} />
        </div>
    );
}
