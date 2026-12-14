/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    pickSystemMessageVariant,
    SYSTEM_MESSAGE_TYPES,
    SYSTEM_MESSAGE_VARIANT_COUNTS,
} from '@/utils/systemMessages';
import { SystemMessageService } from '../SystemMessageService';

jest.mock('@/config/env', () => ({
    SPECIAL_BADGES: ['0256175147579342848'],
}));

describe('SystemMessageService', () => {
    const SERVER_ID = '1000000000000000001';
    const CHANNEL_ID = '1000000000000000002';
    const USER_ID = '1000000000000000003';

    let messageRepo: any;
    let channelRepo: any;
    let serverRepo: any;
    let userRepo: any;
    let wsServer: any;
    let channelService: any;
    let badgeRepo: any;
    let service: SystemMessageService;

    beforeEach(() => {
        messageRepo = {
            create: jest.fn(async (data: Record<string, unknown>) => ({
                ...data,
                snowflakeId: 'msg1',
                createdAt: new Date('2026-12-14T00:00:00Z'),
            })),
        };
        channelRepo = {
            findByIdAndServer: jest.fn().mockResolvedValue({
                snowflakeId: CHANNEL_ID,
                serverId: SERVER_ID,
                type: 'text',
            }),
            updateLastMessageAt: jest.fn(),
        };
        serverRepo = {
            findById: jest.fn().mockResolvedValue({
                id: SERVER_ID,
                systemChannelId: CHANNEL_ID,
                joinMessagesEnabled: true,
            }),
        };
        userRepo = {
            findById: jest
                .fn()
                .mockResolvedValue({ username: 'joiner', isBot: false }),
        };
        wsServer = {
            broadcastToChannel: jest.fn(),
            broadcastToServerWithPermission: jest.fn(),
            broadcastToServer: jest.fn(),
            broadcastToUser: jest.fn(),
        };
        channelService = {
            getOrCreateDmChannel: jest
                .fn()
                .mockResolvedValue({ snowflakeId: 'dm1', type: 'dm' }),
        };
        badgeRepo = {
            findByIdsOrSnowflakes: jest
                .fn()
                .mockResolvedValue([
                    { id: 'owner', snowflakeId: '0256175147579342848' },
                ]),
        };
        service = new SystemMessageService(
            messageRepo,
            channelRepo,
            serverRepo,
            userRepo,
            wsServer,
            { debug: jest.fn() } as any,
            channelService,
            badgeRepo,
        );
    });

    describe('announceMemberJoin', () => {
        it('stores a typed, textless message in the system channel', async () => {
            await service.announceMemberJoin(SERVER_ID, USER_ID);

            expect(messageRepo.create).toHaveBeenCalledWith({
                serverId: SERVER_ID,
                channelId: CHANNEL_ID,
                senderId: USER_ID,
                type: 'member_join',
                variant: expect.any(Number),
                text: '',
            });
            expect(channelRepo.updateLastMessageAt).toHaveBeenCalledWith(
                CHANNEL_ID,
            );
        });

        it('broadcasts the type on the message_server payload', async () => {
            await service.announceMemberJoin(SERVER_ID, USER_ID);

            expect(wsServer.broadcastToChannel).toHaveBeenCalledWith(
                CHANNEL_ID,
                expect.objectContaining({
                    type: 'message_server',
                    payload: expect.objectContaining({
                        id: 'msg1',
                        type: 'member_join',
                        senderId: USER_ID,
                        senderUsername: 'joiner',
                    }),
                }),
            );
            expect(wsServer.broadcastToServer).toHaveBeenCalledWith(
                SERVER_ID,
                expect.objectContaining({ type: 'channel_unread_updated' }),
                undefined,
                undefined,
                { excludeBots: true },
            );
        });

        it.each([
            ['no system channel is set', { systemChannelId: null }],
            ['join messages are disabled', { joinMessagesEnabled: false }],
        ])('sends nothing when %s', async (_label, overrides) => {
            serverRepo.findById.mockResolvedValue({
                id: SERVER_ID,
                systemChannelId: CHANNEL_ID,
                joinMessagesEnabled: true,
                ...overrides,
            });

            await expect(
                service.announceMemberJoin(SERVER_ID, USER_ID),
            ).resolves.toBeNull();
            expect(messageRepo.create).not.toHaveBeenCalled();
        });

        it('sends nothing when the system channel no longer exists in the server', async () => {
            channelRepo.findByIdAndServer.mockResolvedValue(null);

            await expect(
                service.announceMemberJoin(SERVER_ID, USER_ID),
            ).resolves.toBeNull();
            expect(messageRepo.create).not.toHaveBeenCalled();
        });

        it('sends nothing when the system channel is not a text channel', async () => {
            channelRepo.findByIdAndServer.mockResolvedValue({
                snowflakeId: CHANNEL_ID,
                serverId: SERVER_ID,
                type: 'voice',
            });

            await service.announceMemberJoin(SERVER_ID, USER_ID);

            expect(messageRepo.create).not.toHaveBeenCalled();
        });
    });

    describe('phrase variant', () => {
        afterEach(() => {
            jest.restoreAllMocks();
        });

        it('rolls a variant once, stores it and broadcasts the same one', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.99);

            await service.announceMemberJoin(SERVER_ID, USER_ID);

            expect(messageRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({ variant: 7 }),
            );
            expect(wsServer.broadcastToChannel).toHaveBeenCalledWith(
                CHANNEL_ID,
                expect.objectContaining({
                    payload: expect.objectContaining({ variant: 7 }),
                }),
            );
        });

        it('stays within each type phrase count', () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.9999);

            for (const type of SYSTEM_MESSAGE_TYPES) {
                expect(pickSystemMessageVariant(type)).toBe(
                    SYSTEM_MESSAGE_VARIANT_COUNTS[type] - 1,
                );
            }
        });

        it('stores and sends the friend note variant', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.5);

            await service.announceFriendAccepted(
                USER_ID,
                '1000000000000000004',
            );

            expect(messageRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({ variant: 2 }),
            );
            expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
                USER_ID,
                expect.objectContaining({
                    payload: expect.objectContaining({ variant: 2 }),
                }),
            );
        });
    });

    describe('special badge entrance', () => {
        const withBadges = (badges: string[]): void => {
            userRepo.findById.mockResolvedValue({
                username: 'joiner',
                isBot: false,
                badges,
            });
        };

        it('marks a join by a holder of a SPECIAL_BADGES badge', async () => {
            withBadges(['friend', 'owner']);

            await service.announceMemberJoin(SERVER_ID, USER_ID);

            expect(badgeRepo.findByIdsOrSnowflakes).toHaveBeenCalledWith([
                '0256175147579342848',
            ]);
            expect(messageRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({ specialUser: true }),
            );
            expect(wsServer.broadcastToChannel).toHaveBeenCalledWith(
                CHANNEL_ID,
                expect.objectContaining({
                    payload: expect.objectContaining({ specialUser: true }),
                }),
            );
        });

        it('leaves other joins unmarked', async () => {
            withBadges(['friend']);

            await service.announceMemberJoin(SERVER_ID, USER_ID);

            expect(messageRepo.create.mock.calls[0][0]).not.toHaveProperty(
                'specialUser',
            );
            expect(
                wsServer.broadcastToChannel.mock.calls[0][1].payload,
            ).not.toHaveProperty('specialUser');
        });

        it('never marks a leave', async () => {
            withBadges(['owner']);
            serverRepo.findById.mockResolvedValue({
                id: SERVER_ID,
                systemChannelId: CHANNEL_ID,
                leaveMessagesEnabled: true,
            });

            await service.announceMemberLeave(SERVER_ID, USER_ID);

            expect(messageRepo.create.mock.calls[0][0]).not.toHaveProperty(
                'specialUser',
            );
        });
    });

    describe('announceMemberLeave', () => {
        it('posts in the system channel when leave messages are on', async () => {
            await service.announceMemberLeave(SERVER_ID, USER_ID);

            expect(messageRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    channelId: CHANNEL_ID,
                    senderId: USER_ID,
                    type: 'member_leave',
                }),
            );
        });

        it('sends nothing when leave messages are off, even with joins on', async () => {
            serverRepo.findById.mockResolvedValue({
                id: SERVER_ID,
                systemChannelId: CHANNEL_ID,
                joinMessagesEnabled: true,
                leaveMessagesEnabled: false,
            });

            await expect(
                service.announceMemberLeave(SERVER_ID, USER_ID),
            ).resolves.toBeNull();
            expect(messageRepo.create).not.toHaveBeenCalled();
        });

        it('sends nothing for a departing bot', async () => {
            userRepo.findById.mockResolvedValue({ username: 'b', isBot: true });

            await service.announceMemberLeave(SERVER_ID, USER_ID);

            expect(messageRepo.create).not.toHaveBeenCalled();
        });
    });

    describe('announcePin', () => {
        it('posts in the pinned message channel, pointing at it', async () => {
            await service.announcePin({
                serverId: SERVER_ID,
                channelId: CHANNEL_ID,
                actorId: USER_ID,
                pinnedMessageId: 'pinned1',
            });

            expect(messageRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    channelId: CHANNEL_ID,
                    type: 'message_pinned',
                    referencedMessageId: 'pinned1',
                }),
            );
            expect(wsServer.broadcastToChannel).toHaveBeenCalledWith(
                CHANNEL_ID,
                expect.objectContaining({
                    payload: expect.objectContaining({
                        type: 'message_pinned',
                        referencedMessageId: 'pinned1',
                    }),
                }),
            );
        });
    });

    describe('announceFriendAccepted', () => {
        const REQUESTER_ID = '1000000000000000004';

        it('posts into the DM between the two and tells both of them', async () => {
            await service.announceFriendAccepted(USER_ID, REQUESTER_ID);

            expect(channelService.getOrCreateDmChannel).toHaveBeenCalledWith(
                USER_ID,
                REQUESTER_ID,
            );
            expect(messageRepo.create).toHaveBeenCalledWith({
                senderId: USER_ID,
                receiverId: REQUESTER_ID,
                channelId: 'dm1',
                type: 'friend_accepted',
                variant: expect.any(Number),
                text: '',
            });
            for (const id of [USER_ID, REQUESTER_ID]) {
                expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
                    id,
                    expect.objectContaining({
                        type: 'message_dm',
                        payload: expect.objectContaining({
                            type: 'friend_accepted',
                            channelId: 'dm1',
                        }),
                    }),
                );
            }
        });
    });
});
