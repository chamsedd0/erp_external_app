"""Seed the store-review demo company on https://shadow-demo-co.odoo.com.

Installs the apps Shadow uses, then creates one synthetic employee (Alex Morgan,
Badge ID DEMO01) with a leave balance and a little history, so the reviewer's
screens aren't empty. Safe to run again: it reuses what already exists.

The password is read from ODOO_PASSWORD or asked for at the prompt; it is never
written anywhere.
"""
import getpass
import os
import sys
import xmlrpc.client

URL = os.environ.get("ODOO_URL", "https://testinstance.odoo.com")
DB = os.environ.get("ODOO_DB", "testinstance")
LOGIN = os.environ.get("ODOO_LOGIN", "posturecorrectiontest@gmail.com")
PASSWORD = os.environ.get("ODOO_PASSWORD") or getpass.getpass(f"Odoo password for {LOGIN}: ")

APPS = ["hr", "hr_holidays", "hr_expense", "helpdesk", "hr_attendance", "maintenance", "hr_timesheet"]
EMPLOYEE = {
    "name": "Alex Morgan",
    "job_title": "Operations Analyst",
    "work_email": "demo@octagonnine.com",
    "barcode": "DEMO01",
    "pin": "482916",  # Odoo's own employee PIN; Badge ID + PIN login checks it
}

common = xmlrpc.client.ServerProxy(f"{URL}/xmlrpc/2/common", allow_none=True)
models = xmlrpc.client.ServerProxy(f"{URL}/xmlrpc/2/object", allow_none=True)
uid = common.authenticate(DB, LOGIN, PASSWORD, {})
if not uid:
    sys.exit("Login failed: wrong password, or two-factor authentication is on for this user.")
print("Odoo", common.version()["server_version"], "- signed in as uid", uid)


def call(model, method, *args, **kw):
    return models.execute_kw(DB, uid, PASSWORD, model, method, list(args), kw)


def act(model, method, ids):
    """Run a button method; methods that return None come back as a marshalling fault."""
    try:
        call(model, method, ids)
    except xmlrpc.client.Fault as f:
        if "cannot marshal None" not in str(f):
            raise


def fields(model):
    return set(call(model, "fields_get", attributes=["type"]))


def find_or_create(model, domain, vals):
    ids = call(model, "search", domain, limit=1)
    return ids[0] if ids else call(model, "create", vals)


def step(title):
    def wrap(fn):
        print(f"\n== {title}")
        try:
            fn()
        except Exception as e:  # report and carry on, so one version difference doesn't stop the rest
            print("   FAILED:", str(e).strip().splitlines()[-1][:300])
        return fn
    return wrap


state = {}


@step("Apps")
def _():
    mods = call("ir.module.module", "search_read", [["name", "in", APPS]], fields=["name", "state"])
    todo = [m["id"] for m in mods if m["state"] != "installed"]
    missing = set(APPS) - {m["name"] for m in mods}
    if missing:
        print("   not available here:", ", ".join(sorted(missing)))
    if todo:
        print("   installing", ", ".join(m["name"] for m in mods if m["id"] in todo), "(takes a few minutes)")
        act("ir.module.module", "button_immediate_install", todo)
    print("   installed:", ", ".join(sorted(m["name"] for m in call(
        "ir.module.module", "search_read", [["name", "in", APPS], ["state", "=", "installed"]], fields=["name"]))))


@step("Company")
def _():
    company_id = call("res.users", "read", [uid], ["company_id"])[0]["company_id"][0]
    call("res.company", "write", [company_id], {"name": "Shadow Demo Co"})
    print("   company name: Shadow Demo Co")


@step("Employee Alex Morgan")
def _():
    user_id = find_or_create("res.users", [["login", "=", EMPLOYEE["work_email"]]], {
        "name": EMPLOYEE["name"], "login": EMPLOYEE["work_email"], "email": EMPLOYEE["work_email"],
    })
    dept = find_or_create("hr.department", [["name", "=", "Operations"]], {"name": "Operations"})
    job = find_or_create("hr.job", [["name", "=", "Operations Analyst"]], {"name": "Operations Analyst"})
    manager = call("hr.employee", "search", [["user_id", "=", uid]], limit=1)

    emp_fields = fields("hr.employee")
    vals = dict(EMPLOYEE, department_id=dept, job_id=job, user_id=user_id)
    if manager:
        vals["parent_id"] = manager[0]
    for f in ("leave_manager_id", "expense_manager_id", "attendance_manager_id"):
        if f in emp_fields:
            vals[f] = uid

    # Creating the user may already have created an employee for it; reuse that one.
    existing = call("hr.employee", "search", ["|", ["barcode", "=", EMPLOYEE["barcode"]], ["user_id", "=", user_id]], limit=1)
    if existing:
        call("hr.employee", "write", existing, vals)
        emp_id = existing[0]
    else:
        emp_id = call("hr.employee", "create", vals)
    state.update(emp=emp_id, user=user_id)
    print(f"   employee id {emp_id}, user id {user_id}, Badge ID {EMPLOYEE['barcode']}")


@step("Paid time off: 20-day allocation")
def _():
    # Odoo 20 folded hr.leave.type into hr.work.entry.type
    has_leave_type = call("ir.model", "search_count", [["model", "=", "hr.leave.type"]])
    type_model, type_field = ("hr.leave.type", "holiday_status_id") if has_leave_type \
        else ("hr.work.entry.type", "work_entry_type_id")
    state["type_field"] = type_field
    types = call(type_model, "search_read", [["name", "=", "Paid Time Off"]], fields=["name"], limit=1)
    if not types and type_model == "hr.work.entry.type":
        call(type_model, "create", {"name": "Paid Time Off", "code": "PTO", "requires_allocation": True,
                                    "time_off_selectable": True, "leave_validation_type": "manager",
                                    "request_unit": "half_day", "country_id": False})
        types = call(type_model, "search_read", [["name", "=", "Paid Time Off"]], fields=["name"], limit=1)
    types = types or call(type_model, "search_read", [], fields=["name"], limit=1)
    state["leave_type"] = types[0]["id"]
    print(f"   leave type: {types[0]['name']} ({type_model} {types[0]['id']})")
    alloc = call("hr.leave.allocation", "search", [["employee_id", "=", state["emp"]],
                                                   [type_field, "=", state["leave_type"]]], limit=1)
    if not alloc:
        vals = {"name": "Annual allowance 2026", type_field: state["leave_type"],
                "employee_id": state["emp"], "number_of_days": 20, "date_from": "2026-01-01"}
        if "allocation_type" in fields("hr.leave.allocation"):
            vals["allocation_type"] = "regular"
        alloc = [call("hr.leave.allocation", "create", vals)]
    for method in ("action_approve", "action_validate"):
        if call("hr.leave.allocation", "read", alloc, ["state"])[0]["state"] == "validate":
            break
        try:
            act("hr.leave.allocation", method, alloc)
        except xmlrpc.client.Fault:
            pass
    print("   allocation state:", call("hr.leave.allocation", "read", alloc, ["state"])[0]["state"])


@step("Time-off history")
def _():
    if call("hr.leave", "search_count", [["employee_id", "=", state["emp"]]]) >= 2:
        print("   already has requests, skipped")
        return
    requests = [("Family visit", "2026-10-13", "2026-10-14", True),
                ("Winter break", "2026-12-21", "2026-12-23", False)]
    for name, start, end, approve in requests:
        vals = {"name": name, state["type_field"]: state["leave_type"], "employee_id": state["emp"],
                "request_date_from": start, "request_date_to": end}
        try:
            leave = call("hr.leave", "create", vals)
        except xmlrpc.client.Fault:
            leave = call("hr.leave", "create", dict(vals, date_from=f"{start} 07:00:00", date_to=f"{end} 16:00:00"))
        if approve:
            for method in ("action_approve", "action_validate"):
                if call("hr.leave", "read", [leave], ["state"])[0]["state"] == "validate":
                    break
                try:
                    act("hr.leave", method, [leave])
                except xmlrpc.client.Fault:
                    pass
        print(f"   {name} {start}..{end}:", call("hr.leave", "read", [leave], ["state"])[0]["state"])


@step("Expenses")
def _():
    if call("hr.expense", "search_count", [["employee_id", "=", state["emp"]]]):
        print("   already has expenses, skipped")
        return
    product = call("product.product", "search", [["can_be_expensed", "=", True]], limit=1)
    exp_fields = fields("hr.expense")
    for name, date, amount in [("Client lunch", "2026-10-20", 24.5), ("Taxi to client site", "2026-10-27", 8.0)]:
        vals = {"name": name, "employee_id": state["emp"], "date": date}
        if product:
            vals["product_id"] = product[0]
        if "total_amount_currency" in exp_fields:
            vals["total_amount_currency"] = amount
        else:
            vals.update(unit_amount=amount, quantity=1)
        print(f"   {name}: id", call("hr.expense", "create", vals))


@step("Helpdesk ticket")
def _():
    partner = call("res.users", "read", [state["user"]], ["partner_id"])[0]["partner_id"][0]
    if call("helpdesk.ticket", "search_count", [["partner_id", "=", partner]]):
        print("   already has a ticket, skipped")
        return
    team = call("helpdesk.team", "search", [], limit=1)
    vals = {"name": "VPN does not connect from home", "partner_id": partner,
            "description": "Since Monday the VPN client times out when I work from home."}
    if team:
        vals["team_id"] = team[0]
    print("   ticket id", call("helpdesk.ticket", "create", vals))


@step("Attendance")
def _():
    if call("hr.attendance", "search_count", [["employee_id", "=", state["emp"]]]):
        print("   already has attendance, skipped")
        return
    for day in ("2026-10-29", "2026-10-30"):
        call("hr.attendance", "create", {"employee_id": state["emp"],
                                         "check_in": f"{day} 05:00:00", "check_out": f"{day} 13:30:00"})
    print("   2 days added")


@step("Tidy time-off types (Odoo 20)")
def _():
    if state.get("type_field") != "work_entry_type_id":
        return
    unit = call("hr.work.entry.type", "fields_get", ["unit_of_measure"], attributes=["selection"])["unit_of_measure"]
    print("   unit options:", unit["selection"])
    if any(value == "day" for value, _label in unit["selection"]):
        call("hr.work.entry.type", "write", [state["leave_type"]], {"unit_of_measure": "day"})
    # Payroll-only entries (overtime, out of contract, ...) stay out of the employee's picker
    keep = ["Paid Time Off", "Leave without pay", "Compensatory Time Off"]
    clutter = call("hr.work.entry.type", "search", [["time_off_selectable", "=", True], ["name", "not in", keep]])
    if clutter:
        call("hr.work.entry.type", "write", clutter, {"time_off_selectable": False})
    print(f"   hid {len(clutter)} payroll types from the picker")


@step("Time-off types the app will list")
def _():
    if state.get("type_field") == "work_entry_type_id":
        rows = call("hr.work.entry.type", "search_read", [["time_off_selectable", "=", True]],
                    fields=["name", "country_id", "virtual_remaining_leaves", "unit_of_measure"],
                    context={"employee_id": state["emp"]})
        for r in rows:
            print(f"   {r['id']:4} {r['name']:35} {r['country_id'] and r['country_id'][1] or '':10} "
                  f"balance {r['virtual_remaining_leaves']} {r['unit_of_measure']}")


print(f"""
Done. Register the client in the admin app with:
  Odoo URL   {URL}
  Database   {DB}
  Username   {LOGIN}
  Password   (the one you just typed)
Then create an invite for employee id {state.get('emp', '?')}.""")
