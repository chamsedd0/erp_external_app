/**
 * The four steps that take a new client from "added" to "employees on the app".
 * One source of truth for the client page checklist and the Overview's
 * "Needs attention" list, so both always say the same thing.
 */
import type { Tenant } from './types';

export type SetupStepKey = 'connect' | 'test' | 'activate' | 'invite';
export type SetupStepState = 'done' | 'current' | 'upcoming';
export type CertificationOutcome = 'pass' | 'warn' | 'fail' | null;

export interface SetupStep {
    key: SetupStepKey;
    title: string;
    /** What is done, or what to do now. */
    text: string;
    state: SetupStepState;
    /** True when the step was tried and needs fixing (a failed go-live test). */
    failed?: boolean;
    action?: { label: string; href: string };
}

export interface SetupInput {
    tenant: Pick<Tenant, 'slug' | 'odoo_url' | 'odoo_db' | 'has_odoo_login' | 'subscription_number'>;
    certStatus: CertificationOutcome;
    appUsers: number;
}

type Draft = Omit<SetupStep, 'state'> & { done: boolean };

function plural(n: number, word: string) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function setupSteps({ tenant, certStatus, appUsers }: SetupInput): SetupStep[] {
    const code = tenant.subscription_number || '';
    const connected = Boolean(tenant.odoo_url && tenant.odoo_db) && tenant.has_odoo_login !== false;
    // A client with a company code was activated, so its test is behind it
    // (older clients were activated before the go-live test existed).
    const tested = Boolean(code) || certStatus === 'pass' || certStatus === 'warn';

    const drafts: Draft[] = [
        {
            key: 'connect',
            title: 'Connect Odoo',
            done: connected,
            text: connected ? 'Odoo address, database and login saved' : 'Add their Odoo address, database and login.',
            action: { label: 'Edit details', href: `/clients/${tenant.slug}/edit` },
        },
        {
            key: 'test',
            title: 'Go-live test',
            done: tested,
            failed: !tested && certStatus === 'fail',
            text: tested
                ? (certStatus === 'warn' ? 'Passed with warnings' : 'Passed')
                : certStatus === 'fail'
                    ? 'The last test failed. Open it to see what to fix in Odoo, then run it again.'
                    : 'Check the app works with their Odoo, with one employee from each company.',
            action: { label: certStatus === 'fail' ? 'See what failed' : 'Open Go-live test', href: '?tab=certification' },
        },
        {
            key: 'activate',
            title: 'Activate',
            done: Boolean(code),
            text: code ? `Company code ${code}` : 'Create the company code employees sign in with.',
            action: { label: 'Activate', href: '?tab=billing' },
        },
        {
            key: 'invite',
            title: 'Invite employees',
            done: appUsers > 0,
            text: appUsers > 0
                ? `${plural(appUsers, 'employee')} on the app`
                : `Give employees the company code${code ? ` ${code}` : ''}. They sign in with their work email; invite anyone who has none.`,
            action: { label: 'Open Phones', href: '?tab=devices' },
        },
    ];

    let currentFound = false;
    return drafts.map(({ done, ...step }) => {
        if (done) return { ...step, state: 'done' as const };
        const state = currentFound ? 'upcoming' as const : 'current' as const;
        currentFound = true;
        return { ...step, state };
    });
}

export function currentStep(steps: SetupStep[]): SetupStep | null {
    return steps.find(s => s.state === 'current') ?? null;
}

export function isSetupComplete(steps: SetupStep[]): boolean {
    return steps.every(s => s.state === 'done');
}
