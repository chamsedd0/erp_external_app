import { pickCustomValues } from '../../lib/schemaCache';

const FIELDS = {
    x_ref: { type: 'char', string: 'Reference', required: false },
    x_level: { type: 'selection', string: 'Level', required: true, selection: [['a', 'A']] as [string, string][] },
};

describe('pickCustomValues', () => {
    it('keeps only keys that are real custom fields', () => {
        expect(pickCustomValues(FIELDS, { x_ref: 'R', x_level: 'a', employee_id: 999, state: 'validate', x_other: 1 }))
            .toEqual({ x_ref: 'R', x_level: 'a' });
    });

    it('returns an empty object for missing or malformed input', () => {
        expect(pickCustomValues(FIELDS, undefined)).toEqual({});
        expect(pickCustomValues(FIELDS, null as any)).toEqual({});
        expect(pickCustomValues(FIELDS, ['x_ref'] as any)).toEqual({});
        expect(pickCustomValues(FIELDS, 'x_ref' as any)).toEqual({});
    });

    it('ignores inherited keys such as __proto__', () => {
        const values = JSON.parse('{"__proto__": {"x_ref": "polluted"}, "x_ref": "R"}');
        expect(pickCustomValues(FIELDS, values)).toEqual({ x_ref: 'R' });
    });

    it('drops everything when the instance has no custom fields', () => {
        expect(pickCustomValues({}, { x_ref: 'R', employee_id: 999 })).toEqual({});
    });
});
