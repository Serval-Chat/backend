import { injectable, inject } from 'inversify';
import {
    WsController,
    Event,
    NeedAuth,
    Validate,
    RateLimit,
    Dedup,
    Timeout,
} from '@/ws/decorators';
import type { WebSocket } from 'ws';
import {
    SendMessageDmSchema,
    EditMessageDmSchema,
    DeleteMessageDmSchema,
    MarkDmReadSchema,
    TypingDmSchema,
} from '@/validation/schemas/ws/messages.schema';
import type {
    ISendMessageDmEvent,
    IMessageDmSentEvent,
    IMessageDmEvent,
    IEditMessageDmEvent,
    IMessageDmEditedEvent,
    IDeleteMessageDmEvent,
    IMarkDmReadEvent,
    IDmUnreadUpdatedEvent,
    ITypingDmEvent,
    ITypingDmBroadcastEvent,
} from '@/ws/protocol/events/messages';
import { TYPES } from '@/di/types';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { IMessageRepository } from '@/di/interfaces/IMessageRepository';
import type { IMuteRepository } from '@/di/interfaces/IMuteRepository';
import type { IDmUnreadRepository } from '@/di/interfaces/IDmUnreadRepository';
import type { IFriendshipRepository } from '@/di/interfaces/IFriendshipRepository';
import type { IWsServer } from '@/ws/interfaces/IWsServer';
import type { IWsUser } from '@/ws/types';
import type { IRedisService } from '@/di/interfaces/IRedisService';
import type { IMessageSearchService } from '@/di/interfaces/IMessageSearchService';
import logger from '@/utils/logger';
import type { TransactionManager } from '@/infrastructure/TransactionManager';
import { generateSnowflakeId } from '@/utils/snowflake';
import { notifyUser } from '@/services/PushService';
import { EmbedService } from '@/services/EmbedService';
import { ChannelService } from '@/services/ChannelService';
import { assertWsNotMuted } from '@/utils/mute';
import type { IWarningRepository } from '@/di/interfaces/IWarningRepository';
import { assertWsNotWarned } from '@/utils/warning';
import { ApiError } from '@/utils/ApiError';
import { assertDefined } from '@/utils/typeGuards';
import { isSystemMessage } from '@/utils/systemMessages';
import { ErrorMessages } from '@/constants/errorMessages';

/**
 * Controller for handling direct message events
 */
@injectable()
@WsController()
export class ChatController {
    @inject(TYPES.WsServer) private wsServer!: IWsServer;

    public constructor(
        @inject(TYPES.UserRepository) private userRepo: IUserRepository,
        @inject(TYPES.MessageRepository)
        private messageRepo: IMessageRepository,
        @inject(TYPES.DmUnreadRepository)
        private dmUnreadRepo: IDmUnreadRepository,
        @inject(TYPES.FriendshipRepository)
        private friendshipRepo: IFriendshipRepository,
        @inject(TYPES.MuteRepository)
        private muteRepo: IMuteRepository,
        @inject(TYPES.TransactionManager)
        private transactionManager: TransactionManager,
        @inject(TYPES.EmbedService)
        private embedService: EmbedService,
        @inject(TYPES.RedisService)
        private redisService: IRedisService,
        @inject(TYPES.MessageSearchService)
        private searchService: IMessageSearchService,
        @inject(TYPES.WarningRepository)
        private warningRepo: IWarningRepository,
        @inject(TYPES.ChannelService)
        private channelService: ChannelService,
    ) {}

    /**
     * Handles 'send_message_dm' event.
     */
    @Event('send_message_dm')
    @NeedAuth()
    @Validate(SendMessageDmSchema)
    @RateLimit(10, 1000) // 10 messages per second
    @Dedup()
    @Timeout(5000)
    public async onSendMessageDm(
        payload: ISendMessageDmEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<IMessageDmSentEvent['payload']> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const {
            receiverId,
            text,
            replyToId,
            stickerId,
            poll,
            attachments,
            noEmbeds,
            noEmbedsUrls,
        } = payload;
        const senderId = authenticatedUser.userId;

        await assertWsNotMuted(this.muteRepo, senderId, 'send messages');
        await assertWsNotWarned(this.warningRepo, senderId, 'send messages');

        const receiverUser = await this.userRepo.findById(receiverId);
        if (!receiverUser) {
            throw new ApiError(404, 'Receiver not found');
        }

        const receiverUsername = receiverUser.username ?? '';

        if (
            (await this.friendshipRepo.areFriends(senderId, receiverId)) ===
            false
        ) {
            throw new ApiError(403, 'Not friends with receiver');
        }

        if (senderId === receiverId) {
            throw new ApiError(403, 'Cannot message yourself');
        }

        let repliedToMessage = null;
        if (replyToId !== undefined && replyToId !== '') {
            repliedToMessage = await this.messageRepo.findById(replyToId);
            if (repliedToMessage === null) {
                throw new ApiError(404, 'Message not found');
            }
            if (isSystemMessage(repliedToMessage)) {
                throw new ApiError(
                    400,
                    ErrorMessages.MESSAGE.SYSTEM_MESSAGE_IMMUTABLE,
                );
            }
        }

        const channel = await this.channelService.getOrCreateDmChannel(
            senderId,
            receiverId,
        );

        const { created, newCount } =
            await this.transactionManager.runInTransaction(async (session) => {
                const msg = await this.messageRepo.create(
                    {
                        senderId: senderId,
                        receiverId: receiverId,
                        channelId: channel.snowflakeId,
                        text: text ?? '',
                        attachments,
                        noEmbeds,
                        noEmbedsUrls,
                        ...(replyToId !== undefined && replyToId !== ''
                            ? { replyToId }
                            : {}),
                        ...(stickerId !== undefined && stickerId !== ''
                            ? { stickerId }
                            : {}),
                        poll: poll
                            ? {
                                  ...poll,
                                  expiresAt:
                                      poll.expiresAt !== undefined &&
                                      poll.expiresAt !== ''
                                          ? new Date(poll.expiresAt)
                                          : undefined,
                                  options: poll.options.map((opt) => ({
                                      ...opt,
                                      id: generateSnowflakeId(),
                                      votes: [],
                                  })),
                              }
                            : undefined,
                    },
                    session,
                );

                logger.info(
                    `[ChatController] DM sent from ${senderId} to ${receiverId}`,
                );

                const count = await this.dmUnreadRepo.increment(
                    receiverId,
                    senderId,
                    session,
                );

                return { created: msg, newCount: count };
            });

        this.searchService
            .indexDmMessage(created, authenticatedUser.isBot)
            .catch((err: unknown) => {
                logger.error(
                    '[ChatController] Failed to index DM message',
                    (err as Error).stack,
                );
            });

        const redis = this.redisService.getClient();
        await redis.setex(
            `dm_latest:${receiverId}:${senderId}`,
            3600 * 24 * 7,
            Date.now().toString(),
        );

        const broadcastPayload: IMessageDmEvent['payload'] = {
            messageId: created.snowflakeId,
            id: created.snowflakeId,
            channelId: channel.snowflakeId,
            senderId,
            senderUsername: authenticatedUser.username,
            receiverId,
            receiverUsername,
            text: created.text,
            createdAt:
                created.createdAt?.toISOString() ?? new Date().toISOString(),
            replyToId: created.replyToId?.toString(),
            repliedTo: repliedToMessage
                ? {
                      messageId: repliedToMessage.snowflakeId,
                      senderId: repliedToMessage.senderId.toString(),
                      senderUsername: '', // Will be populated in broadcast
                      text: repliedToMessage.text,
                  }
                : undefined,
            isEdited: false,
            isPinned: false,
            isSticky: false,
            isWebhook: false,
            embeds: created.embeds || [],
            components: created.components || [],
            attachments: created.attachments || [],
            reactions: [],
            interaction: null,
            senderIsBot: authenticatedUser.isBot,
            stickerId: created.stickerId?.toString() ?? null,
            poll: created.poll ?? null,
            noEmbeds: created.noEmbeds,
        };

        this.wsServer.broadcastToUser(
            senderId,
            {
                type: 'message_dm',
                payload: broadcastPayload,
            },
            undefined,
            ws,
        );

        this.wsServer.broadcastToUser(receiverId, {
            type: 'message_dm',
            payload: broadcastPayload,
        });

        notifyUser(receiverId, 'dm', {
            type: 'dm',
            senderName: authenticatedUser.username,
            senderId,
            preview: text ?? '',
        }).catch((err) =>
            logger.error(`[ChatController] Failed to push notify: ${err}`),
        );

        const unreadPayload: IDmUnreadUpdatedEvent['payload'] = {
            peerId: senderId,
            peerUsername: authenticatedUser.username,
            count: newCount,
        };

        this.wsServer.broadcastToUser(receiverId, {
            type: 'dm_unread_updated',
            payload: unreadPayload,
        });

        if (created.text && created.text.includes('http')) {
            Promise.resolve()
                .then(() => this.embedService.processUserMessage(created))
                .catch((err) =>
                    logger.error(
                        `[ChatController] Failed to process embeds: ${err}`,
                    ),
                );
        }

        return {
            messageId: created.snowflakeId,
            id: created.snowflakeId,
            channelId: channel.snowflakeId,
            senderId,
            senderUsername: authenticatedUser.username,
            receiverId,
            text: created.text,
            createdAt:
                created.createdAt?.toISOString() ?? new Date().toISOString(),
            replyToId: created.replyToId?.toString(),
            attachments: created.attachments || [],
            embeds: created.embeds || [],
            components: created.components || [],
            reactions: [],
            interaction: null,
            isEdited: false,
            isPinned: false,
            isSticky: false,
            isWebhook: false,
            senderIsBot: authenticatedUser.isBot,
            repliedTo: repliedToMessage
                ? {
                      messageId: repliedToMessage.snowflakeId,
                      senderId: repliedToMessage.senderId.toString(),
                      text: repliedToMessage.text,
                  }
                : undefined,
            stickerId: created.stickerId?.toString() ?? null,
            poll: created.poll ?? null,
        };
    }

    /**
     * Handles 'edit_message_dm' event.
     */
    @Event('edit_message_dm')
    @NeedAuth()
    @Validate(EditMessageDmSchema)
    @RateLimit(5, 1000)
    public async onEditMessageDm(
        payload: IEditMessageDmEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<IMessageDmEditedEvent['payload']> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { messageId, text } = payload;
        const userId = authenticatedUser.userId;

        await assertWsNotMuted(this.muteRepo, userId, 'edit messages');
        await assertWsNotWarned(this.warningRepo, userId, 'edit messages');

        const message = await this.messageRepo.findById(messageId);
        if (!message) {
            throw new ApiError(404, 'Message not found');
        }

        if (message.senderId.toString() !== userId) {
            throw new ApiError(403, 'Can only edit your own messages');
        }
        if (isSystemMessage(message)) {
            throw new ApiError(
                400,
                ErrorMessages.MESSAGE.SYSTEM_MESSAGE_IMMUTABLE,
            );
        }
        assertDefined(message.receiverId, 'Message not found');

        const updated = await this.messageRepo.update(messageId, text);
        if (!updated) {
            throw new ApiError(500, 'Failed to update message');
        }

        logger.info(
            `[ChatController] DM message ${messageId} edited by ${userId}`,
        );

        const senderId = message.senderId.toString();
        const receiverId = message.receiverId.toString();

        const broadcastPayload: IMessageDmEditedEvent['payload'] = {
            messageId,
            text: updated.text,
            editedAt:
                updated.editedAt?.toISOString() ?? new Date().toISOString(),
            isEdited: true,
            attachments: updated.attachments || [],
        };

        this.wsServer.broadcastToUser(
            senderId,
            {
                type: 'message_dm_edited',
                payload: broadcastPayload,
            },
            undefined,
            ws,
        );

        this.wsServer.broadcastToUser(receiverId, {
            type: 'message_dm_edited',
            payload: broadcastPayload,
        });

        if (updated.text && updated.text.includes('http')) {
            Promise.resolve()
                .then(() => this.embedService.processUserMessage(updated))
                .catch((err) =>
                    logger.error(
                        `[ChatController] Failed to process embeds: ${err}`,
                    ),
                );
        }

        return broadcastPayload;
    }

    /**
     * Handles 'delete_message_dm' event.
     */
    @Event('delete_message_dm')
    @NeedAuth()
    @Validate(DeleteMessageDmSchema)
    @RateLimit(5, 1000)
    public async onDeleteMessageDm(
        payload: IDeleteMessageDmEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<{ success: boolean }> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { messageId } = payload;
        const userId = authenticatedUser.userId;

        const message = await this.messageRepo.findById(messageId);
        if (!message) {
            throw new ApiError(404, 'Message not found');
        }

        if (
            isSystemMessage(message) ||
            message.senderId.toString() !== userId
        ) {
            throw new ApiError(403, 'Can only delete your own messages');
        }
        assertDefined(message.receiverId, 'Message not found');

        await this.messageRepo.hardDelete(messageId);

        this.searchService.removeDmMessage(messageId).catch((err: unknown) => {
            logger.error(
                '[ChatController] Failed to remove DM message from index',
                (err as Error).stack,
            );
        });

        logger.info(
            `[ChatController] DM message ${messageId} deleted by ${userId}`,
        );

        const senderId = message.senderId.toString();
        const receiverId = message.receiverId.toString();

        this.wsServer.broadcastToUser(
            senderId,
            {
                type: 'message_dm_deleted',
                payload: { messageId },
            },
            undefined,
            ws,
        );

        this.wsServer.broadcastToUser(receiverId, {
            type: 'message_dm_deleted',
            payload: { messageId },
        });

        return { success: true };
    }

    /**
     * Handles 'mark_dm_read' event.
     *
     * Marks a DM conversation as read, resetting the unread count to 0.
     */
    @Event('mark_dm_read')
    @NeedAuth()
    @Validate(MarkDmReadSchema)
    @RateLimit(5, 1000)
    public async onMarkDmRead(
        payload: IMarkDmReadEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<{ success: boolean }> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { peerId } = payload;
        const userId = authenticatedUser.userId;

        const redis = this.redisService.getClient();
        const latestKey = `dm_latest:${userId}:${peerId}`;
        const userReadKey = `dm_read_ts:${userId}:${peerId}`;

        const [latestTs, userReadTs] = await Promise.all([
            redis.get(latestKey),
            redis.get(userReadKey),
        ]);

        if (
            userReadTs !== null &&
            (latestTs === null || Number(userReadTs) >= Number(latestTs))
        ) {
            return { success: true };
        }

        if (
            latestTs === null &&
            !(await this.messageRepo.conversationExists(userId, peerId))
        ) {
            return { success: true };
        }

        // Reset unread count
        await this.dmUnreadRepo.reset(userId, peerId);

        await redis.setex(userReadKey, 3600 * 24 * 7, Date.now().toString());

        // Get peer username for broadcast
        const peerUser = await this.userRepo.findById(peerId);
        const peerUsername = peerUser ? (peerUser.username ?? '') : '';

        logger.debug(
            `[ChatController] User ${userId} marked DM with ${peerId} as read`,
        );

        // Broadcast to all user's sessions
        const unreadPayload: IDmUnreadUpdatedEvent['payload'] = {
            peerId,
            peerUsername,
            count: 0,
        };

        this.wsServer.broadcastToUser(userId, {
            type: 'dm_unread_updated',
            payload: unreadPayload,
        });

        return { success: true };
    }

    /**
     * Handles 'typing_dm' event.
     */
    @Event('typing_dm')
    @NeedAuth()
    @Validate(TypingDmSchema)
    @RateLimit(100, 1000) // Allow 100 typing events per second
    public async onTypingDm(
        payload: ITypingDmEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<void> {
        if (authenticatedUser === undefined) {
            return;
        }

        const { receiverId } = payload;
        const senderId = authenticatedUser.userId;
        await assertWsNotMuted(
            this.muteRepo,
            senderId,
            'send typing indicators',
        );
        await assertWsNotWarned(
            this.warningRepo,
            senderId,
            'send typing indicators',
        );

        if (
            (await this.friendshipRepo.areFriends(senderId, receiverId)) ===
            false
        ) {
            return;
        }

        const typingPayload: ITypingDmBroadcastEvent['payload'] = {
            senderId: authenticatedUser.userId,
            senderUsername: authenticatedUser.username,
        };

        this.wsServer.broadcastToUser(receiverId, {
            type: 'typing_dm',
            payload: typingPayload,
        });
    }
}
