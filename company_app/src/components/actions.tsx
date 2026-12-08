'use client';

import { useActionState } from 'react';
import type { ActionState } from '@/lib/actions';

type Action = (prev: ActionState, form: FormData) => Promise<ActionState>;

/** Small inline result line under an action: what happened, or what went wrong. */
export function ActionResult({ state }: { state: ActionState }) {
    if (state.error) return <div role="alert" style={{ fontSize: 13, color: 'var(--neg)', marginTop: 8, whiteSpace: 'normal', maxWidth: 320 }}>{state.error}</div>;
    if (!state.message) return null;
    return (
        <div role="status" style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 8, whiteSpace: 'normal', maxWidth: 320 }}>
            {state.value && <div className="mono" style={{ fontSize: 18, letterSpacing: 2, color: 'var(--text)', marginBottom: 4 }}>{state.value}</div>}
            {state.message}
        </div>
    );
}

/**
 * One button that runs one server action, with hidden fields. Asks first when
 * `confirm` is set, because these actions change what employees can do.
 */
export function ActionButton({
    action, fields, label, pendingLabel, variant = 'secondary', confirm,
}: {
    action: Action;
    fields: Record<string, string | number>;
    label: string;
    pendingLabel?: string;
    variant?: 'primary' | 'secondary' | 'ghost';
    confirm?: string;
}) {
    const [state, formAction, pending] = useActionState<ActionState, FormData>(action, {});
    return (
        <form
            action={formAction}
            onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}
            style={{ display: 'inline-block', textAlign: 'left' }}
        >
            {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            <button type="submit" disabled={pending} className={`btn btn-sm btn-${variant}`} style={{ opacity: pending ? 0.6 : 1 }}>
                {pending ? (pendingLabel ?? 'Working') : label}
            </button>
            <ActionResult state={state} />
        </form>
    );
}

/** A form whose fields are passed as children, with one submit button and a result line. */
export function ActionForm({
    action, children, submitLabel, pendingLabel, resetOnSuccess,
}: {
    action: Action;
    children: React.ReactNode;
    submitLabel: string;
    pendingLabel?: string;
    resetOnSuccess?: boolean;
}) {
    const [state, formAction, pending] = useActionState<ActionState, FormData>(action, {});
    return (
        <form action={formAction} key={resetOnSuccess && state.ok ? state.message : undefined}>
            {children}
            <div style={{ marginTop: 16 }}>
                <button type="submit" disabled={pending} className="btn btn-primary" style={{ opacity: pending ? 0.7 : 1 }}>
                    {pending ? (pendingLabel ?? 'Saving') : submitLabel}
                </button>
            </div>
            <ActionResult state={state} />
        </form>
    );
}
