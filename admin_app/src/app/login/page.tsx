'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { ShadowMark } from '@/components/nav';

export default function LoginPage() {
    const [password, setPassword] = useState('');
    const [show, setShow] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const router = useRouter();

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        setLoading(true);
        setError('');

        const res = await signIn('credentials', { password, redirect: false });

        if (res?.ok) {
            router.push('/');
            router.refresh();
        } else {
            setError('That password is not right. Check the ADMIN_SECRET you were given.');
            setLoading(false);
        }
    }

    return (
        <div className="login">
            <div style={{ width: '100%', maxWidth: 380 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
                    <ShadowMark size={32} />
                    <div>
                        <div style={{ fontSize: 18, fontWeight: 500, color: 'var(--side-text-1)' }}>Shadow console</div>
                        <div style={{ fontSize: 13, color: 'var(--side-muted)' }}>by Octagon9, for operators only</div>
                    </div>
                </div>

                <form onSubmit={handleSubmit} className="login-card">
                    <label htmlFor="password" style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text)', marginBottom: 8 }}>
                        Admin password
                    </label>
                    <div style={{ position: 'relative' }}>
                        <input
                            id="password"
                            type={show ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            autoFocus
                            autoComplete="current-password"
                            className="login-input"
                        />
                        <button
                            type="button"
                            onClick={() => setShow((s) => !s)}
                            aria-label={show ? 'Hide password' : 'Show password'}
                            className="login-eye"
                        >
                            {show ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                        </button>
                    </div>

                    {error && (
                        <div role="alert" style={{ marginTop: 12, fontSize: 13, color: 'var(--neg)' }}>{error}</div>
                    )}

                    <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%', height: 40, marginTop: 20, opacity: loading ? 0.7 : 1 }}>
                        {loading ? 'Signing in' : 'Sign in'}
                    </button>
                </form>
            </div>
        </div>
    );
}
