import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { CompanyAdmin, CompanyRole, companyConsoleStore } from './companyConsoleStore';

/**
 * Company console tokens.
 *
 * They are signed with a key derived from JWT_SECRET but different from it, so
 * an employee token is never accepted on /company/* and a company token is
 * never accepted on the employee routes. The audience claim is checked too.
 */

export const COMPANY_TOKEN_AUDIENCE = 'company-console';
const COMPANY_TOKEN_TTL = '10h';

function companyTokenSecret(): string {
    return crypto.createHmac('sha256', config.jwtSecret).update('shadow-company-console-v1').digest('hex');
}

interface CompanyTokenClaims {
    tenantId: string;
    adminId: string;
}

export interface CompanySession {
    tenantId: string;
    admin: CompanyAdmin;
}

export function signCompanyToken(claims: CompanyTokenClaims): string {
    return jwt.sign({ tenantId: claims.tenantId, adminId: claims.adminId }, companyTokenSecret(), {
        audience: COMPANY_TOKEN_AUDIENCE,
        expiresIn: COMPANY_TOKEN_TTL,
    });
}

function verifyCompanyToken(token: string): CompanyTokenClaims | null {
    try {
        const decoded = jwt.verify(token, companyTokenSecret(), { audience: COMPANY_TOKEN_AUDIENCE });
        if (typeof decoded !== 'object' || decoded === null) return null;
        const { tenantId, adminId } = decoded as Record<string, unknown>;
        if (typeof tenantId !== 'string' || typeof adminId !== 'string' || !tenantId || !adminId) return null;
        return { tenantId, adminId };
    } catch {
        return null;
    }
}

/**
 * Requires a company token. The company comes from the token only; the admin
 * and their role are re-read on every request, so removing an admin or
 * changing their role takes effect at once.
 */
export async function requireCompanySession(req: Request, res: Response, next: NextFunction): Promise<void> {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const claims = token ? verifyCompanyToken(token) : null;
    if (!claims) {
        res.status(401).json({ error: 'Sign in to the company console.' });
        return;
    }
    try {
        const admin = await companyConsoleStore.getAdmin(claims.tenantId, claims.adminId);
        if (!admin || admin.tenantId !== claims.tenantId) {
            res.status(401).json({ error: 'This account no longer has access.' });
            return;
        }
        (req as Request & { companySession?: CompanySession }).companySession = { tenantId: claims.tenantId, admin };
        next();
    } catch (error) {
        next(error);
    }
}

export function getCompanySession(req: Request): CompanySession {
    const session = (req as Request & { companySession?: CompanySession }).companySession;
    if (!session) throw Object.assign(new Error('No company session'), { statusCode: 401 });
    return session;
}

/** Allow only the listed roles. Use after requireCompanySession. */
export function allowRoles(...roles: CompanyRole[]) {
    return (req: Request, res: Response, next: NextFunction): void => {
        const session = (req as Request & { companySession?: CompanySession }).companySession;
        if (!session || !roles.includes(session.admin.role)) {
            res.status(403).json({ error: 'Your role cannot do this.' });
            return;
        }
        next();
    };
}
