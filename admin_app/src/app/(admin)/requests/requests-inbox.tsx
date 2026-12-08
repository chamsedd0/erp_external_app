'use client';

import { useState } from 'react';
import type { ChangeRequest } from '@/lib/types';
import { DSTabs } from '@/components/ui/primitives';
import { ChangeRequestCard } from '@/components/change-request-card';

const FILTERS = [
    { value: 'todo', label: 'Needs you' },
    { value: 'waiting', label: 'With the client' },
    { value: 'closed', label: 'Done or declined' },
];

function bucket(r: ChangeRequest): string {
    if (r.status === 'submitted' || r.status === 'approved' || r.status === 'in_progress') return 'todo';
    if (r.status === 'estimated') return 'waiting';
    return 'closed';
}

export function RequestsInbox({ initial }: { initial: ChangeRequest[] }) {
    const [requests, setRequests] = useState(initial);
    const [filter, setFilter] = useState('todo');
    const shown = requests.filter(r => bucket(r) === filter);

    return (
        <>
            <DSTabs value={filter} onChange={setFilter} items={FILTERS.map(f => ({ ...f, label: `${f.label} · ${requests.filter(r => bucket(r) === f.value).length}` }))} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
                {shown.length === 0 && <div className="next-step"><span className="oct" />Nothing here.</div>}
                {shown.map(r => (
                    <ChangeRequestCard key={r.id} request={r} showCompany
                        onChanged={u => setRequests(list => list.map(x => (x.id === u.id ? u : x)))} />
                ))}
            </div>
        </>
    );
}
