import { ProfileController } from '../ProfileController';

describe('ProfileController timezone', () => {
    const userId = '1111111111111111111';
    const viewerId = '2222222222222222222';
    const req = { user: { id: userId, username: 'alice' } } as never;

    const userRepo = {
        update: jest.fn(),
        findById: jest.fn(),
    };
    const serverMemberRepo = {
        findServerIdsByUserId: jest.fn(),
    };
    const friendshipRepo = {
        findAllByUserId: jest.fn(),
        areFriends: jest.fn(),
    };
    const wsServer = {
        broadcastToServer: jest.fn(),
        broadcastToUser: jest.fn(),
    };
    const blockRepo = {
        getActiveBlockFlags: jest.fn(),
    };

    function createController(): ProfileController {
        return new ProfileController(
            userRepo as never,
            { error: jest.fn() } as never,
            serverMemberRepo as never,
            friendshipRepo as never,
            wsServer as never,
            {} as never,
            blockRepo as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            { findByIdsOrSnowflakes: jest.fn().mockResolvedValue([]) } as never,
            {
                findVerifiedByUser: jest.fn().mockResolvedValue([]),
                findAllByUser: jest.fn().mockResolvedValue([]),
            } as never,
        );
    }

    beforeEach(() => {
        jest.clearAllMocks();
        userRepo.update.mockResolvedValue({});
        serverMemberRepo.findServerIdsByUserId.mockResolvedValue(['server-1']);
        friendshipRepo.findAllByUserId.mockResolvedValue([
            { userId, friendId: 'friend-1' },
        ]);
        friendshipRepo.areFriends.mockResolvedValue(false);
        blockRepo.getActiveBlockFlags.mockResolvedValue(0);
    });

    describe('updateTimezone', () => {
        it('stores the canonical timezone and broadcasts it', async () => {
            const result = await createController().updateTimezone(req, {
                timezone: 'utc',
            });

            expect(result.timezone).toBe('UTC');
            expect(userRepo.update).toHaveBeenCalledWith(userId, {
                timezone: 'UTC',
            });
            const event = {
                type: 'user_updated',
                payload: { userId, timezone: 'UTC' },
            };
            expect(wsServer.broadcastToServer).toHaveBeenCalledWith(
                'server-1',
                event,
            );
            expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
                'friend-1',
                event,
            );
            expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
                userId,
                event,
            );
        });

        it('clears the timezone when given null', async () => {
            const result = await createController().updateTimezone(req, {
                timezone: null,
            });

            expect(result.timezone).toBeNull();
            expect(userRepo.update).toHaveBeenCalledWith(userId, {
                timezone: null,
            });
            expect(wsServer.broadcastToServer).toHaveBeenCalledWith(
                'server-1',
                {
                    type: 'user_updated',
                    payload: { userId, timezone: null },
                },
            );
        });
    });

    describe('profile responses', () => {
        const baseUser = {
            snowflakeId: userId,
            username: 'alice',
            createdAt: new Date('2025-01-01T00:00:00Z'),
        };

        it('includes a shared timezone for other viewers', async () => {
            userRepo.findById.mockResolvedValue({
                ...baseUser,
                timezone: 'Europe/Warsaw',
            });

            const profile = await createController().getUserProfileResponseDTO(
                userId,
                { user: { id: viewerId } } as never,
            );

            expect(profile.timezone).toBe('Europe/Warsaw');
        });

        it('returns null when the user has not shared a timezone', async () => {
            userRepo.findById.mockResolvedValue(baseUser);

            const profile = await createController().getUserProfileResponseDTO(
                userId,
                { user: { id: viewerId } } as never,
            );

            expect(profile.timezone).toBeNull();
        });
    });
});
