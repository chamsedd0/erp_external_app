"""Read-only look at the demo Odoo 20: how time-off types work now that hr.leave.type is gone."""
import getpass
import os
import sys
import xmlrpc.client

URL = "https://shadow-demo-co.odoo.com"
DB = "shadow-demo-co"
LOGIN = os.environ.get("ODOO_LOGIN", "octagonnine9@gmail.com")
PASSWORD = os.environ.get("ODOO_PASSWORD") or getpass.getpass(f"Odoo password for {LOGIN}: ")

common = xmlrpc.client.ServerProxy(f"{URL}/xmlrpc/2/common", allow_none=True)
models = xmlrpc.client.ServerProxy(f"{URL}/xmlrpc/2/object", allow_none=True)
uid = common.authenticate(DB, LOGIN, PASSWORD, {})
if not uid:
    sys.exit("Login failed.")


def call(model, method, *args, **kw):
    return models.execute_kw(DB, uid, PASSWORD, model, method, list(args), kw)


print("== Companies")
for c in call("res.company", "search_read", [], fields=["name", "country_id"]):
    print(f"   {c['id']} {c['name']} {c['country_id'] and c['country_id'][1]}")

print("\n== hr.work.entry.type fields")
fs = call("hr.work.entry.type", "fields_get", attributes=["type", "relation", "string"])
skip = ("message_", "activity_", "website_", "create_", "write_", "__")
names = sorted(n for n in fs if not n.startswith(skip))
for n in names:
    print(f"   {n:34} {fs[n]['type']:10} {fs[n].get('relation') or '':24} {fs[n]['string']}")

wanted = [n for n in ("name", "code", "company_id", "country_id", "active", "is_leave", "time_type", "requires_allocation",
                      "leave_validation_type", "allocation_validation_type", "virtual_remaining_leaves",
                      "remaining_leaves", "max_leaves", "employee_requests", "request_unit") if n in fs]
print("\n== Types as seen for employee 1 (Alex)")
rows = call("hr.work.entry.type", "search_read", [], fields=wanted, context={"employee_id": 1})
for r in rows:
    print("  ", {k: (v[1] if isinstance(v, list) and len(v) == 2 else v) for k, v in r.items()})
