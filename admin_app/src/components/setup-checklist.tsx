import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import type { SetupStep } from '@/lib/setup-steps';

type Props = {
    clientName: string;
    steps: SetupStep[];
};

const STEP_TONE = {
    done: { ring: 'var(--pos)', fill: 'var(--pos)', title: 'var(--text)', text: 'var(--text-2)' },
    current: { ring: 'var(--warn)', fill: 'var(--surface)', title: 'var(--text)', text: 'var(--text)' },
    failed: { ring: 'var(--neg)', fill: 'var(--surface)', title: 'var(--neg)', text: 'var(--neg)' },
    upcoming: { ring: 'var(--line-strong)', fill: 'var(--surface)', title: 'var(--text-3)', text: 'var(--text-3)' },
} as const;

/**
 * The setup checklist for a client that is not live yet: four steps, the one
 * to do now highlighted in amber ("you need to act") with a single button.
 */
export function SetupChecklist({ clientName, steps }: Props) {
    const currentIndex = steps.findIndex(s => s.state === 'current');
    const current = steps[currentIndex];

    return (
        <section
            aria-label={`Setting up ${clientName}`}
            style={{
                background: 'var(--surface)', border: '1px solid var(--warn-line)', borderRadius: 'var(--r-panel)',
                boxShadow: 'var(--shadow-sm)', overflow: 'hidden',
            }}
        >
            <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
                padding: '14px 20px', background: 'var(--warn-soft)', borderBottom: '1px solid var(--warn-line)',
            }}>
                <div>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--text)' }}>
                        Finish setting up {clientName}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 2 }}>
                        Employees can use the app once these four steps are done.
                    </div>
                </div>
                {current && (
                    <span style={{
                        padding: '4px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600,
                        background: 'var(--surface)', color: 'var(--warn)', border: '1px solid var(--warn-line)',
                    }}>
                        Step {currentIndex + 1} of {steps.length}
                    </span>
                )}
            </div>

            <ol style={{
                listStyle: 'none', margin: 0, padding: 20,
                display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 16,
            }}>
                {steps.map((step, i) => {
                    const tone = STEP_TONE[step.failed ? 'failed' : step.state];
                    const isCurrent = step.state === 'current';
                    return (
                        <li key={step.key} style={{
                            display: 'flex', flexDirection: 'column', gap: 8, padding: 14, borderRadius: 12,
                            background: isCurrent ? (step.failed ? 'var(--neg-soft)' : 'var(--warn-soft)') : 'transparent',
                            border: `1px solid ${isCurrent ? (step.failed ? 'var(--neg-line)' : 'var(--warn-line)') : 'transparent'}`,
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span aria-hidden style={{
                                    width: 28, height: 28, borderRadius: 999, flexShrink: 0,
                                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                    border: `2px solid ${tone.ring}`, background: tone.fill,
                                    color: step.state === 'done' ? '#FFFFFF' : tone.ring, fontSize: 13, fontWeight: 700,
                                }}>
                                    {step.state === 'done' ? <Check size={15} strokeWidth={3} /> : i + 1}
                                </span>
                                <span style={{ fontSize: 14, fontWeight: 600, color: tone.title }}>
                                    {step.title}
                                    <span className="sr-only">{step.state === 'done' ? ' (done)' : isCurrent ? ' (do this now)' : ''}</span>
                                </span>
                            </div>
                            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: tone.text }}>{step.text}</p>
                            {isCurrent && step.action && (
                                <Link href={step.action.href} className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start', marginTop: 2 }}>
                                    {step.action.label}
                                    <ArrowRight size={14} strokeWidth={2} />
                                </Link>
                            )}
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}
