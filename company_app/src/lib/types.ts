export type CompanyRole = 'owner' | 'hr_admin' | 'viewer';

export interface Me {
    admin: { id: string; name: string; email: string; role: CompanyRole };
    company: { name: string; code: string | null; status: string };
}

export interface Overview {
    company: { name: string; code: string | null; status: string };
    seats: { used: number; limit: number };
    activated_employees: number;
    phones_for_checkin: number;
    devices_with_notifications: number;
    renewal: string | null;
    open_requests: number;
    awaiting_your_approval: number;
}

export interface Employee {
    id: number;
    name: string;
    job_title: string;
    department: string;
    work_email: string;
    app_status: 'active' | 'not_invited';
    activated_at: string | null;
    last_seen_at: string | null;
    phone_bound: boolean;
}

export interface EmployeePage {
    employees: Employee[];
    page: number;
    limit: number;
    has_more: boolean;
}

export interface Phone {
    name: string | null;
    employee_id: number;
    device_name?: string;
    platform?: string;
    enrolled_at: string;
}

export interface CheckinRules {
    geofence_enabled: boolean;
    default_radius_m: number;
    require_biometric: boolean;
}

export interface Billing {
    plan: { id: string; name: string; support: string | null; seat_limit: number };
    status: string;
    frequency: string;
    started: string | null;
    renewal: string | null;
    monthly_amount: number;
    billing_source: 'fixed' | 'manual_override' | 'registered_app_users';
    price_per_employee: number | null;
    seats_used: number;
}

export type RequestStatus = 'submitted' | 'estimated' | 'approved' | 'declined' | 'in_progress' | 'done';

export interface ChangeRequest {
    id: string;
    kind: 'change' | 'problem' | 'seats' | 'plan';
    title: string;
    details: string;
    status: RequestStatus;
    estimate?: { hours?: number; amount: number; note?: string };
    createdAt: string;
    createdBy: { id: string; name: string };
    updatedAt: string;
    history: Array<{ at: string; by: string; action: string; note?: string }>;
}

export interface AuditEvent {
    id: string;
    timestamp: string;
    actor: string;
    action: string;
    details?: Record<string, unknown>;
}

export interface CompanyAdmin {
    id: string;
    email: string;
    name: string;
    role: CompanyRole;
    createdAt: string;
    createdBy: string;
    lastSignInAt?: string;
}

export const ROLE_LABEL: Record<CompanyRole, string> = {
    owner: 'Owner',
    hr_admin: 'HR admin',
    viewer: 'Viewer',
};

export const canManage = (role: CompanyRole) => role === 'owner' || role === 'hr_admin';
export const canSeeBilling = (role: CompanyRole) => role === 'owner' || role === 'viewer';
