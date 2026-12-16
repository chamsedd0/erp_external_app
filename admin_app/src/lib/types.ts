// ── Tenant ────────────────────────────────────────────────────────────────────

export interface Tenant {
    slug: string;
    name: string;
    hr_email: string;
    odoo_url: string;
    odoo_db: string;
    /** True when an Odoo username and password are saved; the values are never sent. */
    has_odoo_login?: boolean;
    odoo_username?: string;

    contact_name: string;
    contact_email: string;
    contact_phone?: string;

    subscription_plan: string;   // plan id — 'starter' | 'professional' | 'enterprise' or any custom plan
    subscription_status: 'trial' | 'active' | 'overdue' | 'suspended' | 'cancelled' | 'draft';
    subscription_start: string;
    subscription_renewal: string;
    monthly_amount: number;
    max_employees?: number;      // plan seat cap; billing uses registered app users unless overridden
    billing_frequency?: 'monthly' | 'quarterly' | 'yearly';
    subscription_number?: string;   // 'SP-00001'
    active_devices?: number;
    registered_app_users?: number;
    unassigned_devices?: number;
    billing_monthly_amount?: number;
    billing_source?: 'fixed' | 'manual_override' | 'registered_app_users';
    price_per_employee?: number;

    // Mobile check-in / check-out
    attendance_geofence_enabled?: boolean;   // only inside the employee's work-address radius
    attendance_default_radius_m?: number;    // when the Odoo contact has no radius of its own
    attendance_require_biometric?: boolean;  // Face ID / fingerprint on one linked phone

    enabled: boolean;
    created_at: string;
    notes?: string;
}

export interface AttendanceOverview {
    settings: { geofence_enabled: boolean; default_radius_m: number; require_biometric: boolean };
    odoo: { ok: boolean; geo_supported?: boolean; radius_field?: string | null; error?: string };
    devices: { employee_id: number; device_name?: string; platform?: string; enrolled_at: string }[];
}

// ── Subscription Plan ─────────────────────────────────────────────────────────

export interface SubscriptionPlan {
    id: string;
    name: string;
    max_employees: number;          // 0 = unlimited
    billing_frequencies: Array<'monthly' | 'quarterly' | 'yearly'>;
    prices: { monthly: number; quarterly: number; yearly: number };
    support_tier: string;
    custom_odoo_apps: boolean;
    is_active: boolean;
    created_at: string;
    pricing_model: 'fixed' | 'per_employee';
    price_per_employee?: number;    // USD/employee/month; only when pricing_model = 'per_employee'
}

// ── Error log ─────────────────────────────────────────────────────────────────

export interface ErrorLogEntry {
    timestamp: string;
    method: string;
    path: string;
    status: number;
    error: string;
    employee_id?: number;
}

// ── Stats ─────────────────────────────────────────────────────────────────────

export interface PlatformStats {
    total: number;
    active: number;
    overdue: number;
    suspended: number;
    trial: number;
    total_push_tokens: number;
    monthly_revenue: number;
    upcoming_renewals: { slug: string; name: string; renewal: string }[];
}

export interface TenantStats {
    active_devices: number;
    registered_app_users: number;
    unassigned_devices: number;
    billing_monthly_amount: number;
    billing_source: 'fixed' | 'manual_override' | 'registered_app_users';
    price_per_employee?: number;
    notifications_total: number;
    notifications_unread: number;
    last_sync: string | null;
}

export interface HealthResult {
    ok: boolean;
    odoo_version?: number | null;
    latency_ms?: number;
    error?: string;
}

// ── Forms ─────────────────────────────────────────────────────────────────────

export type TenantFormData = Omit<Tenant, 'slug' | 'created_at'> & {
    odoo_password?: string;
};

// ── Devices ───────────────────────────────────────────────────────────────────

export interface DeviceEntry {
    employeeId: number;
    token_preview: string;
    registered_at: string;
}

export interface CustomFieldReport {
    custom_fields: Record<string, any>;
    schema_available: boolean;
    unsupported_fields: Record<string, any>;
    unsupported_required_fields: Record<string, any>;
    schema_cached_at: string | null;
    error?: string;
}

export interface TenantDiagnostics {
    tenant: string;
    odoo: { ok: boolean; version?: number | null; latency_ms?: number; error?: string };
    schemas: Record<string, CustomFieldReport>;
    monitor: {
        last_run_at?: string;
        employee_id?: number;
        notifications_created?: number;
        fetched?: Record<string, boolean>;
    } | null;
}

export type CertificationMode = 'safe' | 'write';
export type CertificationStatus = 'pass' | 'warn' | 'fail';
export type ScenarioStatus = 'pass' | 'warn' | 'fail' | 'skipped';

export interface CertificationEmployeeInput {
    label?: string;
    identifier: string;
    pin?: string;
    work_email?: string;
    login_method: 'odoo_employee' | 'barcode_pin' | 'employee_id_pin' | 'work_email_pin' | 'activation_invite';
}

/** An employee in the client's Odoo, as offered for the go-live test. */
export interface OdooEmployeeOption {
    id: number;
    name: string;
    work_email: string | null;
    job_title: string | null;
    company_id: number | null;
    company_name: string | null;
    has_barcode: boolean;
    has_pin: boolean;
}

/** A company in the client's Odoo, as the saved login sees it. */
export interface OdooCompany {
    id: number;
    name: string;
    has_employees: boolean;
}

export interface CertificationScenarioResult {
    id: string;
    label: string;
    group: 'connection' | 'employee' | 'company' | 'schema' | 'picker' | 'preflight' | 'write' | 'attachment' | 'security';
    severity: 'blocking' | 'warning' | 'info';
    status: ScenarioStatus;
    employee_id?: number;
    request_type?: string;
    duration_ms: number;
    message?: string;
    details?: Record<string, unknown>;
}

export interface CertificationRun {
    id: string;
    tenantId: string;
    mode: CertificationMode;
    status: CertificationStatus;
    started_at: string;
    finished_at?: string;
    odoo_version?: number | null;
    summary: {
        passed: number;
        warnings: number;
        failed: number;
        skipped: number;
        blocking_failures: number;
    };
    employees: Array<{
        label: string;
        employee_id?: number;
        login_ok: boolean;
        company_id?: number | null;
    }>;
    scenarios: CertificationScenarioResult[];
    sanitized_errors: Array<{ scenario_id: string; message: string; details?: Record<string, unknown> }>;
}

export interface CertificationRunRequest {
    mode: CertificationMode;
    employees: CertificationEmployeeInput[];
    options?: {
        include_attachments?: boolean;
        include_wrong_company_tests?: boolean;
        include_optional_modules?: boolean;
    };
}

export interface ActivationEntry {
    tenantId: string;
    employeeId: number;
    workEmail?: string;
    name?: string;
    activatedAt: string;
}

export interface InviteResult {
    invite_code: string;
    employee_id: number;
    work_email?: string;
    name?: string;
    expires_at: string;
}

// ── Notifications ─────────────────────────────────────────────────────────────

export interface NotificationEntry {
    id: string;
    employeeId: number;
    title: string;
    message: string;
    type: 'request_approved' | 'request_rejected' | 'system';
    read: boolean;
    timestamp: string;
    targetId?: string;
    targetType?: string;
}

export interface NotificationPage {
    total: number;
    items: NotificationEntry[];
}

// ── Company console ───────────────────────────────────────────────────────────

export interface CompanyAdmin {
    id: string;
    email: string;
    name: string;
    role: 'owner' | 'hr_admin' | 'viewer';
    createdAt: string;
    createdBy: string;
    lastSignInAt?: string;
}

export type ChangeRequestStatus = 'submitted' | 'estimated' | 'approved' | 'declined' | 'in_progress' | 'done';

export interface ChangeRequest {
    id: string;
    tenantId: string;
    company_name?: string;
    kind: 'change' | 'problem' | 'seats' | 'plan';
    title: string;
    details: string;
    status: ChangeRequestStatus;
    estimate?: { hours?: number; amount: number; note?: string };
    createdAt: string;
    createdBy: { id: string; name: string };
    updatedAt: string;
    history: Array<{ at: string; by: string; action: string; note?: string }>;
}

export interface ChangeRequestUpdate {
    status: 'estimated' | 'declined' | 'in_progress' | 'done';
    amount?: number;
    hours?: number;
    note?: string;
}
