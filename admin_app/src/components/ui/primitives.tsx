'use client';

/*
 * Shadow console primitives. Every colour, radius and duration comes from the
 * tokens in app/globals.css; see DESIGN-SYSTEM.md for the rules.
 */

import React, { useState, useEffect, CSSProperties } from 'react';
import { statusMeta } from '@/lib/status';

// ── Button ────────────────────────────────────────────────────────────────────

type ButtonVariant = 'default' | 'secondary' | 'ghost' | 'danger' | 'outline';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    leftIcon?: React.ReactNode;
    rightIcon?: React.ReactNode;
}

const BUTTON_SIZES: Record<ButtonSize, { height: number; paddingX: number; fontSize: number }> = {
    sm: { height: 32, paddingX: 12, fontSize: 13 },
    md: { height: 36, paddingX: 16, fontSize: 14 },
    lg: { height: 40, paddingX: 20, fontSize: 14 },
};

const BUTTON_VARIANTS: Record<ButtonVariant, { bg: string; color: string; border: string; hoverBg: string }> = {
    default:   { bg: 'var(--accent)',  color: '#FFFFFF',       border: 'var(--accent)',      hoverBg: 'var(--accent-hover)' },
    secondary: { bg: 'var(--surface)', color: 'var(--text)',   border: 'var(--line-strong)', hoverBg: 'var(--bg-subtle)' },
    outline:   { bg: 'var(--surface)', color: 'var(--text)',   border: 'var(--line-strong)', hoverBg: 'var(--bg-subtle)' },
    ghost:     { bg: 'transparent',    color: 'var(--text-2)', border: 'transparent',        hoverBg: 'var(--raised)' },
    danger:    { bg: 'var(--neg)',     color: '#FFFFFF',       border: 'var(--neg)',         hoverBg: '#A92826' },
};

export function Btn({
    variant = 'default',
    size = 'md',
    leftIcon,
    rightIcon,
    children,
    style,
    disabled,
    ...rest
}: ButtonProps) {
    const s = BUTTON_SIZES[size];
    const v = BUTTON_VARIANTS[variant];
    const [hover, setHover] = useState(false);

    return (
        <button
            className="btn-press"
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            disabled={disabled}
            style={{
                height: s.height,
                padding: `0 ${s.paddingX}px`,
                fontSize: s.fontSize,
                fontWeight: 500,
                background: hover && !disabled ? v.hoverBg : v.bg,
                color: v.color,
                border: `1px solid ${v.border}`,
                borderRadius: 'var(--r-control)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.5 : 1,
                transition: 'background-color var(--t-fast) var(--ease), transform var(--t-fast) var(--ease)',
                whiteSpace: 'nowrap',
                fontFamily: 'inherit',
                ...style,
            }}
            {...rest}
        >
            {leftIcon}{children}{rightIcon}
        </button>
    );
}

// ── Card ──────────────────────────────────────────────────────────────────────

interface CardProps {
    children: React.ReactNode;
    style?: CSSProperties;
    hoverable?: boolean;
    onClick?: () => void;
    padding?: number | string;
}

export function DSCard({ children, style, hoverable, onClick, padding }: CardProps) {
    const [hover, setHover] = useState(false);
    return (
        <div
            onClick={onClick}
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            style={{
                background: 'var(--surface)',
                border: `1px solid ${hoverable && hover ? 'var(--line-strong)' : 'var(--line)'}`,
                borderRadius: 'var(--r-card)',
                boxShadow: 'var(--shadow-sm)',
                transition: 'border-color var(--t-fast) var(--ease)',
                cursor: onClick ? 'pointer' : 'default',
                padding,
                ...style,
            }}
        >
            {children}
        </div>
    );
}

export function DSCardHeader({
    title,
    subtitle,
    action,
    style,
}: {
    title: React.ReactNode;
    subtitle?: React.ReactNode;
    action?: React.ReactNode;
    style?: CSSProperties;
}) {
    return (
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '20px 20px 12px', ...style }}>
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--text)' }}>{title}</div>
                {subtitle && <div style={{ fontSize: 13, color: 'var(--text-3)', marginTop: 2 }}>{subtitle}</div>}
            </div>
            {action}
        </div>
    );
}

export function DSCardContent({ children, style }: { children: React.ReactNode; style?: CSSProperties }) {
    return <div style={{ padding: '0 20px 20px', ...style }}>{children}</div>;
}

// ── Status (signature: octagon marker) ───────────────────────────────────────

// Labels live in @/lib/status so server components can read them too.
export { STATUS_META, statusMeta } from '@/lib/status';

export function DSStatusBadge({ status }: { status: string }) {
    const s = statusMeta(status);
    return (
        <span
            title={s.meaning || undefined}
            style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                fontSize: 13, fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap',
            }}
        >
            <span className="oct" style={{ color: s.color }} />
            {s.label}
        </span>
    );
}

export function DSPlanBadge({ plan }: { plan: string }) {
    const label = plan ? plan.charAt(0).toUpperCase() + plan.slice(1).replace(/[-_]/g, ' ') : '—';
    return (
        <span style={{
            display: 'inline-flex', alignItems: 'center',
            height: 22, padding: '0 8px',
            fontSize: 12, fontWeight: 500, color: 'var(--text-2)',
            background: 'var(--raised)', borderRadius: 'var(--r-tag)',
            whiteSpace: 'nowrap',
        }}>
            {label}
        </span>
    );
}

// ── Health dot ────────────────────────────────────────────────────────────────

export function DSHealthDot({
    state,
    label,
    latencyMs,
}: {
    state: 'online' | 'error' | 'unknown';
    label?: string;
    latencyMs?: number;
}) {
    const colors = { online: 'var(--pos)', error: 'var(--neg)', unknown: 'var(--text-3)' };
    const text = label
        ?? (state === 'online' ? `Connected${latencyMs ? ` · ${latencyMs} ms` : ''}` : state === 'error' ? 'Not reachable' : 'Checking');
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span className={`oct${state === 'unknown' ? ' pulse-dot' : ''}`} style={{ color: colors[state] }} />
            <span style={{ fontSize: 13, color: 'var(--text-2)' }}>{text}</span>
        </span>
    );
}

// ── Renewal badge ─────────────────────────────────────────────────────────────

export function DSRenewalBadge({ date }: { date: string }) {
    if (!date) return <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Not activated</span>;
    const diffDays = Math.round((new Date(date).getTime() - Date.now()) / 86400000);
    const dateStr = new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

    if (diffDays < 0) {
        return (
            <span style={{ fontSize: 13, color: 'var(--neg)', fontWeight: 500, whiteSpace: 'nowrap' }}>
                {dateStr} <span style={{ fontWeight: 400 }}>· {Math.abs(diffDays)} days late</span>
            </span>
        );
    }
    if (diffDays <= 7) {
        return (
            <span style={{ fontSize: 13, color: 'var(--warn)', fontWeight: 500, whiteSpace: 'nowrap' }}>
                {dateStr} <span style={{ fontWeight: 400 }}>· in {diffDays} {diffDays === 1 ? 'day' : 'days'}</span>
            </span>
        );
    }
    return <span style={{ color: 'var(--text-2)', fontSize: 13, whiteSpace: 'nowrap' }}>{dateStr}</span>;
}

// ── Form fields ───────────────────────────────────────────────────────────────

export function DSField({
    label,
    hint,
    error,
    required,
    children,
}: {
    label?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    children: React.ReactNode;
}) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {label && (
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                    {label}{required && <span style={{ color: 'var(--neg)', marginLeft: 2 }}>*</span>}
                </label>
            )}
            {children}
            {error ? (
                <div style={{ fontSize: 12, color: 'var(--neg)' }}>{error}</div>
            ) : hint ? (
                <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{hint}</div>
            ) : null}
        </div>
    );
}

const controlStyle = (focus: boolean, error?: string): CSSProperties => ({
    width: '100%',
    fontSize: 14,
    color: 'var(--text)',
    background: error ? 'var(--neg-soft)' : 'var(--surface)',
    border: `1px solid ${error ? 'var(--neg-line)' : focus ? 'var(--accent)' : 'var(--line-strong)'}`,
    borderRadius: 'var(--r-control)',
    outline: 'none',
    boxShadow: focus ? '0 0 0 3px var(--accent-soft)' : 'none',
    transition: 'box-shadow var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease)',
    fontFamily: 'inherit',
});

interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
    leftIcon?: React.ReactNode;
    rightIcon?: React.ReactNode;
    error?: string;
}

export function DSTextInput({ leftIcon, rightIcon, error, style, ...rest }: TextInputProps) {
    const [focus, setFocus] = useState(false);
    return (
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            {leftIcon && (
                <span style={{ position: 'absolute', left: 12, color: 'var(--text-3)', pointerEvents: 'none', display: 'inline-flex' }}>
                    {leftIcon}
                </span>
            )}
            <input
                onFocus={() => setFocus(true)}
                onBlur={() => setFocus(false)}
                style={{
                    ...controlStyle(focus, error),
                    height: 36,
                    padding: leftIcon ? '0 12px 0 36px' : '0 12px',
                    paddingRight: rightIcon ? 36 : 12,
                    ...style,
                }}
                {...rest}
            />
            {rightIcon && (
                <span style={{ position: 'absolute', right: 8, color: 'var(--text-3)', display: 'inline-flex' }}>
                    {rightIcon}
                </span>
            )}
        </div>
    );
}

export function DSTextarea({ error, style, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: string }) {
    const [focus, setFocus] = useState(false);
    return (
        <textarea
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            style={{
                ...controlStyle(focus, error),
                minHeight: 80,
                padding: '8px 12px',
                resize: 'vertical',
                ...style,
            }}
            {...rest}
        />
    );
}

interface SelectInputProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
    options: { value: string; label: string }[];
}

export function DSSelectInput({ options, style, ...rest }: SelectInputProps) {
    const [focus, setFocus] = useState(false);
    return (
        <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', width: '100%' }}>
            <select
                onFocus={() => setFocus(true)}
                onBlur={() => setFocus(false)}
                style={{
                    ...controlStyle(focus),
                    height: 36,
                    padding: '0 36px 0 12px',
                    appearance: 'none',
                    cursor: 'pointer',
                    ...style,
                }}
                {...rest}
            >
                {options.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                ))}
            </select>
            <span style={{ position: 'absolute', right: 12, color: 'var(--text-3)', pointerEvents: 'none', display: 'inline-flex' }}>
                <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                    <path d="m6 9 6 6 6-6" />
                </svg>
            </span>
        </div>
    );
}

// ── Stat card: a label, a figure, what it compares to ────────────────────────

type TintKey = 'slate' | 'emerald' | 'red' | 'blue' | 'amber' | 'orange' | 'purple';

export function DSStatCard({
    label,
    value,
    subtitle,
    valueColor,
}: {
    label: string;
    value: React.ReactNode;
    subtitle?: React.ReactNode;
    /** Kept for older call sites; stat cards show numbers only. */
    icon?: React.ReactNode;
    tint?: TintKey;
    valueColor?: string;
}) {
    return (
        <DSCard padding={20}>
            <div style={{ fontSize: 13, color: 'var(--text-2)' }}>{label}</div>
            <div className="num display" style={{ fontSize: 30, lineHeight: '36px', fontWeight: 500, color: valueColor ?? 'var(--text)', marginTop: 8 }}>{value}</div>
            {subtitle && <div style={{ fontSize: 13, color: 'var(--text-3)', marginTop: 4 }}>{subtitle}</div>}
        </DSCard>
    );
}

// ── Mono chip ─────────────────────────────────────────────────────────────────

export function MonoChip({ children, size = 12 }: { children: React.ReactNode; size?: number }) {
    return (
        <code className="mono" style={{
            display: 'inline-block',
            padding: '2px 6px',
            borderRadius: 4,
            background: 'var(--raised)',
            color: 'var(--text-2)',
            fontSize: Math.min(size, 13),
            fontWeight: 400,
        }}>{children}</code>
    );
}

// ── Tabs: an underlined row, scrolls on narrow screens ───────────────────────

export function DSTabs({
    value,
    onChange,
    items,
}: {
    value: string;
    onChange: (v: string) => void;
    items: { value: string; label: string; icon?: React.ReactNode }[];
}) {
    return (
        <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
            {items.map((it) => {
                const active = it.value === value;
                return (
                    <button
                        key={it.value}
                        role="tab"
                        aria-selected={active}
                        onClick={() => onChange(it.value)}
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 8,
                            height: 40, padding: '0 12px', marginBottom: -1,
                            fontSize: 14, fontWeight: 500,
                            border: 'none', borderBottom: `2px solid ${active ? 'var(--accent)' : 'transparent'}`,
                            cursor: 'pointer', whiteSpace: 'nowrap',
                            background: 'transparent',
                            color: active ? 'var(--text)' : 'var(--text-3)',
                            transition: 'color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease)',
                            fontFamily: 'inherit',
                        }}
                    >
                        {it.icon && <span style={{ display: 'inline-flex', color: active ? 'var(--text-2)' : 'var(--text-3)' }}>{it.icon}</span>}
                        {it.label}
                    </button>
                );
            })}
        </div>
    );
}

// ── Dialog ───────────────────────────────────────────────────────────────────

export function DSDialog({
    open,
    onClose,
    title,
    description,
    children,
    footer,
    danger,
}: {
    open: boolean;
    onClose?: () => void;
    title: string;
    description?: string;
    children?: React.ReactNode;
    footer?: React.ReactNode;
    danger?: string;
}) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose?.(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;
    return (
        <div style={{ position: 'fixed', inset: 0, zIndex: 100 }}>
            <div
                onClick={onClose}
                style={{
                    position: 'absolute', inset: 0,
                    background: 'rgba(11, 13, 23, 0.40)',
                    animation: 'overlayIn var(--t-menu) var(--ease)',
                }}
            />
            <div role="dialog" aria-modal="true" aria-label={title} style={{
                position: 'absolute', top: '50%', left: '50%',
                transform: 'translate(-50%, -50%)',
                background: 'var(--surface)', borderRadius: 'var(--r-panel)',
                width: 'min(460px, calc(100vw - 32px))',
                padding: 24,
                boxShadow: 'var(--shadow-float)',
                animation: 'dialogIn var(--t-menu) var(--ease)',
            }}>
                <div style={{ fontSize: 17, fontWeight: 500, color: 'var(--text)' }}>{title}</div>
                {description && <div style={{ fontSize: 14, color: 'var(--text-2)', marginTop: 8 }}>{description}</div>}
                {danger && (
                    <div style={{ marginTop: 16, padding: 12, background: 'var(--neg-soft)', border: '1px solid var(--neg-line)', borderRadius: 'var(--r-control)', fontSize: 13, color: 'var(--neg)' }}>
                        {danger}
                    </div>
                )}
                {children && <div style={{ marginTop: 16 }}>{children}</div>}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
                    {footer}
                </div>
            </div>
        </div>
    );
}

// ── Toast ────────────────────────────────────────────────────────────────────

export function DSToast({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
    useEffect(() => {
        if (!message) return;
        const t = setTimeout(() => onDismiss?.(), 2400);
        return () => clearTimeout(t);
    }, [message, onDismiss]);

    if (!message) return null;
    return (
        <div role="status" style={{
            position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
            background: 'var(--side-bg)', color: 'var(--side-text-1)',
            padding: '12px 16px', borderRadius: 'var(--r-control)',
            boxShadow: 'var(--shadow-float)',
            fontSize: 13, fontWeight: 500,
            display: 'flex', alignItems: 'center', gap: 8,
            zIndex: 200,
            animation: 'fadeIn var(--t-menu) var(--ease)',
        }}>
            <span className="oct" style={{ color: '#4CC38A' }} />
            {message}
        </div>
    );
}

// ── Page header ──────────────────────────────────────────────────────────────

export function DSPageHeader({
    title,
    subtitle,
    action,
}: {
    title: string;
    subtitle?: React.ReactNode;
    action?: React.ReactNode;
}) {
    return (
        <div className="page-head">
            <div>
                <h1 className="page-title">{title}</h1>
                {subtitle && <div className="page-sub">{subtitle}</div>}
            </div>
            {action}
        </div>
    );
}

// ── Table helpers ─────────────────────────────────────────────────────────────

export function Th({
    label,
    active,
    dir,
    onClick,
    align = 'left',
}: {
    label: string;
    active?: boolean;
    dir?: 'asc' | 'desc';
    onClick?: () => void;
    align?: 'left' | 'right' | 'center';
}) {
    const arrow = active ? (dir === 'asc' ? '↑' : '↓') : '';
    return (
        <th
            onClick={onClick}
            aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
            style={{
                height: 40,
                padding: '0 16px',
                textAlign: align,
                fontSize: 12, fontWeight: 500,
                color: active ? 'var(--text)' : 'var(--text-3)',
                cursor: onClick ? 'pointer' : 'default',
                userSelect: 'none',
                whiteSpace: 'nowrap',
            }}
        >
            {label}{arrow && <span className="mono" style={{ marginLeft: 4 }}>{arrow}</span>}
        </th>
    );
}

// ── MiniStat (detail page) ───────────────────────────────────────────────────

export function MiniStat({
    label,
    value,
    subtitle,
}: {
    label: string;
    value: React.ReactNode;
    subtitle?: string;
    /** Kept for older call sites; stats show numbers only. */
    icon?: React.ReactNode;
}) {
    return (
        <DSCard padding={16}>
            <div style={{ fontSize: 13, color: 'var(--text-2)' }}>{label}</div>
            <div className="num" style={{ fontSize: 22, lineHeight: '28px', fontWeight: 500, color: 'var(--text)', marginTop: 4 }}>{value}</div>
            {subtitle && <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{subtitle}</div>}
        </DSCard>
    );
}

// ── Row (key-value pair in detail cards) ─────────────────────────────────────

export function DetailRow({ label, value, last }: { label: string; value: React.ReactNode; last?: boolean }) {
    return (
        <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
            minHeight: 40, padding: '8px 0',
            borderBottom: last ? 'none' : '1px solid var(--line-soft)',
        }}>
            <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{label}</span>
            <span style={{ textAlign: 'right', minWidth: 0 }}>{value}</span>
        </div>
    );
}
