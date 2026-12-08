'use client';

import { useActionState } from 'react';
import { ActionState, requestCode, verifyCode } from '@/lib/actions';

const label = { display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text)', marginBottom: 8 } as const;

export function LoginForm() {
    const [sent, sendAction, sending] = useActionState<ActionState, FormData>(requestCode, {});
    const [checked, verifyAction, verifying] = useActionState<ActionState, FormData>(verifyCode, {});
    const onCodeStep = sent.step === 'code' || checked.step === 'code';
    const company_code = checked.company_code ?? sent.company_code ?? '';
    const email = checked.email ?? sent.email ?? '';

    if (!onCodeStep) {
        return (
            <form key="email-step" action={sendAction} className="login-card">
                <label htmlFor="company_code" style={label}>Company code</label>
                <input id="company_code" name="company_code" required autoFocus placeholder="SP-00001" className="login-input mono" autoComplete="organization" />
                <div className="meta" style={{ marginTop: 6 }}>The same code your employees type in the app</div>

                <label htmlFor="email" style={{ ...label, marginTop: 16 }}>Work email</label>
                <input id="email" name="email" type="email" required className="login-input" autoComplete="email" />

                {sent.error && <div role="alert" style={{ marginTop: 12, fontSize: 13, color: 'var(--neg)' }}>{sent.error}</div>}

                <button type="submit" disabled={sending} className="btn btn-primary" style={{ width: '100%', height: 40, marginTop: 20, opacity: sending ? 0.7 : 1 }}>
                    {sending ? 'Sending code' : 'Email me a sign-in code'}
                </button>
            </form>
        );
    }

    return (
        <form key="code-step" action={verifyAction} className="login-card">
            <input type="hidden" name="company_code" value={company_code} />
            <input type="hidden" name="email" value={email} />
            <div style={{ fontSize: 14, color: 'var(--text-2)', marginBottom: 16 }}>
                {sent.message ?? 'A code is on its way.'} Check <strong style={{ color: 'var(--text)', fontWeight: 500 }}>{email}</strong>.
            </div>
            <label htmlFor="code" style={label}>6-digit code</label>
            <input id="code" name="code" required autoFocus inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="one-time-code" className="login-input mono" style={{ letterSpacing: 6, fontSize: 18 }} />

            {checked.error && <div role="alert" style={{ marginTop: 12, fontSize: 13, color: 'var(--neg)' }}>{checked.error}</div>}

            <button type="submit" disabled={verifying} className="btn btn-primary" style={{ width: '100%', height: 40, marginTop: 20, opacity: verifying ? 0.7 : 1 }}>
                {verifying ? 'Signing in' : 'Sign in'}
            </button>
            <div className="meta" style={{ marginTop: 12 }}>The code works for 10 minutes. No email? Check spam, or ask your company owner to add you.</div>
        </form>
    );
}
