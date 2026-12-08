import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';

/**
 * Wrap an async handler: validation errors become 400, errors carrying a
 * statusCode keep it, anything else is a generic 500 that does not leak
 * internals to the company console.
 */
export function handle(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
    return async (req: Request, res: Response, _next: NextFunction) => {
        try {
            await fn(req, res);
        } catch (error: unknown) {
            if (res.headersSent) return;
            if (error instanceof z.ZodError) {
                res.status(400).json({ error: 'Invalid input', details: error.issues.map(i => i.message) });
                return;
            }
            const status = typeof (error as { statusCode?: unknown })?.statusCode === 'number'
                ? (error as { statusCode: number }).statusCode
                : 500;
            if (status >= 500) {
                console.error('[company console]', req.method, req.path, error);
                res.status(status).json({ error: status === 503 ? 'Service unavailable' : 'Something went wrong' });
                return;
            }
            res.status(status).json({ error: error instanceof Error ? error.message : 'Request failed' });
        }
    };
}

export function httpError(statusCode: number, message: string): Error {
    return Object.assign(new Error(message), { statusCode });
}

export function parsePositiveInt(value: unknown): number | null {
    const n = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN;
    return Number.isInteger(n) && n > 0 ? n : null;
}
