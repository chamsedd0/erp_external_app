'use client';

import { useEffect, useState } from 'react';
import { Building2, CheckCircle2, CircleDashed, Plus } from 'lucide-react';
import type { OdooCompany } from '@/lib/types';
import { Btn } from '@/components/ui/primitives';

type Props = {
    slug: string;
    /** Company ids that already have a chosen test employee. */
    coveredCompanyIds: Set<number>;
    onAddRowPerCompany: (companies: OdooCompany[]) => void;
};

/**
 * Lists the companies in the client's Odoo that have employees, and which of
 * them already have a test employee. Shown only for groups with 2+ companies.
 */
export function GoLiveCompanies({ slug, coveredCompanyIds, onAddRowPerCompany }: Props) {
    const [companies, setCompanies] = useState<OdooCompany[] | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        fetch(`/api/admin/odoo-companies/${slug}`, { signal: controller.signal })
            .then(async (res) => {
                const data = await res.json();
                if (!res.ok) throw new Error(data.error ?? 'Could not load companies from Odoo');
                setCompanies((data.companies as OdooCompany[]).filter(c => c.has_employees));
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return;
                setError(err instanceof Error ? err.message : 'Could not load companies from Odoo');
            });
        return () => controller.abort();
    }, [slug]);

    if (error) {
        return <div style={{ fontSize: 13, color: 'var(--warn)', marginBottom: 14 }}>Companies could not be loaded: {error}</div>;
    }
    if (!companies || companies.length <= 1) return null;

    const missing = companies.filter(c => !coveredCompanyIds.has(c.id));
    const allCovered = missing.length === 0;

    return (
        <div style={{
            marginBottom: 16, padding: 14, borderRadius: 10,
            background: allCovered ? 'var(--pos-soft)' : 'var(--warn-soft)',
            border: `1px solid ${allCovered ? 'var(--pos-line)' : 'var(--warn-line)'}`,
        }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
                <Building2 size={18} color={allCovered ? 'var(--pos)' : 'var(--warn)'} style={{ marginTop: 2 }} />
                <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: allCovered ? 'var(--pos)' : 'var(--warn)' }}>
                        {allCovered
                            ? `All ${companies.length} companies have a test employee`
                            : `${companies.length - missing.length} of ${companies.length} companies have a test employee`}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 2 }}>
                        This client has several companies in Odoo. Test one employee from each company that will use the app.
                    </div>
                </div>
                {!allCovered && (
                    <Btn size="sm" leftIcon={<Plus size={13} />} onClick={() => onAddRowPerCompany(missing)}>
                        Add one employee per company
                    </Btn>
                )}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {companies.map(c => {
                    const covered = coveredCompanyIds.has(c.id);
                    return (
                        <span key={c.id} style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 999,
                            fontSize: 12, fontWeight: 500, background: 'var(--surface)',
                            border: `1px solid ${covered ? 'var(--pos-line)' : 'var(--line)'}`,
                            color: covered ? 'var(--pos)' : 'var(--text-2)',
                        }}>
                            {covered ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />}
                            {c.name}
                        </span>
                    );
                })}
            </div>
        </div>
    );
}
