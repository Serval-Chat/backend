import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    UpdateDisplayNameRequestDTO,
    UpdateLocationRequestDTO,
    UpdateTimezoneRequestDTO,
} from './profile.request.dto';

async function validateDisplayName(displayName: string) {
    const instance = plainToInstance(UpdateDisplayNameRequestDTO, {
        displayName,
    });
    const errors = await validate(instance);
    return { instance, errors };
}

describe('UpdateDisplayNameRequestDTO', () => {
    test('strips zero width characters before validation', async () => {
        const { instance, errors } = await validateDisplayName('John​Doe');
        expect(errors).toHaveLength(0);
        expect(instance.displayName).toBe('JohnDoe');
    });

    test('rejects a display name made entirely of invisible characters', async () => {
        const { errors } = await validateDisplayName('​‌‍﻿');
        expect(errors.length).toBeGreaterThan(0);
    });

    test('does not let invisible characters pad the length past the max', async () => {
        const padded = 'a'.repeat(32) + '​'.repeat(50);
        const { instance, errors } = await validateDisplayName(padded);
        expect(errors).toHaveLength(0);
        expect(instance.displayName).toBe('a'.repeat(32));
    });
});

describe('UpdateTimezoneRequestDTO', () => {
    async function validateTimezone(body: Record<string, unknown>) {
        return validate(plainToInstance(UpdateTimezoneRequestDTO, body));
    }

    test('accepts an IANA timezone', async () => {
        expect(await validateTimezone({ timezone: 'Europe/Warsaw' })).toEqual(
            [],
        );
    });

    test('accepts null to stop sharing', async () => {
        expect(await validateTimezone({ timezone: null })).toEqual([]);
    });

    test('rejects an unknown timezone', async () => {
        const errors = await validateTimezone({ timezone: 'Mars/Olympus' });
        expect(errors.length).toBeGreaterThan(0);
    });

    test('rejects a missing timezone instead of treating it as a clear', async () => {
        const errors = await validateTimezone({});
        expect(errors.length).toBeGreaterThan(0);
    });

    test('rejects non-string values', async () => {
        const errors = await validateTimezone({ timezone: 42 });
        expect(errors.length).toBeGreaterThan(0);
    });
});

describe('UpdateLocationRequestDTO', () => {
    async function validateLocation(body: Record<string, unknown>) {
        const instance = plainToInstance(UpdateLocationRequestDTO, body);
        return { instance, errors: await validate(instance) };
    }

    test('accepts a country with or without a city', async () => {
        expect(
            (await validateLocation({ country: 'PL', city: 'Kraków' })).errors,
        ).toEqual([]);
        expect((await validateLocation({ country: 'XK' })).errors).toEqual([]);
    });

    test('accepts null to stop sharing', async () => {
        expect(
            (await validateLocation({ country: null, city: null })).errors,
        ).toEqual([]);
    });

    test('rejects unknown or lowercase country codes', async () => {
        for (const country of ['QQ', 'EU', 'pl', 'Poland']) {
            const { errors } = await validateLocation({ country });
            expect(errors.length).toBeGreaterThan(0);
        }
    });

    test('rejects a missing country instead of treating it as a clear', async () => {
        const { errors } = await validateLocation({ city: 'Kraków' });
        expect(errors.length).toBeGreaterThan(0);
    });

    test('trims the city, strips invisible characters and turns blank into null', async () => {
        expect(
            (await validateLocation({ country: 'PL', city: '  Kra​ków  ' }))
                .instance.city,
        ).toBe('Kraków');
        expect(
            (await validateLocation({ country: 'PL', city: '   ' })).instance
                .city,
        ).toBeNull();
    });

    test('rejects a city that is too long or contains control characters', async () => {
        for (const city of ['a'.repeat(65), 'Kra\nków', 'Kra\u0007ków']) {
            const { errors } = await validateLocation({ country: 'PL', city });
            expect(errors.length).toBeGreaterThan(0);
        }
    });
});
