import React, { useCallback, useEffect, useState } from 'react';
import { View, TouchableOpacity, ActivityIndicator } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { Fingerprint, LogIn, LogOut, MapPin, MapPinOff, ScanFace } from 'lucide-react-native';
import { Text } from './ui/text';
import { useColor } from '../hooks/useColor';
import { apiClient, type AttendanceStatus, type ApiCodedError } from '../api/client';
import { useSession } from '../providers/auth-context';
import { useToast } from '../providers/toast-context';
import { t } from '../lib/i18n';
import {
    assertBiometricReady,
    createDeviceSecret,
    deviceLabel,
    getBiometricKind,
    getCurrentFix,
    isPhoneLinkedLocally,
    readDeviceSecret,
    type BiometricKind,
} from '../lib/attendance-device';

type Phase = 'idle' | 'locating' | 'verifying' | 'saving';

function formatTime(iso: string | null | undefined): string {
    if (!iso) return '';
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function elapsed(iso: string | null | undefined, now: number): string {
    if (!iso) return '';
    const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

/** Translated copy for an error code from the server or from lib/attendance-device. */
export function attendanceErrorMessage(e: ApiCodedError | any): string {
    const code: string | undefined = e?.code;
    const body = e?.body ?? {};
    switch (code) {
        case 'OUTSIDE_GEOFENCE':
            return t('attendance.errors.outside', { distance: body.distance_m ?? '?', site: body.site_name ?? '', radius: body.radius_m ?? '?' });
        case 'NO_WORK_LOCATION':
        case 'GEOFENCE_NOT_CONFIGURED':
        case 'LOCATION_MOCKED':
        case 'LOW_ACCURACY':
        case 'DEVICE_MISMATCH':
        case 'DEVICE_NOT_ENROLLED':
        case 'BIOMETRIC_REQUIRED':
        case 'ATTENDANCE_UNAVAILABLE':
        case 'LOCATION_DENIED':
        case 'LOCATION_OFF':
        case 'LOCATION_TIMEOUT':
        case 'BIOMETRIC_UNAVAILABLE':
        case 'BIOMETRIC_NOT_ENROLLED':
        case 'BIOMETRIC_CANCELLED':
        case 'BIOMETRIC_FAILED':
        case 'PHONE_RELINK_NEEDED':
            return t(`attendance.errors.${code}`);
        default:
            return e?.message || t('attendance.errors.generic');
    }
}

/** `refreshSignal`: bump it (e.g. on pull-to-refresh) to reload the status. */
export function AttendanceCard({ refreshSignal = 0 }: { refreshSignal?: number }) {
    const { user, tenantCode } = useSession();
    const toast = useToast();
    const [status, setStatus] = useState<AttendanceStatus | null>(null);
    const [phase, setPhase] = useState<Phase>('idle');
    const [error, setError] = useState<string | null>(null);
    const [bioKind, setBioKind] = useState<BiometricKind>('generic');
    const [now, setNow] = useState(Date.now());

    const text = useColor('text');
    const muted = useColor('textMuted');
    const primary = useColor('primary');
    const primaryForeground = useColor('primaryForeground');
    const success = useColor('semanticSuccess' as any);
    const warning = useColor('semanticWarning' as any);
    const danger = useColor('semanticError' as any);

    const refresh = useCallback(async () => {
        try {
            setStatus(await apiClient.getAttendanceStatus());
        } catch {
            // Keep the last known state; the card hides itself if we never got one.
        }
    }, []);

    useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
    useEffect(() => { if (refreshSignal) refresh(); }, [refreshSignal, refresh]);
    useEffect(() => { getBiometricKind().then(setBioKind); }, []);
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(id);
    }, []);

    if (!status || !status.available || !user?.id) return null;

    const checkedIn = !!status.checked_in;
    const accent = checkedIn ? success : primary;
    const geofence = status.geofence;
    const sites = geofence?.sites ?? [];
    const noSites = !!geofence?.enabled && sites.length === 0;
    const biometricRequired = !!status.biometric?.required;
    const busy = phase !== 'idle';

    const ButtonIcon = biometricRequired ? (bioKind === 'face' ? ScanFace : Fingerprint) : (checkedIn ? LogOut : LogIn);
    const buttonLabel = busy
        ? t(`attendance.phase.${phase}`)
        : t(checkedIn ? 'attendance.checkOut' : 'attendance.checkIn');

    async function punch() {
        if (busy || !user?.id) return;
        const action: 'check_in' | 'check_out' = checkedIn ? 'check_out' : 'check_in';
        const tenant = tenantCode ?? 'tenant';
        setError(null);
        try {
            // Location first: nobody should have to scan their face just to learn they are too far away.
            setPhase('locating');
            const fix = await getCurrentFix();

            let device_secret: string | undefined;
            if (biometricRequired) {
                setPhase('verifying');
                await assertBiometricReady();
                const prompt = t(action === 'check_in' ? 'attendance.promptIn' : 'attendance.promptOut');
                const linkedHere = await isPhoneLinkedLocally(tenant, user.id);
                if (status?.biometric?.enrolled && linkedHere) {
                    device_secret = await readDeviceSecret(tenant, user.id, prompt);
                } else {
                    // First use (or after an admin reset): link this phone. The server refuses
                    // with DEVICE_MISMATCH if another phone is still linked.
                    device_secret = await createDeviceSecret(tenant, user.id, prompt);
                    await apiClient.enrollAttendanceDevice({ device_secret, ...deviceLabel() });
                }
            }

            setPhase('saving');
            const result = await apiClient.punchAttendance({ action, ...fix, device_secret });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
            toast.success(t(action === 'check_in' ? 'attendance.checkedInAt' : 'attendance.checkedOutAt', { time: formatTime(result.time) }));
            await refresh();
        } catch (e: any) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
            if (e?.code === 'ALREADY_CHECKED_IN' || e?.code === 'NOT_CHECKED_IN') {
                await refresh();
                toast.info(t(`attendance.errors.${e.code}`));
            } else {
                setError(attendanceErrorMessage(e));
                if (e?.code === 'DEVICE_NOT_ENROLLED') await refresh();
            }
        } finally {
            setPhase('idle');
        }
    }

    return (
        <View style={{ backgroundColor: accent + '18', borderRadius: 32, padding: 24, gap: 16 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ backgroundColor: accent + '30', padding: 10, borderRadius: 14 }}>
                    <MapPin size={20} color={accent} strokeWidth={2.5} />
                </View>
                <View style={{ backgroundColor: accent + '30', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 100 }}>
                    <Text style={{ fontFamily: 'DMSans_700Bold', fontSize: 12, color: accent }}>
                        {t(checkedIn ? 'attendance.statusIn' : 'attendance.statusOut')}
                    </Text>
                </View>
            </View>

            <View>
                <Text style={{ fontSize: 15, color: accent, opacity: 0.9, marginBottom: 4, fontFamily: 'DMSans_500Medium' }}>
                    {t('attendance.title')}
                </Text>
                <Text style={{ fontSize: 30, fontFamily: 'Outfit_700Bold', letterSpacing: -0.5, color: text }}>
                    {checkedIn
                        ? t('attendance.since', { time: formatTime(status.open_attendance?.check_in) })
                        : t('attendance.notCheckedIn')}
                </Text>
                {checkedIn && (
                    <Text style={{ fontFamily: 'DMSans_500Medium', fontSize: 14, color: muted, marginTop: 2 }}>
                        {t('attendance.worked', { duration: elapsed(status.open_attendance?.check_in, now) })}
                    </Text>
                )}
            </View>

            {geofence?.enabled && (
                noSites ? (
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                        <MapPinOff size={16} color={warning} style={{ marginTop: 2 }} />
                        <Text style={{ flex: 1, fontFamily: 'DMSans_500Medium', fontSize: 13, color: warning }}>
                            {geofence.geo_supported ? t('attendance.errors.NO_WORK_LOCATION') : t('attendance.errors.GEOFENCE_NOT_CONFIGURED')}
                        </Text>
                    </View>
                ) : (
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                        <MapPin size={14} color={muted} />
                        <Text style={{ flex: 1, fontFamily: 'DMSans_500Medium', fontSize: 13, color: muted }} numberOfLines={2}>
                            {sites.map(s => t('attendance.siteRadius', { site: s.name, radius: s.radius_m })).join(' · ')}
                        </Text>
                    </View>
                )
            )}

            {error && (
                <View style={{ backgroundColor: danger + '18', borderRadius: 16, padding: 12 }}>
                    <Text style={{ fontFamily: 'DMSans_500Medium', fontSize: 13, color: danger }}>{error}</Text>
                </View>
            )}

            <TouchableOpacity
                onPress={punch}
                disabled={busy || noSites}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={buttonLabel}
                style={{
                    backgroundColor: checkedIn ? success : primary,
                    opacity: busy || noSites ? 0.6 : 1,
                    borderRadius: 20, paddingVertical: 16,
                    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
                }}
            >
                {busy
                    ? <ActivityIndicator color={primaryForeground} />
                    : <ButtonIcon size={20} color={primaryForeground} strokeWidth={2.5} />}
                <Text style={{ fontFamily: 'DMSans_700Bold', fontSize: 16, color: primaryForeground }}>{buttonLabel}</Text>
            </TouchableOpacity>

            {biometricRequired && !busy && (
                <Text style={{ fontFamily: 'DMSans_500Medium', fontSize: 12, color: muted, textAlign: 'center', marginTop: -6 }}>
                    {t(bioKind === 'face' ? 'attendance.hintFace' : 'attendance.hintFingerprint')}
                </Text>
            )}
        </View>
    );
}
