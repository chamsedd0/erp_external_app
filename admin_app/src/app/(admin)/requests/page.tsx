import { api } from '@/lib/api';
import { DSPageHeader } from '@/components/ui/primitives';
import { RequestsInbox } from './requests-inbox';

export const metadata = { title: 'Requests' };

export default async function RequestsPage() {
    let requests: Awaited<ReturnType<typeof api.listChangeRequests>>['requests'] = [];
    let error = '';
    try {
        requests = (await api.listChangeRequests()).requests;
    } catch (e: unknown) {
        error = e instanceof Error ? e.message : 'Could not load requests';
    }
    const waiting = requests.filter(r => r.status === 'submitted').length;

    return (
        <div className="page page-fade">
            <DSPageHeader
                title="Requests"
                subtitle={waiting ? `${waiting} waiting for an estimate from you` : 'Changes and problems sent by client companies from their console'}
            />
            {error ? <div className="next-step next-step-neg"><span className="oct" />{error}</div> : <RequestsInbox initial={requests} />}
        </div>
    );
}
