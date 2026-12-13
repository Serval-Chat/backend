import crypto from 'crypto';
import type { Request, Response } from 'express';
import { createSession } from '@/utils/sessionAuth';
import { DesktopAuthController } from '../DesktopAuthController';

jest.mock('@/utils/sessionAuth', () => ({
    createSession: jest.fn(),
}));

const mockCreateSession = createSession as jest.Mock;

const VERIFIER = 'v'.repeat(43);
const CHALLENGE = crypto
    .createHash('sha256')
    .update(VERIFIER)
    .digest()
    .toString('base64url');

function fakeRedis() {
    const store = new Map<string, { value: string; ttl: number }>();
    return {
        store,
        client: {
            set: jest.fn(
                async (
                    key: string,
                    value: string,
                    _ex: string,
                    ttl: number,
                ) => {
                    store.set(key, { value, ttl });
                    return 'OK';
                },
            ),
            getdel: jest.fn(async (key: string) => {
                const entry = store.get(key);
                store.delete(key);
                return entry?.value ?? null;
            }),
        },
    };
}

function mockResponse(): Response {
    const res = {} as Response;
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
}

const req = {
    headers: { 'user-agent': 'Serchat Desktop' },
    socket: { remoteAddress: '127.0.0.1' },
} as Partial<Request> as Request;

describe('DesktopAuthController', () => {
    let redis: ReturnType<typeof fakeRedis>;
    let controller: DesktopAuthController;
    const userRepo = { findById: jest.fn() };
    const banRepo = {
        checkExpired: jest.fn(),
        findActiveByUserId: jest.fn(),
    };

    beforeEach(() => {
        jest.clearAllMocks();
        redis = fakeRedis();
        controller = new DesktopAuthController(
            { getClient: () => redis.client } as never,
            userRepo as never,
            banRepo as never,
        );
        userRepo.findById.mockResolvedValue({
            snowflakeId: 'user-1',
            username: 'serval',
        });
        banRepo.findActiveByUserId.mockResolvedValue(null);
        mockCreateSession.mockResolvedValue({ token: 'serchat_abc' });
    });

    async function exchange(code: string, verifier = VERIFIER) {
        const res = mockResponse();
        await controller.token({ code, verifier }, req, res);
        return res;
    }

    it('issues a 64-hex code that expires after 60 seconds and is not stored in plain text', async () => {
        const { code } = await controller.authorize('user-1', {
            challenge: CHALLENGE,
        });

        expect(code).toMatch(/^[a-f0-9]{64}$/);
        const [key, , , ttl] = redis.client.set.mock.calls[0] ?? [];
        expect(ttl).toBe(60);
        expect(key).not.toContain(code);
    });

    it('exchanges a code and the matching verifier for a session of the authorizing user', async () => {
        const { code } = await controller.authorize('user-1', {
            challenge: CHALLENGE,
        });

        const res = await exchange(code);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({
            token: 'serchat_abc',
            username: 'serval',
        });
        expect(userRepo.findById).toHaveBeenCalledWith('user-1');
        expect(mockCreateSession.mock.calls[0][0]).toBe('user-1');
    });

    it('refuses a second exchange of the same code', async () => {
        const { code } = await controller.authorize('user-1', {
            challenge: CHALLENGE,
        });
        await exchange(code);

        const res = await exchange(code);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockCreateSession).toHaveBeenCalledTimes(1);
    });

    it('refuses a wrong verifier and burns the code, so it cannot be retried', async () => {
        const { code } = await controller.authorize('user-1', {
            challenge: CHALLENGE,
        });

        const wrong = await exchange(code, 'w'.repeat(43));
        const retry = await exchange(code);

        expect(wrong.status).toHaveBeenCalledWith(400);
        expect(retry.status).toHaveBeenCalledWith(400);
        expect(mockCreateSession).not.toHaveBeenCalled();
    });

    it('refuses an unknown code', async () => {
        const res = await exchange('a'.repeat(64));

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockCreateSession).not.toHaveBeenCalled();
    });

    it('refuses a user deleted since authorizing', async () => {
        const { code } = await controller.authorize('user-1', {
            challenge: CHALLENGE,
        });
        userRepo.findById.mockResolvedValue({
            snowflakeId: 'user-1',
            deletedAt: new Date(),
        });

        const res = await exchange(code);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockCreateSession).not.toHaveBeenCalled();
    });

    it('refuses a user banned since authorizing', async () => {
        const { code } = await controller.authorize('user-1', {
            challenge: CHALLENGE,
        });
        banRepo.findActiveByUserId.mockResolvedValue({ reason: 'spam' });

        const res = await exchange(code);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ ban: { reason: 'spam' } }),
        );
        expect(mockCreateSession).not.toHaveBeenCalled();
    });
});
