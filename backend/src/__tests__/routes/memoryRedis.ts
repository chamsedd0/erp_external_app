/**
 * In-memory stand-in for src/lib/redis.ts, for tests that exercise the real
 * stores. Use with:
 *   jest.mock('../../lib/redis', () => require('./memoryRedis').memoryRedisModule());
 */
export function memoryRedisModule() {
    const strings = new Map<string, string>();
    const lists = new Map<string, string[]>();
    const sets = new Map<string, Set<string>>();

    const globToRegex = (pattern: string) =>
        new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');

    return {
        __store: { strings, lists, sets, reset: () => { strings.clear(); lists.clear(); sets.clear(); } },
        redisCommand: jest.fn(async () => null),
        redisGet: jest.fn(async (key: string) => strings.get(key) ?? null),
        redisSet: jest.fn(async (key: string, value: string) => { strings.set(key, value); }),
        redisSetNX: jest.fn(async (key: string, value: string) => {
            if (strings.has(key)) return false;
            strings.set(key, value);
            return true;
        }),
        redisDelIfValue: jest.fn(async (key: string, value: string) => {
            if (strings.get(key) !== value) return false;
            strings.delete(key);
            return true;
        }),
        redisIncr: jest.fn(async (key: string) => {
            const next = Number(strings.get(key) ?? '0') + 1;
            strings.set(key, String(next));
            return next;
        }),
        redisDel: jest.fn(async (key: string) => { strings.delete(key); lists.delete(key); sets.delete(key); }),
        redisSAdd: jest.fn(async (key: string, ...values: string[]) => {
            const set = sets.get(key) ?? new Set<string>();
            values.forEach(v => set.add(v));
            sets.set(key, set);
            return values.length;
        }),
        redisSRem: jest.fn(async (key: string, ...values: string[]) => {
            const set = sets.get(key);
            values.forEach(v => set?.delete(v));
            return values.length;
        }),
        redisSMembers: jest.fn(async (key: string) => [...(sets.get(key) ?? [])]),
        redisLPush: jest.fn(async (key: string, ...values: string[]) => {
            const list = lists.get(key) ?? [];
            lists.set(key, [...values.reverse(), ...list]);
            return lists.get(key)!.length;
        }),
        redisLRange: jest.fn(async (key: string, start: number, stop: number) => {
            const list = lists.get(key) ?? [];
            return list.slice(start, stop < 0 ? undefined : stop + 1);
        }),
        redisTrim: jest.fn(async (key: string, start: number, stop: number) => {
            const list = lists.get(key) ?? [];
            lists.set(key, list.slice(start, stop + 1));
        }),
        redisScan: jest.fn(async (pattern: string) => {
            const re = globToRegex(pattern);
            return [...strings.keys()].filter(k => re.test(k));
        }),
    };
}
