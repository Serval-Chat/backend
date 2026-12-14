/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServerMessageController } from '../ServerMessageController';
import { Types } from 'mongoose';
import type { Request } from 'express';
import type { IAuditLogRepository } from '@/di/interfaces/IAuditLogRepository';
const VALID_SERVER_ID = '507f1f77bcf86cd799439011';
const VALID_CHANNEL_ID = '507f1f77bcf86cd799439012';
const VALID_USER_ID = '507f1f77bcf86cd799439013';
const VALID_MESSAGE_ID = '507f1f77bcf86cd799439014';

describe('ServerMessageController Manual Instance', () => {
    let controller: ServerMessageController;
    let mockSearchService: {
        indexChannelMessage: jest.Mock;
        removeChannelMessage: jest.Mock;
        updateChannelMessageFlags: jest.Mock;
    };

    const mockSystemMessageService = {
        announcePin: jest.fn().mockResolvedValue(null),
    };

    const mockServerMessageRepo = {
        findByChannelId: jest.fn(),
        create: jest.fn(),
        findById: jest.fn(),
        updateMessage: jest.fn(),
    } as any;
    const mockReactionRepo = {
        getReactionsForMessages: jest.fn().mockResolvedValue({}),
    } as any;
    const mockEmojiRepo = {
        findById: jest.fn().mockResolvedValue(null),
    } as any;
    const mockStickerRepo = {
        findById: jest.fn().mockResolvedValue(null),
    } as any;
    const mockPermissionService = {
        hasChannelPermission: jest.fn().mockResolvedValue(true),
        requireChannelPermission: jest.fn(async function (
            this: {
                hasChannelPermission: (...args: unknown[]) => Promise<boolean>;
            },
            serverId: unknown,
            userId: unknown,
            channelId: unknown,
            permission: unknown,
            error: Error,
        ) {
            if (
                (await this.hasChannelPermission(
                    serverId,
                    userId,
                    channelId,
                    permission,
                )) !== true
            ) {
                throw error;
            }
        }),
    } as any;
    const mockLogger = {
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
    } as any;
    const mockWsServer = {
        broadcastToServer: jest.fn(),
        broadcastToChannel: jest.fn(),
        broadcastToServerWithPermission: jest.fn().mockResolvedValue(undefined),
    } as any;
    const mockChannelRepo = {
        findById: jest.fn().mockResolvedValue({
            _id: VALID_CHANNEL_ID,
            serverId: VALID_SERVER_ID,
            type: 'text',
        }),
        updateLastMessageAt: jest.fn().mockResolvedValue(undefined),
    } as any;
    const mockServerAuditLogService = {
        createAndBroadcast: jest.fn().mockResolvedValue(undefined),
    } as any;
    const mockServerRepo = {
        findById: jest.fn().mockResolvedValue({
            _id: VALID_SERVER_ID,
            ownerId: VALID_USER_ID,
        }),
    } as any;

    beforeEach(() => {
        jest.clearAllMocks();
        (mockChannelRepo.findById as jest.Mock).mockResolvedValue({
            _id: VALID_CHANNEL_ID,
            serverId: VALID_SERVER_ID,
            type: 'text',
        });
        (mockServerRepo.findById as jest.Mock).mockResolvedValue({
            _id: VALID_SERVER_ID,
            ownerId: VALID_USER_ID,
        });
        (
            mockPermissionService.hasChannelPermission as jest.Mock
        ).mockResolvedValue(true);

        const mockMemberRepo = {
            findByServerAndUser: jest
                .fn()
                .mockResolvedValue({ userId: VALID_USER_ID }),
        };
        mockSearchService = {
            indexChannelMessage: jest.fn().mockResolvedValue(undefined),
            removeChannelMessage: jest.fn().mockResolvedValue(undefined),
            updateChannelMessageFlags: jest.fn().mockResolvedValue(undefined),
        };
        controller = new ServerMessageController(
            mockServerMessageRepo,
            mockMemberRepo as any,
            mockChannelRepo,
            mockReactionRepo,
            mockEmojiRepo,
            mockStickerRepo,
            mockPermissionService,
            mockLogger,
            mockWsServer,
            {} as IAuditLogRepository,
            mockServerAuditLogService,
            mockServerRepo,
            {
                processServerMessage: jest.fn().mockResolvedValue(undefined),
                processUserMessage: jest.fn().mockResolvedValue(undefined),
            } as any,
            {
                getClient: jest.fn().mockReturnValue({
                    pipeline: jest.fn().mockReturnValue({
                        set: jest.fn(),
                        exec: jest.fn().mockResolvedValue([]),
                    }),
                }),
            } as never,
            mockSearchService as never,
            mockSystemMessageService as never,
        );
    });

    it('should include interaction metadata in getMessages response', async () => {
        const mockInteraction = {
            command: 'wave',
            options: [],
            user: { id: 'u1', username: 'waver' },
        };

        const mockMsgs = [
            {
                _id: new Types.ObjectId(),
                text: 'Hello!',
                interaction: mockInteraction,
                createdAt: new Date(),
                senderId: new Types.ObjectId().toHexString(),
            },
        ];

        (mockServerMessageRepo.findByChannelId as jest.Mock).mockResolvedValue(
            mockMsgs,
        );
        (
            mockPermissionService.hasChannelPermission as jest.Mock
        ).mockResolvedValue(true);

        const req = { user: { id: VALID_USER_ID } } as Request;
        const result = await controller.getMessages(
            VALID_SERVER_ID,
            VALID_CHANNEL_ID,
            req.user?.id as string,
        );

        expect(result).toHaveLength(1);
        expect(result[0]).toBeDefined();
        expect(result[0]?.interaction).toEqual(mockInteraction);
    });

    describe('sendMessage search indexing', () => {
        beforeEach(() => {
            (mockServerMessageRepo.create as jest.Mock).mockImplementation(
                async (data: Record<string, unknown>) => ({
                    ...data,
                    _id: new Types.ObjectId(VALID_MESSAGE_ID),
                    createdAt: new Date(),
                }),
            );
        });

        it('indexes the new message with senderIsBot=true when sent by a bot', async () => {
            await controller.sendMessage(
                VALID_SERVER_ID,
                VALID_CHANNEL_ID,
                VALID_USER_ID,
                true,
                'testuser',
                { text: 'hello from a bot' },
            );

            expect(mockSearchService.indexChannelMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    _id: new Types.ObjectId(VALID_MESSAGE_ID),
                }),
                true,
            );
        });

        it('indexes the new message with senderIsBot=false for a regular human sender', async () => {
            await controller.sendMessage(
                VALID_SERVER_ID,
                VALID_CHANNEL_ID,
                VALID_USER_ID,
                false,
                'testuser',
                { text: 'hello from a human' },
            );

            expect(mockSearchService.indexChannelMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    _id: new Types.ObjectId(VALID_MESSAGE_ID),
                }),
                false,
            );
        });
    });

    describe('sendMessage external emoji/sticker permission', () => {
        const OWN_EMOJI_ID = '1111111111111111111';
        const FOREIGN_EMOJI_ID = '2222222222222222222';
        const FOREIGN_STICKER_ID = '3333333333333333333';
        const FOREIGN_SERVER_ID = new Types.ObjectId().toHexString();

        beforeEach(() => {
            (mockServerMessageRepo.create as jest.Mock).mockImplementation(
                async (data: Record<string, unknown>) => ({
                    ...data,
                    _id: new Types.ObjectId(VALID_MESSAGE_ID),
                    createdAt: new Date(),
                }),
            );
            (mockEmojiRepo.findById as jest.Mock).mockResolvedValue(null);
            (mockStickerRepo.findById as jest.Mock).mockResolvedValue(null);
        });

        it('allows sending an emoji that belongs to the sending server regardless of permission', async () => {
            (mockEmojiRepo.findById as jest.Mock).mockResolvedValue({
                serverId: VALID_SERVER_ID,
            });
            (
                mockPermissionService.hasChannelPermission as jest.Mock
            ).mockImplementation(
                async (_s, _u, _c, perm: string) =>
                    perm !== 'useExternalEmojisAndStickers',
            );

            await expect(
                controller.sendMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_USER_ID,
                    false,
                    'testuser',
                    { text: `hi <emoji:${OWN_EMOJI_ID}>` },
                ),
            ).resolves.toBeDefined();
        });

        it('rejects an emoji from a foreign server when the permission is denied', async () => {
            (mockEmojiRepo.findById as jest.Mock).mockResolvedValue({
                serverId: FOREIGN_SERVER_ID,
            });
            (
                mockPermissionService.hasChannelPermission as jest.Mock
            ).mockImplementation(
                async (_s, _u, _c, perm: string) =>
                    perm !== 'useExternalEmojisAndStickers',
            );

            await expect(
                controller.sendMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_USER_ID,
                    false,
                    'testuser',
                    { text: `hi <emoji:${FOREIGN_EMOJI_ID}>` },
                ),
            ).rejects.toThrow();
            expect(mockServerMessageRepo.create).not.toHaveBeenCalled();
        });

        it('allows an emoji from a foreign server when the permission is granted', async () => {
            (mockEmojiRepo.findById as jest.Mock).mockResolvedValue({
                serverId: FOREIGN_SERVER_ID,
            });
            (
                mockPermissionService.hasChannelPermission as jest.Mock
            ).mockResolvedValue(true);

            await expect(
                controller.sendMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_USER_ID,
                    false,
                    'testuser',
                    { text: `hi <emoji:${FOREIGN_EMOJI_ID}>` },
                ),
            ).resolves.toBeDefined();
        });

        it('rejects a stickerId from a foreign server when the permission is denied', async () => {
            (mockStickerRepo.findById as jest.Mock).mockResolvedValue({
                serverId: FOREIGN_SERVER_ID,
            });
            (
                mockPermissionService.hasChannelPermission as jest.Mock
            ).mockImplementation(
                async (_s, _u, _c, perm: string) =>
                    perm !== 'useExternalEmojisAndStickers',
            );

            await expect(
                controller.sendMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_USER_ID,
                    false,
                    'testuser',
                    { text: 'hi', stickerId: FOREIGN_STICKER_ID },
                ),
            ).rejects.toThrow();
            expect(mockServerMessageRepo.create).not.toHaveBeenCalled();
        });
    });

    describe('togglePin / toggleSticky search re-indexing', () => {
        const req = { user: { id: VALID_USER_ID } } as Request;

        const makeMessage = (overrides: Record<string, unknown> = {}) => ({
            _id: new Types.ObjectId(VALID_MESSAGE_ID),
            channelId: VALID_CHANNEL_ID,
            senderId: new Types.ObjectId(),
            text: 'pin me',
            isPinned: false,
            isSticky: false,
            ...overrides,
        });

        it('togglePin sends a partial flag update instead of a full reindex (must not clobber is_bot/is_webhook)', async () => {
            const message = makeMessage();
            (mockServerMessageRepo.findById as jest.Mock).mockResolvedValue(
                message,
            );
            (
                mockServerMessageRepo.updateMessage as jest.Mock
            ).mockResolvedValue({
                ...message,
                isPinned: true,
            });

            await controller.togglePin(
                VALID_SERVER_ID,
                VALID_CHANNEL_ID,
                VALID_MESSAGE_ID,
                req.user?.id as string,
            );

            expect(
                mockSearchService.updateChannelMessageFlags,
            ).toHaveBeenCalledWith(VALID_MESSAGE_ID, { isPinned: true });
            expect(
                mockSearchService.indexChannelMessage,
            ).not.toHaveBeenCalled();
        });

        it.each([
            ['pinning posts a message_pinned note', false, true],
            ['unpinning posts nothing', true, false],
        ])('%s', async (_label, wasPinned, announces) => {
            const message = makeMessage({
                snowflakeId: VALID_MESSAGE_ID,
                isPinned: wasPinned,
            });
            (mockServerMessageRepo.findById as jest.Mock).mockResolvedValue(
                message,
            );
            (
                mockServerMessageRepo.updateMessage as jest.Mock
            ).mockResolvedValue({ ...message, isPinned: !wasPinned });

            await controller.togglePin(
                VALID_SERVER_ID,
                VALID_CHANNEL_ID,
                VALID_MESSAGE_ID,
                VALID_USER_ID,
            );

            if (announces) {
                expect(
                    mockSystemMessageService.announcePin,
                ).toHaveBeenCalledWith({
                    serverId: VALID_SERVER_ID,
                    channelId: VALID_CHANNEL_ID,
                    actorId: VALID_USER_ID,
                    pinnedMessageId: VALID_MESSAGE_ID,
                });
            } else {
                expect(
                    mockSystemMessageService.announcePin,
                ).not.toHaveBeenCalled();
            }
        });

        it('still pins when the announcement fails', async () => {
            const message = makeMessage({ snowflakeId: VALID_MESSAGE_ID });
            (mockServerMessageRepo.findById as jest.Mock).mockResolvedValue(
                message,
            );
            (
                mockServerMessageRepo.updateMessage as jest.Mock
            ).mockResolvedValue({ ...message, isPinned: true });
            mockSystemMessageService.announcePin.mockRejectedValueOnce(
                new Error('boom'),
            );

            await expect(
                controller.togglePin(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_MESSAGE_ID,
                    VALID_USER_ID,
                ),
            ).resolves.toMatchObject({ isPinned: true });
        });

        it('toggleSticky sends a partial flag update instead of a full reindex', async () => {
            const message = makeMessage();
            (mockServerMessageRepo.findById as jest.Mock).mockResolvedValue(
                message,
            );
            (
                mockServerMessageRepo.updateMessage as jest.Mock
            ).mockResolvedValue({
                ...message,
                isSticky: true,
            });

            await controller.toggleSticky(
                VALID_SERVER_ID,
                VALID_CHANNEL_ID,
                VALID_MESSAGE_ID,
                req.user?.id as string,
            );

            expect(
                mockSearchService.updateChannelMessageFlags,
            ).toHaveBeenCalledWith(VALID_MESSAGE_ID, { isSticky: true });
            expect(
                mockSearchService.indexChannelMessage,
            ).not.toHaveBeenCalled();
        });
    });

    describe('system messages are immutable', () => {
        const joinMessage = {
            _id: new Types.ObjectId(VALID_MESSAGE_ID),
            snowflakeId: VALID_MESSAGE_ID,
            channelId: VALID_CHANNEL_ID,
            senderId: VALID_USER_ID,
            type: 'member_join',
            text: '',
            isPinned: false,
            isSticky: false,
        };

        beforeEach(() => {
            (mockServerMessageRepo.findById as jest.Mock).mockResolvedValue(
                joinMessage,
            );
        });

        it('rejects editing a join message even by the member it is about', async () => {
            await expect(
                controller.editMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_MESSAGE_ID,
                    VALID_USER_ID,
                    false,
                    { content: 'hijacked' } as any,
                ),
            ).rejects.toThrow(/System messages cannot be edited/);
        });

        it('rejects pinning and stickying a join message', async () => {
            await expect(
                controller.togglePin(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_MESSAGE_ID,
                    VALID_USER_ID,
                ),
            ).rejects.toThrow(/System messages cannot be edited/);
            await expect(
                controller.toggleSticky(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_MESSAGE_ID,
                    VALID_USER_ID,
                ),
            ).rejects.toThrow(/System messages cannot be edited/);
            expect(mockServerMessageRepo.updateMessage).not.toHaveBeenCalled();
        });

        it('does not let the joined member delete it without moderation permissions', async () => {
            (
                mockPermissionService.hasChannelPermission as jest.Mock
            ).mockResolvedValue(false);

            await expect(
                controller.deleteMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_MESSAGE_ID,
                    VALID_USER_ID,
                ),
            ).rejects.toThrow(/No permission to delete/);
        });

        it('rejects replying to a join message', async () => {
            await expect(
                controller.sendMessage(
                    VALID_SERVER_ID,
                    VALID_CHANNEL_ID,
                    VALID_USER_ID,
                    false,
                    'testuser',
                    { text: 'welcome!', replyToId: VALID_MESSAGE_ID },
                ),
            ).rejects.toThrow(/System messages cannot be edited/);
            expect(mockServerMessageRepo.create).not.toHaveBeenCalled();
        });
    });
});
