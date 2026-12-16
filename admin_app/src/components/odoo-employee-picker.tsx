'use client';

import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { OdooEmployeeOption } from '@/lib/types';
import { DSField, DSSelectInput, DSTextInput } from '@/components/ui/primitives';

const SEARCH_DELAY_MS = 300;

type Props = {
    slug: string;
    value: string;
    onPick: (employee: OdooEmployeeOption | null) => void;
    /** Only list employees of this Odoo company. */
    companyId?: number;
};

function optionLabel(e: OdooEmployeeOption, showCompany: boolean): string {
    const detail = [e.work_email ?? e.job_title, showCompany ? e.company_name : null].filter(Boolean).join(' · ');
    return detail ? `${e.name} · ${detail}` : e.name;
}

/** Choose an employee straight from the client's Odoo: no ID, barcode or PIN to look up. */
export function OdooEmployeePicker({ slug, value, onPick, companyId }: Props) {
    const [query, setQuery] = useState('');
    const [employees, setEmployees] = useState<OdooEmployeeOption[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            setIsLoading(true);
            const params = new URLSearchParams();
            if (query.trim()) params.set('q', query.trim());
            if (companyId) params.set('company_id', String(companyId));
            const qs = params.toString();
            fetch(`/api/admin/odoo-employees/${slug}${qs ? `?${qs}` : ''}`, { signal: controller.signal })
                .then(async (res) => {
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error ?? 'Could not load employees from Odoo');
                    setEmployees(Array.isArray(data.employees) ? data.employees : []);
                    setError('');
                })
                .catch((err: unknown) => {
                    if (controller.signal.aborted) return;
                    setEmployees([]);
                    setError(err instanceof Error ? err.message : 'Could not load employees from Odoo');
                })
                .finally(() => {
                    if (!controller.signal.aborted) setIsLoading(false);
                });
        }, SEARCH_DELAY_MS);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [slug, query, companyId]);

    const placeholder = isLoading
        ? 'Loading employees…'
        : employees.length === 0 ? 'No employees found' : 'Choose an employee';
    const options = [
        { value: '', label: placeholder },
        ...employees.map((e) => ({ value: String(e.id), label: optionLabel(e, !companyId) })),
    ];
    const picked = employees.find((e) => String(e.id) === value);

    return (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 8, alignItems: 'start' }}>
            <DSField label="Search">
                <DSTextInput
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Name or work email"
                    leftIcon={<Search size={14} />}
                />
            </DSField>
            <DSField label="Employee" error={error || undefined} hint={picked && !picked.work_email ? 'No work email in Odoo: add one so they can sign in to the app.' : undefined}>
                <DSSelectInput
                    value={value}
                    onChange={(e) => onPick(employees.find((emp) => String(emp.id) === e.target.value) ?? null)}
                    options={options}
                    disabled={isLoading && employees.length === 0}
                />
            </DSField>
        </div>
    );
}
