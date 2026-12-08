# Company console: letting each client company run its own side

Status: proposal for the 8 December 2026 client meeting. Nothing here is built yet.

## The problem

Today there are two ways into Shadow:

| Who | Where | How they sign in | What they can do |
|---|---|---|---|
| Employees | The phone app | Company code, employee ID, one-time activation code, PIN | Their own requests |
| Us (operator) | The operator console | One shared admin password (`x-admin-secret` on `/admin/*`) | Everything, for every company |

There is nothing in between. When a client company hires someone, loses a phone, wants a new check-in site or more seats, it has to ask us. With one or two companies that is fine. With dozens it turns support into a full-time job, and every one of those requests is time the maintenance fee has to cover.

## Goal

Give each client company a console of its own, where its HR people handle day-to-day work for **their company only**, while we keep control of the platform: Odoo connections, plans and prices, and the app itself.

Not goals for now: letting companies edit their Odoo connection, change prices, see other companies, or touch anything in Odoo itself (HR still approves requests in Odoo).

## Who gets access

| Role | Who | Notes |
|---|---|---|
| Operator | Us | Unchanged. Sees and does everything, in every company. |
| Company owner | The client's main contact | One or two per company. Manages the other admins and billing. |
| HR admin | HR staff | Employees, phones, check-in rules. No billing. |
| Viewer (later) | Finance or managers | Read-only: activity, invoices. |

What each role can do:

| Action | Owner | HR admin | Viewer |
|---|---|---|---|
| See employees, phones and activity | Yes | Yes | Yes |
| Invite or remove employees | Yes | Yes | No |
| Reset a PIN, release a lost phone | Yes | Yes | No |
| Set check-in sites and rules | Yes | Yes | No |
| See invoices and plan | Yes | No | Yes |
| Add seats or change plan | Yes | No | No |
| Send a change request to us | Yes | Yes | No |
| Add or remove company admins | Yes | No | No |
| See the audit log | Yes | Yes | Yes |

## What the company console contains

1. **Home**: seats used of the plan, employees active this week, phones registered, anything needing action (expired invites, phones not seen for 30 days).
2. **Employees**: list with search and paging (an Enterprise client can have hundreds), invite by employee ID and work email, resend or cancel an invite, remove access, reset PIN.
3. **Phones**: registered devices per employee, release a lost phone so the employee can activate a new one.
4. **Check-in**: work sites with radius, which employees must check in on site, recent corrections to review. This builds on the existing geofenced attendance work.
5. **Billing**: current plan, seats, next renewal, invoices and quotations to download, request more seats or a plan change (owner only).
6. **Requests to Shadow**: send a change request or report a problem, see its status, estimate and approval. This is where the change process from the deck lives: request, estimate, written approval.
7. **Audit log**: who did what and when, including actions we take as operator, shown as "Shadow support".
8. **Admins** (owner only): add or remove HR admins and viewers.

## How it fits the current system

What already exists and can be reused:

- Employee tokens are JWTs that already carry `tenantId` and `role` (`backend/src/lib/authContext.ts`).
- Employee invites and PIN credentials are stored per company (`backend/src/lib/portalAuthStore.ts`).
- There is a per-company audit log key, `shadow:t:<tenant>:admin_audit` (`backend/src/lib/adminAuditStore.ts`).
- All company data in Redis is already prefixed per company (`shadow:t:<tenant>:…`).
- The operator console's design system (`admin_app/DESIGN-SYSTEM.md`) can be reused as is.

What is new:

### A separate route group and token

- New backend routes under `/company/*`, separate from `/admin/*`.
- Company admins get their own token type (for example `aud: "company-console"`), with `tenantId`, `adminId` and `role` inside.
- **Every `/company/*` handler takes the company from the token, never from the URL or the request body.** This is the single most important rule: it is what stops company A from reading company B.
- Role checks happen on the server for every action, not only by hiding buttons.
- Every write goes into the company's audit log with the admin's name.

### How company admins sign in

| Option | How it works | For | Against |
|---|---|---|---|
| A. Email one-time code (recommended for phase 1) | Admin types their work email, gets a 6-digit code, session lasts a working day | No passwords for us to store or leak; simple | Depends on email delivery |
| B. Password plus authenticator app | Classic login with two-factor | Works offline from email | More to build, password resets to support |
| C. Sign in with their Odoo account | We check their Odoo login and that they are in the HR manager group | No new account; HR rights come from Odoo | They type their Odoo password into our site, and it depends on each Odoo being reachable |

Option A first; B can be added for companies that ask for it.

### A separate app

A new Next.js app (for example `company.octagonnine.com`), built with the same design system, rather than adding company screens to the operator console. That keeps operator-only code and the operator password out of anything a client can load, and lets the two be deployed separately.

## Built for many companies

- **Isolation tests**: for every `/company/*` route, an automated test that a token for company A gets nothing from company B.
- **Rate limits per company** as well as per address, so one busy company cannot slow the others.
- **Paging** on every list (employees, phones, audit log).
- **Fewer calls to Odoo**: read employee lists once and cache them briefly, as the schema cache already does, instead of calling Odoo on every page view.
- **Operator access stays logged**: when we open a company's console as support, that shows in their audit log.
- **Operator accounts**: the operator console still uses one shared password. Once clients can see an audit log that names "Shadow support", it is worth moving the operator side to named accounts too, so we know which of us did what.

## Phases

| Phase | What ships | Done when | Estimate |
|---|---|---|---|
| 1 | Company sign-in (email code), owner and HR admin roles, Home, Employees (invite, remove, reset PIN), Phones (release), audit log | A pilot company's HR invites and removes employees without contacting us; isolation tests pass | [__ weeks] |
| 2 | Billing page (plan, seats, renewals, invoices and quotations), seat and plan change requests, Requests to Shadow with estimates and approvals | A change request goes from the company to an approved estimate without email | [__ weeks] |
| 3 | Check-in sites and rules, correction review, viewer role, admin management, optional password plus authenticator login | A company sets up a new work site itself | [__ weeks] |

Each phase can be priced as a fixed-price change under the rates we agree.

## Questions for the client

1. Should company admins be able to change their plan themselves, or only request it?
2. Do we want online card payment in the billing page, or keep payment outside Shadow?
3. Which client would pilot phase 1?
4. Is the company console included in the subscription, or an add-on for higher plans?
