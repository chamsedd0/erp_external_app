import { companyApi } from '@/lib/api';
import { saveCheckin } from '@/lib/actions';
import { canManage, type CheckinRules, type Me } from '@/lib/types';
import { DSCard, DSPageHeader } from '@/components/ui/primitives';
import { ActionForm } from '@/components/actions';

export const metadata = { title: 'Check-in rules' };

export default async function CheckinPage() {
    const [me, rules] = await Promise.all([companyApi<Me>('/me'), companyApi<CheckinRules>('/checkin')]);
    const manage = canManage(me.admin.role);

    const fields = (
        <fieldset disabled={!manage} style={{ border: 'none', margin: 0, padding: 0 }}>
            <label className="toggle-row">
                <input type="checkbox" name="geofence_enabled" defaultChecked={rules.geofence_enabled} />
                <span>
                    <span style={{ fontWeight: 500 }}>Only on site</span>
                    <span style={{ display: 'block', fontSize: 13, color: 'var(--text-2)', marginTop: 2 }}>Employees can check in or out only near their work address in Odoo.</span>
                </span>
            </label>
            <label className="toggle-row">
                <input type="checkbox" name="require_biometric" defaultChecked={rules.require_biometric} />
                <span>
                    <span style={{ fontWeight: 500 }}>Face ID or fingerprint</span>
                    <span style={{ display: 'block', fontSize: 13, color: 'var(--text-2)', marginTop: 2 }}>The phone confirms it is the employee, on their own bound phone.</span>
                </span>
            </label>
            <div style={{ paddingTop: 16 }}>
                <label htmlFor="radius" className="field-label">Default radius, in metres</label>
                <input id="radius" name="default_radius_m" type="number" min={20} max={5000} step={10} defaultValue={rules.default_radius_m} className="field-input num" style={{ maxWidth: 160 }} />
                <div className="meta" style={{ marginTop: 6 }}>Used when a work address in Odoo has no radius of its own</div>
            </div>
        </fieldset>
    );

    return (
        <div className="page page-fade">
            <DSPageHeader title="Check-in rules" subtitle="How employees check in and out from the app" />
            <div className="grid-main">
                <DSCard padding={20}>
                    {manage ? <ActionForm action={saveCheckin} submitLabel="Save rules">{fields}</ActionForm> : fields}
                </DSCard>
                <DSCard padding={20}>
                    <h2 className="section-title">Work sites</h2>
                    <p style={{ margin: '12px 0 0', color: 'var(--text-2)', fontSize: 14, lineHeight: '22px' }}>
                        A work site is the employee&apos;s work address in Odoo, with its latitude and longitude. Set those in Odoo under the contact&apos;s geolocation; a contact can also carry its own radius. Shadow picks up changes on the next check-in.
                    </p>
                </DSCard>
            </div>
        </div>
    );
}
