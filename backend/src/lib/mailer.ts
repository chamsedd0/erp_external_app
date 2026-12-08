import { config } from '../config';

export interface OutgoingEmail {
    to: string;
    subject: string;
    html: string;
}

/** Send one email through Resend. Throws with a statusCode when it cannot. */
export async function sendEmail(message: OutgoingEmail): Promise<void> {
    if (!config.resendApiKey) {
        throw Object.assign(new Error('Email service not configured'), { statusCode: 503 });
    }
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${config.resendApiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: config.resendFromEmail, ...message }),
    });
    if (!response.ok) {
        throw Object.assign(new Error('Email delivery failed'), { statusCode: 502 });
    }
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
