import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Location from 'expo-location';
import * as Device from 'expo-device';

/**
 * Phone-side half of mobile check-in / check-out.
 *
 * Identity: a random secret lives in the OS keystore with
 * `requireAuthentication`, so the OS releases it only after Face ID /
 * fingerprint (iOS: biometryCurrentSet, Android: BIOMETRIC_STRONG). The server
 * stores its hash on first use and from then on accepts punches only with it —
 * i.e. only from this phone, only after biometrics. Adding a new fingerprint or
 * face invalidates the key; the employee then needs an admin reset.
 *
 * Location: a fresh high-accuracy fix, with Android's mock-location flag.
 */

const KEYCHAIN_SERVICE = 'shadow.attendance';
const secretKey = (tenant: string, employeeId: number) =>
    `att_secret_${tenant}_${employeeId}`.replace(/[^A-Za-z0-9._-]/g, '_');
/** Non-secret marker so we know a secret exists without triggering a biometric prompt. */
const markerKey = (tenant: string, employeeId: number) => `att_linked_${tenant}_${employeeId}`;

export type BiometricKind = 'face' | 'fingerprint' | 'iris' | 'generic';

export class AttendanceDeviceError extends Error {
    constructor(public code: string, message?: string) {
        super(message ?? code);
    }
}

export async function getBiometricKind(): Promise<BiometricKind> {
    try {
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
        if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'face';
        if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'fingerprint';
        if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) return 'iris';
    } catch { /* fall through */ }
    return 'generic';
}

/** Throws BIOMETRIC_UNAVAILABLE / BIOMETRIC_NOT_ENROLLED when the phone cannot do strong biometrics. */
export async function assertBiometricReady(): Promise<void> {
    const [hasHardware, enrolled] = await Promise.all([
        LocalAuthentication.hasHardwareAsync().catch(() => false),
        LocalAuthentication.isEnrolledAsync().catch(() => false),
    ]);
    if (!hasHardware) throw new AttendanceDeviceError('BIOMETRIC_UNAVAILABLE');
    if (!enrolled) throw new AttendanceDeviceError('BIOMETRIC_NOT_ENROLLED');
    let strongEnough = true;
    try { strongEnough = SecureStore.canUseBiometricAuthentication(); } catch { /* older native module */ }
    if (!strongEnough) throw new AttendanceDeviceError('BIOMETRIC_UNAVAILABLE');
}

function storeOptions(prompt: string): SecureStore.SecureStoreOptions {
    return {
        keychainService: KEYCHAIN_SERVICE,
        requireAuthentication: true,
        authenticationPrompt: prompt,
        keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
    };
}

function isCancel(e: any): boolean {
    const msg = String(e?.message ?? e).toLowerCase();
    return msg.includes('cancel') || msg.includes('user canceled') || msg.includes('authentication failed') || msg.includes('negative');
}

export async function isPhoneLinkedLocally(tenant: string, employeeId: number): Promise<boolean> {
    return (await AsyncStorage.getItem(markerKey(tenant, employeeId)).catch(() => null)) === '1';
}

/**
 * Create a new secret behind biometrics and return it. On Android storing it
 * already shows the biometric prompt; on iOS storing does not, so we read it
 * back to make the employee authenticate now.
 */
export async function createDeviceSecret(tenant: string, employeeId: number, prompt: string): Promise<string> {
    const bytes = await Crypto.getRandomBytesAsync(32);
    const secret = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    try {
        await SecureStore.deleteItemAsync(secretKey(tenant, employeeId), { keychainService: KEYCHAIN_SERVICE }).catch(() => undefined);
        await SecureStore.setItemAsync(secretKey(tenant, employeeId), secret, storeOptions(prompt));
        const confirmed = Platform.OS === 'ios'
            ? await SecureStore.getItemAsync(secretKey(tenant, employeeId), storeOptions(prompt))
            : secret;
        if (confirmed !== secret) throw new AttendanceDeviceError('BIOMETRIC_FAILED');
    } catch (e: any) {
        if (e instanceof AttendanceDeviceError) throw e;
        throw new AttendanceDeviceError(isCancel(e) ? 'BIOMETRIC_CANCELLED' : 'BIOMETRIC_FAILED', e?.message);
    }
    await AsyncStorage.setItem(markerKey(tenant, employeeId), '1').catch(() => undefined);
    return secret;
}

/** Biometric prompt → secret. Throws PHONE_RELINK_NEEDED when biometrics changed and the key was wiped. */
export async function readDeviceSecret(tenant: string, employeeId: number, prompt: string): Promise<string> {
    let secret: string | null;
    try {
        secret = await SecureStore.getItemAsync(secretKey(tenant, employeeId), storeOptions(prompt));
    } catch (e: any) {
        throw new AttendanceDeviceError(isCancel(e) ? 'BIOMETRIC_CANCELLED' : 'BIOMETRIC_FAILED', e?.message);
    }
    if (!secret) {
        await AsyncStorage.removeItem(markerKey(tenant, employeeId)).catch(() => undefined);
        throw new AttendanceDeviceError('PHONE_RELINK_NEEDED');
    }
    return secret;
}

export function deviceLabel(): { device_name: string; platform: string } {
    const name = [Device.manufacturer, Device.modelName].filter(Boolean).join(' ') || Device.deviceName || 'Phone';
    return { device_name: name.slice(0, 80), platform: Platform.OS };
}

// ── Location ─────────────────────────────────────────────────────────────────

export interface Fix {
    latitude: number;
    longitude: number;
    accuracy: number | null;
    mocked: boolean;
}

const FIX_TIMEOUT_MS = 20_000;

export async function getCurrentFix(): Promise<Fix> {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') throw new AttendanceDeviceError('LOCATION_DENIED');
    if (!(await Location.hasServicesEnabledAsync().catch(() => true))) throw new AttendanceDeviceError('LOCATION_OFF');

    const position = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new AttendanceDeviceError('LOCATION_TIMEOUT')), FIX_TIMEOUT_MS)),
    ]);
    return {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy ?? null,
        mocked: position.mocked === true,
    };
}
