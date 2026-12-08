import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api } from '@/lib/api';
import { TenantForm } from '@/components/tenant-form';
import { ChevronLeft } from 'lucide-react';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    return { title: `Edit ${slug}` };
}

export default async function EditClientPage({
    params,
}: {
    params: Promise<{ slug: string }>;
}) {
    const { slug } = await params;
    const [tenant, plans] = await Promise.all([
        api.getTenant(slug).catch(() => null),
        api.listPlans().catch(() => []),
    ]);
    if (!tenant) notFound();

    return (
        <div className="page page-fade" style={{ maxWidth: 1080 }}>
            <Link href={`/clients/${slug}`} className="back-link">
                <ChevronLeft size={16} strokeWidth={1.5} />
                {tenant.name.trim()}
            </Link>
            <div className="page-head" style={{ display: 'block' }}>
                <h1 className="page-title">
                    Edit {tenant.name.trim()}
                </h1>
                <div className="page-sub">Odoo connection, contact person and subscription</div>
            </div>
            <TenantForm tenant={tenant} plans={plans} />
        </div>
    );
}
