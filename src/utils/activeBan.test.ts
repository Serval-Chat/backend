import { findActiveBanInfo } from '@/utils/activeBan';

function repoWith(ban: unknown) {
    const calls: string[] = [];
    return {
        calls,
        repo: {
            checkExpired: jest.fn(async () => {
                calls.push('checkExpired');
            }),
            findActiveByUserId: jest.fn(async () => {
                calls.push('findActiveByUserId');
                return ban;
            }),
        },
    };
}

describe('findActiveBanInfo', () => {
    it('lifts expired bans before looking for an active one', async () => {
        const { repo, calls } = repoWith(null);

        await expect(
            findActiveBanInfo(repo as never, 'u1'),
        ).resolves.toBeNull();
        expect(calls).toEqual(['checkExpired', 'findActiveByUserId']);
        expect(repo.checkExpired).toHaveBeenCalledWith('u1');
    });

    it('returns only the reason and expiry, never the rest of the ban record', async () => {
        const expires = new Date('2030-01-01');
        const { repo } = repoWith({
            reason: 'spam',
            expirationTimestamp: expires,
            issuedBy: 'admin-1',
            history: [],
        });

        await expect(findActiveBanInfo(repo as never, 'u1')).resolves.toEqual({
            reason: 'spam',
            expirationTimestamp: expires,
        });
    });

    it('omits the expiry for a permanent ban', async () => {
        const { repo } = repoWith({ reason: 'spam' });

        await expect(findActiveBanInfo(repo as never, 'u1')).resolves.toEqual({
            reason: 'spam',
        });
    });
});
