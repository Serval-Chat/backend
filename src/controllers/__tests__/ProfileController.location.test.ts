import { ProfileController } from '../ProfileController';

describe('ProfileController location', () => {
    const userId = '1111111111111111111';
    const viewerId = '2222222222222222222';
    const req = { user: { id: userId, username: 'alice' } } as never;

    const userRepo = { update: jest.fn(), findById: jest.fn() };
    const serverMemberRepo = { findServerIdsByUserId: jest.fn() };
    const friendshipRepo = {
        findAllByUserId: jest.fn(),
        areFriends: jest.fn(),
    };
    const wsServer = {
        broadcastToServer: jest.fn(),
        broadcastToUser: jest.fn(),
    };
    const muteRepo = {
        checkExpired: jest.fn(),
        findActiveByUserId: jest.fn(),
    };
    const warningRepo = { hasUnacknowledged: jest.fn() };

    function createController(): ProfileController {
        return new ProfileController(
            userRepo as never,
            { error: jest.fn() } as never,
            serverMemberRepo as never,
            friendshipRepo as never,
            wsServer as never,
            {} as never,
            { getActiveBlockFlags: jest.fn().mockResolvedValue(0) } as never,
            {} as never,
            muteRepo as never,
            warningRepo as never,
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
        muteRepo.checkExpired.mockResolvedValue(undefined);
        muteRepo.findActiveByUserId.mockResolvedValue(null);
        warningRepo.hasUnacknowledged.mockResolvedValue(false);
    });

    describe('updateLocation', () => {
        it('stores and broadcasts a country and city', async () => {
            const result = await createController().updateLocation(req, {
                country: 'PL',
                city: 'Kraków',
            });

            expect(result).toMatchObject({ country: 'PL', city: 'Kraków' });
            expect(userRepo.update).toHaveBeenCalledWith(userId, {
                country: 'PL',
                city: 'Kraków',
            });
            const event = {
                type: 'user_updated',
                payload: { userId, country: 'PL', city: 'Kraków' },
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

        it('clears the city when only a country is given', async () => {
            await createController().updateLocation(req, { country: 'PL' });

            expect(userRepo.update).toHaveBeenCalledWith(userId, {
                country: 'PL',
                city: null,
            });
        });

        it('rejects a city without a country', async () => {
            await expect(
                createController().updateLocation(req, {
                    country: null,
                    city: 'Kraków',
                }),
            ).rejects.toMatchObject({ status: 400 });
            expect(userRepo.update).not.toHaveBeenCalled();
        });

        it('blocks muted users from setting a city', async () => {
            muteRepo.findActiveByUserId.mockResolvedValue({ reason: 'spam' });

            await expect(
                createController().updateLocation(req, {
                    country: 'PL',
                    city: 'Kraków',
                }),
            ).rejects.toMatchObject({ status: 403 });
            expect(userRepo.update).not.toHaveBeenCalled();
        });

        it('lets muted users clear their location', async () => {
            muteRepo.findActiveByUserId.mockResolvedValue({ reason: 'spam' });

            await createController().updateLocation(req, {
                country: null,
                city: null,
            });

            expect(userRepo.update).toHaveBeenCalledWith(userId, {
                country: null,
                city: null,
            });
        });
    });

    describe('profile responses', () => {
        const baseUser = {
            snowflakeId: userId,
            username: 'alice',
            createdAt: new Date('2025-01-01T00:00:00Z'),
        };

        it('includes a shared country and city', async () => {
            userRepo.findById.mockResolvedValue({
                ...baseUser,
                country: 'PL',
                city: 'Kraków',
            });

            const profile = await createController().getUserProfileResponseDTO(
                userId,
                { user: { id: viewerId } } as never,
            );

            expect(profile.country).toBe('PL');
            expect(profile.city).toBe('Kraków');
        });

        it('returns null when no location is shared', async () => {
            userRepo.findById.mockResolvedValue(baseUser);

            const profile = await createController().getUserProfileResponseDTO(
                userId,
                { user: { id: viewerId } } as never,
            );

            expect(profile.country).toBeNull();
            expect(profile.city).toBeNull();
        });
    });
});
