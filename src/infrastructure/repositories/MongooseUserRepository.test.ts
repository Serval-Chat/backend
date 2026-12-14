import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { User } from '@/models/User';
import { mapUser } from '@/utils/user';
import { MAX_FREQUENTLY_USED_EMOJIS } from '@/constants/frequentlyUsedEmoji';
import type { FrequentlyUsedEmojiEntry } from '@/di/interfaces/IUserRepository';

import { MongooseUserRepository } from './MongooseUserRepository';

let mongod: MongoMemoryServer;
let repo: MongooseUserRepository;

beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    repo = new MongooseUserRepository();
});

afterAll(async () => {
    await mongoose.disconnect();
    await mongod.stop();
});

const createUser = (overrides: Record<string, unknown> = {}) =>
    User.create({
        username: `user_${Date.now()}_${Math.floor(Math.random() * 100000)}`,
        login: `login_${Date.now()}_${Math.floor(Math.random() * 100000)}@example.com`,
        password: 'password123',
        ...overrides,
    });

describe('MongooseUserRepository.findByIds', () => {
    test('returns users whose mapped id matches their snowflakeId', async () => {
        const user = await createUser();

        const [found] = await repo.findByIds([user.snowflakeId]);
        if (!found) throw new Error('expected findByIds to return a user');

        expect(found.snowflakeId).toBe(user.snowflakeId);
        expect(mapUser(found)?.id).toBe(user.snowflakeId);
    });

    test('only returns users matching the requested snowflake ids', async () => {
        const user = await createUser();
        const other = await createUser();

        const found = await repo.findByIds([user.snowflakeId]);

        expect(found.map((u) => u.snowflakeId)).toEqual([user.snowflakeId]);
        expect(found.map((u) => u.snowflakeId)).not.toContain(
            other.snowflakeId,
        );
    });
});

describe('MongooseUserRepository.updateFrequentlyUsedEmojis', () => {
    const makeEntry = (
        overrides: Partial<FrequentlyUsedEmojiEntry> = {},
    ): FrequentlyUsedEmojiEntry => ({
        emoji: '😀',
        emojiType: 'unicode',
        count: 1,
        lastUsedAt: new Date('2026-07-27T12:00:00.000Z'),
        ...overrides,
    });

    test('persists the given list on the user', async () => {
        const user = await createUser();
        const emojis = [makeEntry({ emoji: '👍', count: 3 })];

        await repo.updateFrequentlyUsedEmojis(user.snowflakeId, emojis);

        const found = await repo.findById(user.snowflakeId);
        expect(found?.frequentlyUsedEmojis).toEqual([
            expect.objectContaining({ emoji: '👍', count: 3 }),
        ]);
    });

    test('fully replaces the previous list rather than merging with it', async () => {
        const user = await createUser();
        await repo.updateFrequentlyUsedEmojis(user.snowflakeId, [
            makeEntry({ emoji: '👍' }),
            makeEntry({ emoji: '🔥' }),
        ]);

        await repo.updateFrequentlyUsedEmojis(user.snowflakeId, [
            makeEntry({ emoji: '🎉' }),
        ]);

        const found = await repo.findById(user.snowflakeId);
        expect(found?.frequentlyUsedEmojis).toHaveLength(1);
        expect(found?.frequentlyUsedEmojis?.[0]).toEqual(
            expect.objectContaining({ emoji: '🎉' }),
        );
    });

    test('rejects more than the max allowed entries, even bypassing the request DTO', async () => {
        const user = await createUser();
        const tooMany = Array.from(
            { length: MAX_FREQUENTLY_USED_EMOJIS + 1 },
            () => makeEntry(),
        );

        await expect(
            repo.updateFrequentlyUsedEmojis(user.snowflakeId, tooMany),
        ).rejects.toThrow();

        const found = await repo.findById(user.snowflakeId);
        expect(found?.frequentlyUsedEmojis ?? []).toHaveLength(0);
    });

    test('rejects an entry with a count below the schema minimum, even bypassing the request DTO', async () => {
        const user = await createUser();

        await expect(
            repo.updateFrequentlyUsedEmojis(user.snowflakeId, [
                makeEntry({ count: 0 }),
            ]),
        ).rejects.toThrow();
    });

    test('rejects an entry missing a required field, even bypassing the request DTO', async () => {
        const user = await createUser();
        const malformed: FrequentlyUsedEmojiEntry[] = [
            {
                emoji: '😀',
                count: 1,
                lastUsedAt: new Date(),
            } as FrequentlyUsedEmojiEntry,
        ];

        await expect(
            repo.updateFrequentlyUsedEmojis(user.snowflakeId, malformed),
        ).rejects.toThrow();
    });
});

describe('MongooseUserRepository decorations and notification preferences', () => {
    test('clears a decoration from every user wearing it', async () => {
        const wearerA = await createUser({ decorationId: 'deco-1' });
        const wearerB = await createUser({ decorationId: 'deco-1' });
        const other = await createUser({ decorationId: 'deco-2' });

        const cleared = await repo.clearDecorationFromAllUsers('deco-1');

        expect(cleared.sort()).toEqual(
            [wearerA.snowflakeId, wearerB.snowflakeId].sort(),
        );
        expect(await User.countDocuments({ decorationId: 'deco-1' })).toBe(0);
        expect(
            (await User.findOne({ snowflakeId: other.snowflakeId }).lean())
                ?.decorationId,
        ).toBe('deco-2');
        expect(await repo.clearDecorationFromAllUsers('deco-1')).toEqual([]);
    });

    test('reads and partially updates notification preferences', async () => {
        const user = await createUser();

        await repo.updateNotificationPreferences(user.snowflakeId, {
            mention: false,
        });

        expect(
            await repo.findNotificationPreferences(user.snowflakeId),
        ).toMatchObject({ mention: false, friend_request: true, custom: true });
        expect(await repo.findNotificationPreferences('missing')).toBeNull();
    });
});

describe('MongooseUserRepository.findBotIdsMatching', () => {
    test('matches bot usernames and display names, literally and case-insensitively', async () => {
        const byName = await createUser({
            username: 'Find.Me_bot',
            isBot: true,
        });
        const byDisplay = await createUser({
            displayName: 'find.me helper',
            isBot: true,
        });
        await createUser({ username: 'find.me_human' });
        await createUser({ username: 'findxme_bot', isBot: true });

        const ids = await repo.findBotIdsMatching('  FIND.ME ');

        expect(ids.sort()).toEqual(
            [byName.snowflakeId, byDisplay.snowflakeId].sort(),
        );
    });
});

describe('MongooseUserRepository bot account helpers', () => {
    test('creates bot accounts with display name and bio', async () => {
        const created = await repo.create({
            login: `bot.${Date.now()}`,
            username: `botacct_${Date.now()}`,
            password: 'password123',
            displayName: 'Helper',
            bio: 'I help',
            isBot: true,
        });

        const stored = await User.findOne({
            snowflakeId: created.snowflakeId,
        }).lean();
        expect(stored).toMatchObject({
            displayName: 'Helper',
            bio: 'I help',
            isBot: true,
        });
    });

    test('finds users whose username or display name equals the text, ignoring case', async () => {
        const byUsername = await createUser({ username: 'Exact.Name' });
        const byDisplay = await createUser({ displayName: 'exact.name' });
        await createUser({ username: 'exact.name.longer' });
        await createUser({ username: 'exactxname' });

        const found = await repo.findByExactName('EXACT.NAME');

        expect(found.map((u) => u.snowflakeId).sort()).toEqual(
            [byUsername.snowflakeId, byDisplay.snowflakeId].sort(),
        );
    });

    test('updates profile fields, including clearing the banner colour', async () => {
        const user = await createUser({ bannerColor: '#123456', bio: 'old' });

        await repo.updateProfileFields(user.snowflakeId, {
            displayName: 'New Name',
            bannerColor: null,
        });
        await repo.updateProfileFields(user.snowflakeId, {});

        const stored = await User.findOne({
            snowflakeId: user.snowflakeId,
        }).lean();
        expect(stored?.displayName).toBe('New Name');
        expect(stored?.bannerColor).toBeNull();
        expect(stored?.bio).toBe('old');
    });
});

describe('MongooseUserRepository.moveServerToTopOfOrder', () => {
    const folder = (id: string, serverIds: string[]) => ({
        id,
        name: id,
        color: '#5865f2',
        serverIds,
    });

    test('puts the server first in an existing order', async () => {
        const user = await createUser({
            serverSettings: { order: ['a', folder('f', ['b']), 'c'] },
        });

        const order = await repo.moveServerToTopOfOrder(
            user.snowflakeId,
            'new',
            ['ignored'],
        );

        expect(order).toEqual(['new', 'a', folder('f', ['b']), 'c']);
        const found = await repo.findById(user.snowflakeId);
        expect(found?.serverSettings?.order).toEqual(order);
    });

    test('seeds an empty order so previously unplaced servers stay below it', async () => {
        const user = await createUser();

        const order = await repo.moveServerToTopOfOrder(
            user.snowflakeId,
            'new',
            ['a', 'new', 'b'],
        );

        expect(order).toEqual(['new', 'a', 'b']);
    });

    test('drops a stale copy left over from an earlier membership', async () => {
        const user = await createUser({
            serverSettings: {
                order: ['a', 'rejoined', folder('f', ['b', 'rejoined'])],
            },
        });

        const order = await repo.moveServerToTopOfOrder(
            user.snowflakeId,
            'rejoined',
            [],
        );

        expect(order).toEqual(['rejoined', 'a', folder('f', ['b'])]);
    });

    test('drops a folder that only held the stale copy', async () => {
        const user = await createUser({
            serverSettings: {
                order: [folder('only', ['rejoined']), folder('empty', [])],
            },
        });

        const order = await repo.moveServerToTopOfOrder(
            user.snowflakeId,
            'rejoined',
            [],
        );

        expect(order).toEqual(['rejoined', folder('empty', [])]);
    });

    test('returns null for an unknown user', async () => {
        await expect(
            repo.moveServerToTopOfOrder('1234567890123456789', 'x', []),
        ).resolves.toBeNull();
    });
});
