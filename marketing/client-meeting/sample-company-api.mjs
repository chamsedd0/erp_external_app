// Sample-data stand-in for the Shadow company API (/company/*), used only to
// run the company console locally and take screenshots. Every person and
// company here is invented. State lives in memory and resets on restart.
//
//   node marketing/client-meeting/sample-company-api.mjs 4011
//   then run company_app with COMPANY_API_URL=http://localhost:4011
//   sign in with company code SP-00002, omar@seeflogistics.example, code 123456
//   (owner), or nadia@seeflogistics.example (HR admin)
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const port = Number(process.argv[2] ?? 4011);
const DAY = 86400000;
const iso = (days) => new Date(Date.now() + days * DAY).toISOString();
const SAMPLE_CODE = '123456';

const company = { name: 'Seef Logistics', code: 'SP-00002', status: 'active' };
const admins = [
    { id: 'a-omar', email: 'omar@seeflogistics.example', name: 'Omar Haddad', role: 'owner', createdAt: iso(-90), createdBy: 'Shadow support', lastSignInAt: iso(-1) },
    { id: 'a-nadia', email: 'nadia@seeflogistics.example', name: 'Nadia Faris', role: 'hr_admin', createdAt: iso(-60), createdBy: 'Omar Haddad', lastSignInAt: iso(-0.2) },
    { id: 'a-karim', email: 'karim@seeflogistics.example', name: 'Karim Mansour', role: 'viewer', createdAt: iso(-20), createdBy: 'Omar Haddad' },
];
const sessions = new Map(); // token -> admin id

const people = [
    ['Ahmed Al Sayed', 'Driver', 'Fleet'], ['Mariam Yousif', 'Dispatcher', 'Operations'], ['Hassan Ali', 'Driver', 'Fleet'],
    ['Zainab Jaffar', 'HR officer', 'Human resources'], ['Ravi Menon', 'Warehouse lead', 'Warehouse'], ['Fatema Abbas', 'Accountant', 'Finance'],
    ['Ali Redha', 'Driver', 'Fleet'], ['Noor Hamza', 'Customer service', 'Operations'], ['Joseph Thomas', 'Mechanic', 'Fleet'],
    ['Huda Saleh', 'Planner', 'Operations'], ['Sami Darwish', 'Forklift operator', 'Warehouse'], ['Aisha Murad', 'Payroll', 'Finance'],
    ['Imran Qureshi', 'Driver', 'Fleet'], ['Layla Hussain', 'Dispatcher', 'Operations'], ['Bilal Aziz', 'Warehouse clerk', 'Warehouse'],
    ['Reem Khalil', 'Sales', 'Commercial'], ['Tariq Nasser', 'Driver', 'Fleet'], ['Dana Isa', 'Office manager', 'Administration'],
];
const employees = people.map(([name, job, dept], i) => ({
    id: 101 + i, name, job_title: job, department: dept,
    work_email: `${name.split(' ')[0].toLowerCase()}@seeflogistics.example`,
    app_status: i % 5 === 3 ? 'not_invited' : 'active',
    activated_at: i % 5 === 3 ? null : iso(-80 + i * 3),
    last_seen_at: i % 5 === 3 ? null : iso(-(i % 4) * 0.7),
}));
const phones = [
    { employee_id: 101, device_name: 'iPhone 15', platform: 'ios', enrolled_at: iso(-70) },
    { employee_id: 103, device_name: 'Galaxy A54', platform: 'android', enrolled_at: iso(-66) },
    { employee_id: 107, device_name: 'Galaxy S23', platform: 'android', enrolled_at: iso(-50) },
    { employee_id: 113, device_name: 'iPhone 13', platform: 'ios', enrolled_at: iso(-31) },
    { employee_id: 117, device_name: 'Redmi Note 13', platform: 'android', enrolled_at: iso(-12) },
];
let checkin = { geofence_enabled: true, default_radius_m: 150, require_biometric: true };
const requests = [
    {
        id: randomUUID(), kind: 'change', title: 'Let drivers log overtime from the app',
        details: 'Drivers finish late on delivery days. They should be able to log overtime hours and HR approves them in Odoo.',
        status: 'estimated', estimate: { amount: 640, hours: 16, note: 'New overtime screen in the app, linked to Odoo timesheets. About one week after approval.' },
        createdAt: iso(-6), createdBy: { id: 'a-nadia', name: 'Nadia Faris' }, updatedAt: iso(-2),
        history: [{ at: iso(-6), by: 'Nadia Faris', action: 'submitted' }, { at: iso(-2), by: 'Shadow support', action: 'estimated' }],
    },
    {
        id: randomUUID(), kind: 'problem', title: 'Check-in rejected at the Hidd warehouse',
        details: 'Three drivers were told they were outside the site although they were at the gate.',
        status: 'done', createdAt: iso(-18), createdBy: { id: 'a-nadia', name: 'Nadia Faris' }, updatedAt: iso(-15),
        history: [{ at: iso(-18), by: 'Nadia Faris', action: 'submitted' }, { at: iso(-17), by: 'Shadow support', action: 'in_progress' }, { at: iso(-15), by: 'Shadow support', action: 'done' }],
    },
];
const audit = [
    { id: randomUUID(), timestamp: iso(-0.2), actor: 'Nadia Faris', action: 'signed_in' },
    { id: randomUUID(), timestamp: iso(-1.1), actor: 'Nadia Faris', action: 'phone.released', details: { employee_id: 109 } },
    { id: randomUUID(), timestamp: iso(-2), actor: 'Shadow support', action: 'change_request.estimated', details: { title: 'Let drivers log overtime from the app', amount: 640 } },
    { id: randomUUID(), timestamp: iso(-3.4), actor: 'Omar Haddad', action: 'checkin.rules_changed', details: { default_radius_m: 150 } },
    { id: randomUUID(), timestamp: iso(-6), actor: 'Nadia Faris', action: 'request.submitted', details: { title: 'Let drivers log overtime from the app' } },
    { id: randomUUID(), timestamp: iso(-9), actor: 'Nadia Faris', action: 'employee.invited', details: { name: 'Tariq Nasser' } },
    { id: randomUUID(), timestamp: iso(-15), actor: 'Shadow support', action: 'change_request.done', details: { title: 'Check-in rejected at the Hidd warehouse' } },
];
const log = (actor, action, details) => audit.unshift({ id: randomUUID(), timestamp: new Date().toISOString(), actor, action, details });
const seatsUsed = () => employees.filter((e) => e.app_status === 'active').length + 27;
const nameOf = (id) => employees.find((e) => e.id === id)?.name ?? null;

const fail = (status, error) => ({ status, body: { error } });
const ok = (body, status = 200) => ({ status, body });
const isManager = (a) => a.role === 'owner' || a.role === 'hr_admin';

function authed(admin, method, path, query, body) {
    if (method === 'GET' && path === '/me') return ok({ admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role }, company });
    if (method === 'GET' && path === '/overview') {
        return ok({
            company, seats: { used: seatsUsed(), limit: 50 },
            activated_employees: seatsUsed(),
            phones_for_checkin: phones.length, devices_with_notifications: 39, renewal: iso(5),
            open_requests: requests.filter((r) => !['done', 'declined'].includes(r.status)).length,
            awaiting_your_approval: requests.filter((r) => r.status === 'estimated').length,
        });
    }
    if (method === 'GET' && path === '/employees') {
        const q = (query.get('q') ?? '').toLowerCase();
        const page = Math.max(1, Number(query.get('page') ?? 1));
        const limit = Math.min(50, Number(query.get('limit') ?? 25));
        const list = employees.filter((e) => !q || e.name.toLowerCase().includes(q) || e.work_email.includes(q))
            .map((e) => ({ ...e, phone_bound: phones.some((p) => p.employee_id === e.id) }));
        return ok({ employees: list.slice((page - 1) * limit, page * limit), page, limit, has_more: list.length > page * limit });
    }
    let m = path.match(/^\/employees\/(\d+)\/(invite|access)$/);
    if (m) {
        if (!isManager(admin)) return fail(403, 'Your role cannot do this.');
        const e = employees.find((x) => x.id === Number(m[1]));
        if (!e) return fail(404, 'Employee not found in your Odoo');
        if (m[2] === 'invite' && method === 'POST') {
            log(admin.name, 'employee.invited', { name: e.name });
            return ok({ invite_code: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(), employee_id: e.id, name: e.name, expires_at: iso(1) });
        }
        if (m[2] === 'access' && method === 'DELETE') {
            e.app_status = 'not_invited'; e.activated_at = null;
            const i = phones.findIndex((p) => p.employee_id === e.id); if (i >= 0) phones.splice(i, 1);
            log(admin.name, 'employee.access_removed', { employee_id: e.id });
            return ok({ success: true });
        }
    }
    if (method === 'GET' && path === '/phones') return ok({ phones: phones.map((p) => ({ ...p, name: nameOf(p.employee_id) })) });
    m = path.match(/^\/phones\/(\d+)$/);
    if (m && method === 'DELETE') {
        if (!isManager(admin)) return fail(403, 'Your role cannot do this.');
        const i = phones.findIndex((p) => p.employee_id === Number(m[1])); if (i >= 0) phones.splice(i, 1);
        log(admin.name, 'phone.released', { employee_id: Number(m[1]) });
        return ok({ success: true });
    }
    if (path === '/checkin' && method === 'GET') return ok(checkin);
    if (path === '/checkin' && method === 'PUT') {
        if (!isManager(admin)) return fail(403, 'Your role cannot do this.');
        checkin = { ...checkin, ...body }; log(admin.name, 'checkin.rules_changed', body);
        return ok(checkin);
    }
    if (path === '/billing' && method === 'GET') {
        if (admin.role === 'hr_admin') return fail(403, 'Your role cannot do this.');
        return ok({ plan: { id: 'professional', name: 'Professional', support: 'Priority (24h)', seat_limit: 50 }, status: 'active', frequency: 'monthly', started: iso(-90), renewal: iso(5), monthly_amount: 599, billing_source: 'fixed', price_per_employee: null, seats_used: seatsUsed() });
    }
    if (path === '/requests' && method === 'GET') return ok({ requests: [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
    if (path === '/requests' && method === 'POST') {
        if (admin.role === 'viewer' || (admin.role === 'hr_admin' && !['change', 'problem'].includes(body.kind))) return fail(403, 'Your role cannot send this kind of request.');
        const now = new Date().toISOString();
        const r = { id: randomUUID(), kind: body.kind, title: body.title, details: body.details ?? '', status: 'submitted', createdAt: now, createdBy: { id: admin.id, name: admin.name }, updatedAt: now, history: [{ at: now, by: admin.name, action: 'submitted' }] };
        requests.push(r); log(admin.name, 'request.submitted', { title: r.title });
        return ok({ request: r }, 201);
    }
    m = path.match(/^\/requests\/([^/]+)\/(approve|decline)$/);
    if (m && method === 'POST') {
        if (admin.role !== 'owner') return fail(403, 'Your role cannot do this.');
        const r = requests.find((x) => x.id === m[1]);
        if (!r) return fail(404, 'Request not found');
        if (r.status !== 'estimated') return fail(409, 'Only a request with an estimate can be approved or declined.');
        r.status = m[2] === 'approve' ? 'approved' : 'declined'; r.updatedAt = new Date().toISOString();
        r.history.push({ at: r.updatedAt, by: admin.name, action: r.status });
        log(admin.name, `request.${r.status}`, { title: r.title });
        return ok({ request: r });
    }
    if (path === '/audit' && method === 'GET') return ok({ events: audit });
    if (path === '/admins') {
        if (admin.role !== 'owner') return fail(403, 'Your role cannot do this.');
        if (method === 'GET') return ok({ admins });
        if (method === 'POST') {
            if (admins.some((a) => a.email === body.email?.toLowerCase())) return fail(409, 'This email is already a company admin.');
            const a = { id: randomUUID(), email: String(body.email).toLowerCase(), name: body.name, role: body.role, createdAt: new Date().toISOString(), createdBy: admin.name };
            admins.push(a); log(admin.name, 'admin.added', { name: a.name });
            return ok({ admin: a }, 201);
        }
    }
    m = path.match(/^\/admins\/([^/]+)$/);
    if (m && method === 'DELETE') {
        if (admin.role !== 'owner') return fail(403, 'Your role cannot do this.');
        if (m[1] === admin.id) return fail(400, 'You cannot remove yourself. Ask another owner.');
        const i = admins.findIndex((a) => a.id === m[1]); if (i < 0) return fail(404, 'Admin not found');
        log(admin.name, 'admin.removed', { name: admins[i].name }); admins.splice(i, 1);
        return ok({ success: true });
    }
    return fail(404, 'Not found');
}

function handle(method, path, query, body, auth) {
    if (path === '/auth/request-code' && method === 'POST') return ok({ success: true, message: 'If this email can sign in to that company, a code is on its way.' });
    if (path === '/auth/verify' && method === 'POST') {
        const admin = admins.find((a) => a.email === String(body.email ?? '').toLowerCase());
        if (String(body.company_code ?? '').toUpperCase() !== company.code || !admin || body.code !== SAMPLE_CODE) return fail(401, 'That code is not right, or it has expired.');
        const token = randomUUID();
        sessions.set(token, admin.id); admin.lastSignInAt = new Date().toISOString();
        log(admin.name, 'signed_in');
        return ok({ token, admin, company });
    }
    const admin = admins.find((a) => a.id === sessions.get(auth.replace(/^Bearer /, '')));
    if (!admin) return fail(401, 'Sign in to the company console.');
    return authed(admin, method, path, query, body);
}

createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        const url = new URL(req.url, `http://localhost:${port}`);
        const path = url.pathname.replace(/^\/company/, '');
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch { /* keep empty */ }
        const result = handle(req.method, path, url.searchParams, body, req.headers.authorization ?? '');
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result.body));
    });
}).listen(port, () => process.stdout.write(`sample company API on http://localhost:${port}\n`));
