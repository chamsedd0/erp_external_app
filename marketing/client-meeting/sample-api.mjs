// Sample-data stand-in for the Shadow admin API, used only to take console
// screenshots for the client meeting deck. Every company here is invented.
//
//   node marketing/client-meeting/sample-api.mjs 4010
//   then run the console with NEXT_PUBLIC_API_URL=http://localhost:4010
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4010);
const DAY = 86400000;
const iso = (days) => new Date(Date.now() + days * DAY).toISOString();

const plans = [
    { id: 'starter', name: 'Starter', max_employees: 10, billing_frequencies: ['monthly'], prices: { monthly: 199, quarterly: 0, yearly: 0 }, support_tier: 'Email (48h)', custom_odoo_apps: false, is_active: true, created_at: iso(-120), pricing_model: 'fixed' },
    { id: 'professional', name: 'Professional', max_employees: 50, billing_frequencies: ['monthly', 'quarterly', 'yearly'], prices: { monthly: 599, quarterly: 549, yearly: 499 }, support_tier: 'Priority (24h)', custom_odoo_apps: false, is_active: true, created_at: iso(-120), pricing_model: 'fixed' },
    { id: 'enterprise', name: 'Enterprise', max_employees: 0, billing_frequencies: ['monthly', 'quarterly', 'yearly'], prices: { monthly: 1499, quarterly: 1299, yearly: 1099 }, support_tier: 'SLA (4h)', custom_odoo_apps: true, is_active: true, created_at: iso(-120), pricing_model: 'fixed' },
];

const t = (o) => ({
    hr_email: `hr@${o.slug}.example`, odoo_url: `https://${o.slug}.odoo.com`, odoo_db: o.slug, odoo_username: 'shadow-api',
    contact_phone: '+973 3300 0000', subscription_start: iso(-90), billing_frequency: 'monthly', enabled: true,
    created_at: iso(-90), active_devices: o.registered_app_users, ...o,
});

const tenants = [
    t({ slug: 'gulf-ridge', name: 'Gulf Ridge Contracting', contact_name: 'Fatima Al Mahmood', contact_email: 'fatima@gulfridge.example', subscription_plan: 'enterprise', subscription_status: 'active', subscription_renewal: iso(19), monthly_amount: 1499, registered_app_users: 212, subscription_number: 'SP-00004', max_employees: 0 }),
    t({ slug: 'seef-logistics', name: 'Seef Logistics', contact_name: 'Omar Haddad', contact_email: 'omar@seeflogistics.example', subscription_plan: 'professional', subscription_status: 'active', subscription_renewal: iso(5), monthly_amount: 599, registered_app_users: 41, subscription_number: 'SP-00002', max_employees: 50 }),
    t({ slug: 'al-noor-medical', name: 'Al Noor Medical Centre', contact_name: 'Dr. Layla Nasser', contact_email: 'layla@alnoor.example', subscription_plan: 'professional', subscription_status: 'overdue', subscription_renewal: iso(-9), monthly_amount: 599, registered_app_users: 37, subscription_number: 'SP-00003', max_employees: 50 }),
    t({ slug: 'delmon-engineering', name: 'Delmon Engineering', contact_name: 'Yusuf Karim', contact_email: 'yusuf@delmon.example', subscription_plan: 'professional', subscription_status: 'active', subscription_renewal: iso(26), monthly_amount: 549, billing_frequency: 'quarterly', registered_app_users: 28, subscription_number: 'SP-00005', max_employees: 50 }),
    t({ slug: 'manama-hospitality', name: 'Manama Hospitality Group', contact_name: 'Sara Qasim', contact_email: 'sara@manamahg.example', subscription_plan: 'starter', subscription_status: 'trial', subscription_renewal: iso(9), monthly_amount: 199, registered_app_users: 8, subscription_number: 'SP-00006', max_employees: 10 }),
    t({ slug: 'riffa-retail', name: 'Riffa Retail Co', contact_name: 'Hamad Saleh', contact_email: 'hamad@riffaretail.example', subscription_plan: 'starter', subscription_status: 'draft', subscription_renewal: '', subscription_start: '', monthly_amount: 199, registered_app_users: 0, active_devices: 0, max_employees: 10 }),
];

// Mirrors backend/src/routes/auth.ts: active and overdue clients count as billed.
const billed = tenants.filter((x) => ['active', 'overdue'].includes(x.subscription_status));
const stats = {
    total: tenants.length,
    active: tenants.filter((x) => x.subscription_status === 'active').length,
    overdue: tenants.filter((x) => x.subscription_status === 'overdue').length,
    suspended: 0,
    trial: tenants.filter((x) => x.subscription_status === 'trial').length,
    total_push_tokens: tenants.reduce((s, x) => s + (x.active_devices ?? 0), 0),
    monthly_revenue: billed.reduce((s, x) => s + x.monthly_amount, 0),
    upcoming_renewals: [],
};

const tenantStats = (x) => ({
    active_devices: x.active_devices ?? 0, registered_app_users: x.registered_app_users, unassigned_devices: 0,
    billing_monthly_amount: x.monthly_amount, billing_source: 'fixed', notifications_total: x.registered_app_users * 14,
    notifications_unread: Math.round(x.registered_app_users * 1.5), last_sync: iso(-0.01),
});

// Company console requests, as companies would send them (mirrors sample-company-api.mjs).
const changeRequests = [
    { id: 'cr-1', tenantId: 'seef-logistics', company_name: 'Seef Logistics', kind: 'change', title: 'Let drivers log overtime from the app', details: 'Drivers finish late on delivery days. They should be able to log overtime hours and HR approves them in Odoo.', status: 'submitted', createdAt: iso(-1), createdBy: { id: 'a-nadia', name: 'Nadia Faris' }, updatedAt: iso(-1), history: [] },
    { id: 'cr-2', tenantId: 'gulf-ridge', company_name: 'Gulf Ridge Contracting', kind: 'seats', title: 'Add a second work site for the Sitra yard', details: 'About 40 workers move to the Sitra yard in January.', status: 'estimated', estimate: { amount: 300, hours: 6, note: 'Second site, radius set up and tested with your HR team.' }, createdAt: iso(-4), createdBy: { id: 'a-f', name: 'Fatima Al Mahmood' }, updatedAt: iso(-2), history: [] },
    { id: 'cr-3', tenantId: 'delmon-engineering', company_name: 'Delmon Engineering', kind: 'change', title: 'Arabic names on payslip requests', details: '', status: 'in_progress', estimate: { amount: 240, hours: 6 }, createdAt: iso(-12), createdBy: { id: 'a-y', name: 'Yusuf Karim' }, updatedAt: iso(-3), history: [] },
    { id: 'cr-4', tenantId: 'al-noor-medical', company_name: 'Al Noor Medical Centre', kind: 'problem', title: 'Night shift check-out shows the wrong day', details: 'Nurses checking out after midnight see it on the next day.', status: 'submitted', createdAt: iso(-0.3), createdBy: { id: 'a-l', name: 'Dr. Layla Nasser' }, updatedAt: iso(-0.3), history: [] },
];
const companyAdmins = {
    'seef-logistics': [
        { id: 'a-omar', email: 'omar@seeflogistics.example', name: 'Omar Haddad', role: 'owner', createdAt: iso(-90), createdBy: 'Shadow support', lastSignInAt: iso(-1) },
        { id: 'a-nadia', email: 'nadia@seeflogistics.example', name: 'Nadia Faris', role: 'hr_admin', createdAt: iso(-60), createdBy: 'Omar Haddad', lastSignInAt: iso(-0.2) },
    ],
};

function route(path) {
    if (path === '/admin/change-requests') return { requests: changeRequests };
    if (path === '/admin/stats') return stats;
    if (path === '/admin/plans') return plans;
    if (path === '/admin/tenants') return tenants;
    const m = path.match(/^\/admin\/tenants\/([^/]+)(?:\/(.*))?$/);
    if (!m) return null;
    const x = tenants.find((y) => y.slug === m[1]);
    if (!x) return null;
    const sub = m[2] ?? '';
    if (sub === '') return x;
    if (sub === 'stats') return tenantStats(x);
    if (sub === 'health') return { ok: x.subscription_status !== 'draft', odoo_version: 17, latency_ms: 140 + x.slug.length * 7 };
    if (sub.startsWith('notifications')) return { total: 0, items: [] };
    if (sub === 'errors') return { errors: [] };
    if (sub === 'activations') return { activations: [] };
    if (sub === 'devices') return [];
    if (sub.startsWith('certification/latest')) return { run: null };
    if (sub.startsWith('certification/runs')) return { runs: [] };
    if (sub === 'attendance') return { settings: { geofence_enabled: false, default_radius_m: 100, require_biometric: false }, odoo: { ok: true, geo_supported: true, radius_field: null }, devices: [] };
    if (sub === 'company-admins') return { admins: companyAdmins[x.slug] ?? [] };
    if (sub === 'diagnostics') return { tenant: x.slug, odoo: { ok: true, version: 17, latency_ms: 160 }, schemas: {}, monitor: null };
    return {};
}

createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const body = req.method === 'GET' ? route(url.pathname) : { success: false, error: 'Sample data is read only' };
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body ?? { error: 'Not found' }));
}).listen(port, () => process.stdout.write(`sample admin API on http://localhost:${port}\n`));
