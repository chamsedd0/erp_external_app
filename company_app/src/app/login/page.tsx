import type { Metadata } from 'next';
import { ShadowMark } from '@/components/brand';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
    const { expired } = await searchParams;
    return (
        <div className="login">
            <div style={{ width: '100%', maxWidth: 400 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
                    <ShadowMark size={32} />
                    <div>
                        <div style={{ fontSize: 18, fontWeight: 500, color: 'var(--side-text-1)' }}>Company console</div>
                        <div style={{ fontSize: 13, color: 'var(--side-muted)' }}>Run your company&apos;s side of Shadow</div>
                    </div>
                </div>
                {expired && (
                    <div role="status" style={{ marginBottom: 12, fontSize: 13, color: 'var(--side-text-1)' }}>
                        Your session ended. Sign in again to carry on.
                    </div>
                )}
                <LoginForm />
            </div>
        </div>
    );
}
