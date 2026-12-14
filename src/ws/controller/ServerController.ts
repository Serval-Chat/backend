import { injectable, inject, postConstruct } from 'inversify';
import {
    WsController,
    Event,
    NeedAuth,
    Validate,
    RateLimit,
    Dedup,
} from '@/ws/decorators';
import {
    JoinServerSchema,
    LeaveServerSchema,
    JoinChannelSchema,
    LeaveChannelSchema,
    SendMessageServerSchema,
    EditMessageServerSchema,
    DeleteMessageServerSchema,
    MarkChannelReadSchema,
    TypingServerSchema,
    JoinVoiceSchema,
    LeaveVoiceSchema,
    UpdateVoiceStateSchema,
} from '@/validation/schemas/ws/messages.schema';
import type {
    IJoinServerEvent,
    IServerJoinedEvent,
    ILeaveServerEvent,
    IJoinChannelEvent,
    IChannelJoinedEvent,
    ILeaveChannelEvent,
    ISendMessageServerEvent,
    IMessageServerSentEvent,
    IMessageServerEvent,
    IEditMessageServerEvent,
    IMessageServerEditedEvent,
    IDeleteMessageServerEvent,
    IMarkChannelReadEvent,
    IChannelUnreadUpdatedEvent,
    IServerUnreadUpdatedEvent,
    ITypingServerEvent,
    ITypingServerBroadcastEvent,
    IMessageServer,
    IJoinVoiceEvent,
    ILeaveVoiceEvent,
    IUserJoinedVoiceEvent,
    IUpdateVoiceStateEvent,
    IVoiceStateUpdatedEvent,
} from '@/ws/protocol/events/messages';
import type { IMentionEvent } from '@/ws/protocol/events/mentions';
import { TYPES } from '@/di/types';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { IMessageRepository } from '@/di/interfaces/IMessageRepository';
import type { IServerMemberRepository } from '@/di/interfaces/IServerMemberRepository';
import type {
    IChannel,
    IChannelRepository,
} from '@/di/interfaces/IChannelRepository';
import type { IServerChannelReadRepository } from '@/di/interfaces/IServerChannelReadRepository';
import type { IRoleRepository } from '@/di/interfaces/IRoleRepository';
import type { IEmojiRepository } from '@/di/interfaces/IEmojiRepository';
import type { IStickerRepository } from '@/di/interfaces/IStickerRepository';
import type { PermissionService } from '@/permissions/PermissionService';
import type { PermissionKey } from '@/permissions/types';
import type { PingService } from '@/services/PingService';
import {
    isChannelUnread,
    resolveChannelVisibility,
} from '@/services/ServerUnread';
import type { IServerRepository } from '@/di/interfaces/IServerRepository';
import type { IMuteRepository } from '@/di/interfaces/IMuteRepository';
import type { IWsServer } from '@/ws/interfaces/IWsServer';
import { ApiError } from '@/utils/ApiError';
import { ErrorMessages } from '@/constants/errorMessages';
import { assertDefined } from '@/utils/typeGuards';
import { generateSnowflakeId, isValidSnowflakeId } from '@/utils/snowflake';
import type { IWsUser } from '@/ws/types';
import type { WebSocket } from 'ws';
import logger from '@/utils/logger';
import type { TransactionManager } from '@/infrastructure/TransactionManager';
import type { IRedisService } from '@/di/interfaces/IRedisService';
import { notifyUser } from '@/services/PushService';
import { EmbedService } from '@/services/EmbedService';
import { assertWsNotMuted } from '@/utils/mute';
import type { IWarningRepository } from '@/di/interfaces/IWarningRepository';
import { assertWsNotWarned } from '@/utils/warning';
import type { IServerAuditLogService } from '@/di/interfaces/IServerAuditLogService';
import { assertSlowModeAllows } from '@/utils/slowMode';
import { extractCustomEmojiIds } from '@/utils/emojiParser';
import { assertNoUnauthorizedExternalEmoji } from '@/utils/emojiOwnership';
import { forEachWithConcurrency } from '@/utils/concurrency';
import { isSystemMessage } from '@/utils/systemMessages';

const MENTION_FANOUT_CONCURRENCY = 16;

/**
 * Controller for handling server/channel message events.
 */
@injectable()
@WsController()
export class ServerController {
    @inject(TYPES.WsServer) private wsServer!: IWsServer;

    public constructor(
        @inject(TYPES.ServerRepository) private serverRepo: IServerRepository,
        @inject(TYPES.UserRepository) private userRepo: IUserRepository,
        @inject(TYPES.MessageRepository)
        private messageRepo: IMessageRepository,
        @inject(TYPES.ServerMemberRepository)
        private serverMemberRepo: IServerMemberRepository,
        @inject(TYPES.ChannelRepository)
        private channelRepo: IChannelRepository,
        @inject(TYPES.ServerChannelReadRepository)
        private serverChannelReadRepo: IServerChannelReadRepository,
        @inject(TYPES.RoleRepository) private roleRepo: IRoleRepository,
        @inject(TYPES.EmojiRepository) private emojiRepo: IEmojiRepository,
        @inject(TYPES.StickerRepository)
        private stickerRepo: IStickerRepository,
        @inject(TYPES.PermissionService)
        private permissionService: PermissionService,
        @inject(TYPES.PingService) private pingService: PingService,
        @inject(TYPES.MuteRepository) private muteRepo: IMuteRepository,
        @inject(TYPES.TransactionManager)
        private transactionManager: TransactionManager,
        @inject(TYPES.RedisService) private redisService: IRedisService,
        @inject(TYPES.EmbedService) private embedService: EmbedService,
        @inject(TYPES.WarningRepository)
        private warningRepo: IWarningRepository,
        @inject(TYPES.ServerAuditLogService)
        private serverAuditLogService: IServerAuditLogService,
    ) {}

    @postConstruct()
    public setupEventListeners() {
        this.wsServer.on('user:offline', (userId: string) => {
            this.cleanupVoicePresence(userId).catch((err) =>
                logger.error(
                    `[ServerController] Failed to clean up voice presence for ${userId}: ${err}`,
                ),
            );
        });
    }

    private async cleanupVoicePresence(userId: string) {
        const redis = this.redisService.getClient();
        const voiceRoom = await redis.get(`user_voice:${userId}`);
        if (voiceRoom !== null && voiceRoom !== '') {
            const parts = voiceRoom.split(':');
            if (parts.length === 2) {
                const [sId, cId] = parts as [string, string];
                if (sId !== '' && cId !== '') {
                    await this._internalLeaveVoice(userId, sId, cId);
                }
            } else if (parts.length === 1) {
                const channelId = parts[0] as string;
                try {
                    const channel = await this.channelRepo.findById(channelId);
                    if (channel) {
                        assertDefined(
                            channel.serverId,
                            ErrorMessages.CHANNEL.NOT_FOUND,
                        );
                        await this._internalLeaveVoice(
                            userId,
                            channel.serverId.toString(),
                            channelId,
                        );
                    } else {
                        await redis.del(`user_voice:${userId}`);
                        await redis.srem(`voice_channel:${channelId}`, userId);
                    }
                } catch {
                    await redis.del(`user_voice:${userId}`);
                }
            }
        }
    }

    private async _internalLeaveVoice(
        userId: string,
        serverId: string,
        channelId: string,
    ) {
        const redis = this.redisService.getClient();

        await Promise.all([
            redis.srem(`voice_channel:${serverId}:${channelId}`, userId),
            redis.hdel(`voice_states:${serverId}:${channelId}`, userId),
            redis.del(`user_voice:${userId}`),
        ]);

        await this.wsServer.broadcastToServerWithPermission(
            serverId,
            {
                type: 'user_left_voice',
                payload: { serverId, channelId, userId },
            },
            {
                type: 'channel',
                targetId: channelId,
                permission: 'viewChannels',
            },
        );

        logger.debug(
            `[ServerController] User ${userId} left voice channel ${channelId} (Server: ${serverId})`,
        );
    }

    private async requireServerMember(
        serverId: string,
        userId: string,
    ): Promise<{
        serverOid: string;
        userOid: string;
    }> {
        const serverOid = serverId;
        const userOid = userId;

        const member = await this.serverMemberRepo.findByServerAndUser(
            serverOid,
            userOid,
        );
        if (!member) {
            throw new ApiError(403, 'Not a member of this server');
        }

        return { serverOid, userOid };
    }

    private async requireAccessibleChannel(
        serverId: string,
        channelId: string,
        userId: string,
        permission: PermissionKey = 'viewChannels',
    ): Promise<{
        serverOid: string;
        userOid: string;
        channelOid: string;
        channel: IChannel;
    }> {
        const { serverOid, userOid } = await this.requireServerMember(
            serverId,
            userId,
        );
        const channelOid = channelId;
        const channel = await this.channelRepo.findByIdAndServer(
            channelOid,
            serverOid,
        );

        if (channel === null) {
            throw new ApiError(404, 'Channel not found');
        }

        if (channel.type === 'link') {
            throw new ApiError(403, 'Cannot join a link channel');
        }

        const allowed = await this.permissionService.hasChannelPermission(
            serverOid,
            userOid,
            channelOid,
            permission,
        );
        if (!allowed) {
            throw new ApiError(
                403,
                `Missing ${permission} permission for this channel`,
            );
        }

        return { serverOid, userOid, channelOid, channel };
    }

    private async requireVoiceAccess(
        serverId: string,
        channelId: string,
        userId: string,
        options: { requireCurrentRoom?: boolean } = {},
    ): Promise<void> {
        const { serverOid, userOid, channelOid, channel } =
            await this.requireAccessibleChannel(serverId, channelId, userId);

        if (channel.type !== 'voice') {
            throw new ApiError(403, 'Channel is not a voice channel');
        }

        const canConnect = await this.permissionService.hasChannelPermission(
            serverOid,
            userOid,
            channelOid,
            'connect',
        );
        if (!canConnect) {
            throw new ApiError(403, 'No permission to join this voice channel');
        }

        if (options.requireCurrentRoom === true) {
            const currentRoom = await this.redisService
                .getClient()
                .get(`user_voice:${userId}`);
            if (currentRoom !== `${serverId}:${channelId}`) {
                throw new ApiError(403, 'Not in this voice channel');
            }
        }
    }

    /**
     * Handles 'join_server' event.
     * Subscribes the socket to server-wide events.
     */
    @Event('join_server')
    @NeedAuth()
    @Validate(JoinServerSchema)
    @RateLimit(10, 1000)
    public async onJoinServer(
        payload: IJoinServerEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<IServerJoinedEvent['payload']> {
        if (authenticatedUser === undefined || ws === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId } = payload;
        const userId = authenticatedUser.userId;

        const serverOid = serverId;
        const userOid = userId;

        const [member, server] = await Promise.all([
            this.serverMemberRepo.findByServerAndUser(serverOid, userOid),
            this.serverRepo.findById(serverOid),
        ]);

        const isOwner =
            server?.ownerId !== undefined &&
            server.ownerId.toString() === userId;

        if (member === null && isOwner === false) {
            throw new ApiError(403, 'Not a member of this server');
        }

        this.wsServer.subscribeToServer(ws, serverId);
        logger.debug(
            `[ServerController] User ${userId} joined server ${serverId}`,
        );

        const redisClient = this.redisService.getClient();
        let cursor = '0';
        const scanMatch = `voice_channel:${serverId}:*`;
        const voiceStates: Record<string, string[]> = {};

        try {
            do {
                const [nextCursor, keys] = await redisClient.scan(
                    cursor,
                    'MATCH',
                    scanMatch,
                    'COUNT',
                    100,
                );
                cursor = nextCursor;

                for (const key of keys) {
                    const parts = key.split(':');
                    if (parts.length === 3) {
                        const [, , channelId] = parts;
                        const members = await redisClient.smembers(key);
                        if (
                            members.length > 0 &&
                            channelId !== undefined &&
                            channelId !== ''
                        ) {
                            const canView =
                                isValidSnowflakeId(channelId) &&
                                (await this.permissionService.hasChannelPermission(
                                    serverOid,
                                    userOid,
                                    channelId,
                                    'viewChannels',
                                ));
                            if (canView) {
                                voiceStates[channelId] = members;
                            }
                        }
                    }
                }
            } while (cursor !== '0');
        } catch (error) {
            logger.error(
                '[ServerController] Failed to fetch voice states for join_server:',
                error,
            );
        }

        return { serverId, voiceStates };
    }

    /**
     * Handles 'leave_server' event.
     * Unsubscribes from server events.
     */
    @Event('leave_server')
    @NeedAuth()
    @Validate(LeaveServerSchema)
    @RateLimit(10, 1000)
    public async onLeaveServer(
        payload: ILeaveServerEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<{ success: boolean }> {
        if (!authenticatedUser || !ws) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId } = payload;
        this.wsServer.unsubscribeFromServer(ws, serverId);
        logger.debug(
            `[ServerController] User ${authenticatedUser.userId} left server ${serverId}`,
        );

        return { success: true };
    }

    /**
     * Handles 'join_channel' event.
     * Subscribes to channel-specific events
     */
    @Event('join_channel')
    @NeedAuth()
    @Validate(JoinChannelSchema)
    @RateLimit(20, 1000)
    public async onJoinChannel(
        payload: IJoinChannelEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<IChannelJoinedEvent['payload']> {
        if (!authenticatedUser || !ws) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId, channelId } = payload;
        const userId = authenticatedUser.userId;

        await this.requireAccessibleChannel(serverId, channelId, userId);

        this.wsServer.subscribeToChannel(ws, channelId);
        logger.debug(
            `[ServerController] User ${userId} joined channel ${channelId}`,
        );

        return { serverId, channelId };
    }

    /**
     * Handles 'leave_channel' event.
     * Unsubscribes from channel events.
     */
    @Event('leave_channel')
    @NeedAuth()
    @Validate(LeaveChannelSchema)
    @RateLimit(20, 1000)
    public async onLeaveChannel(
        payload: ILeaveChannelEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<{ success: boolean }> {
        if (!authenticatedUser || !ws) {
            throw new ApiError(401, 'Authentication required');
        }

        const { channelId } = payload;
        this.wsServer.unsubscribeFromChannel(ws, channelId);
        logger.debug(
            `[ServerController] User ${authenticatedUser.userId} left channel ${channelId}`,
        );

        return { success: true };
    }

    @Event('join_voice')
    @NeedAuth()
    @Validate(JoinVoiceSchema)
    @RateLimit(5, 1000)
    public async onJoinVoice(
        payload: IJoinVoiceEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<IJoinVoiceEvent['response']> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId, channelId } = payload;
        const userId = authenticatedUser.userId;

        await assertWsNotWarned(
            this.warningRepo,
            userId,
            'join voice channels',
        );

        await this.requireVoiceAccess(serverId, channelId, userId);

        const redis = this.redisService.getClient();
        const ttl = 86400; // 24 hours

        const voiceKey = `voice_channel:${serverId}:${channelId}`;
        const userVoiceKey = `user_voice:${userId}`;

        // ensure user leaves any previous voice channel before joining a new one.
        const existingVoiceRoom = await redis.get(userVoiceKey);
        if (
            existingVoiceRoom !== null &&
            existingVoiceRoom !== '' &&
            existingVoiceRoom !== `${serverId}:${channelId}`
        ) {
            const [oldServerId, oldChannelId] = existingVoiceRoom.split(':');
            if (
                oldServerId !== undefined &&
                oldServerId !== '' &&
                oldChannelId !== undefined &&
                oldChannelId !== ''
            ) {
                await this._internalLeaveVoice(
                    userId,
                    oldServerId,
                    oldChannelId,
                );
            }
        }

        await redis.sadd(voiceKey, userId);
        await redis.expire(voiceKey, ttl);

        await redis.set(userVoiceKey, `${serverId}:${channelId}`, 'EX', ttl);

        logger.debug(
            `[ServerController] User ${userId} joined voice ${channelId}`,
        );

        const broadcastPayload: IUserJoinedVoiceEvent['payload'] = {
            serverId,
            channelId,
            userId,
        };

        await this.wsServer.broadcastToServerWithPermission(
            serverId,
            {
                type: 'user_joined_voice',
                payload: broadcastPayload,
            },
            {
                type: 'channel',
                targetId: channelId,
                permission: 'viewChannels',
            },
        );

        const hkey = `voice_states:${serverId}:${channelId}`;
        const participants = await redis.smembers(voiceKey);
        const voiceStates = await redis.hgetall(hkey);
        const parsedStates: Record<
            string,
            { isMuted: boolean; isDeafened: boolean }
        > = {};
        for (const [uid, state] of Object.entries(voiceStates)) {
            try {
                parsedStates[uid] = JSON.parse(state);
            } catch (err) {
                logger.error(
                    `[ServerController] Failed to parse voice state for ${uid}: ${err}`,
                );
            }
        }

        return {
            success: true,
            serverId,
            channelId,
            participants,
            voiceStates: parsedStates,
        };
    }

    /**
     * Handles 'leave_voice' event.
     * Stops tracking user in a voice channel globally.
     */
    @Event('leave_voice')
    @NeedAuth()
    @Validate(LeaveVoiceSchema)
    @RateLimit(5, 1000)
    public async onLeaveVoice(
        payload: ILeaveVoiceEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<{ success: boolean }> {
        if (authenticatedUser === undefined) {
            return { success: false };
        }

        const { serverId, channelId } = payload;
        const userId = authenticatedUser.userId;

        await this.requireVoiceAccess(serverId, channelId, userId, {
            requireCurrentRoom: true,
        });

        await this._internalLeaveVoice(userId, serverId, channelId);

        return { success: true };
    }

    @Event('update_voice_state')
    @NeedAuth()
    @Validate(UpdateVoiceStateSchema)
    @RateLimit(5, 1000)
    public async onUpdateVoiceState(
        payload: IUpdateVoiceStateEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<{ success: boolean }> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId, channelId, isMuted, isDeafened } = payload;
        const userId = authenticatedUser.userId;

        await this.requireVoiceAccess(serverId, channelId, userId, {
            requireCurrentRoom: true,
        });

        const redis = this.redisService.getClient();
        const hkey = `voice_states:${serverId}:${channelId}`;
        const ttl = 86400; // 24 hours

        await redis.hset(hkey, userId, JSON.stringify({ isMuted, isDeafened }));
        await redis.expire(hkey, ttl);

        const broadcastPayload: IVoiceStateUpdatedEvent['payload'] = {
            serverId,
            channelId,
            userId,
            isMuted,
            isDeafened,
        };

        await this.wsServer.broadcastToServerWithPermission(
            serverId,
            {
                type: 'voice_state_updated',
                payload: broadcastPayload,
            },
            {
                type: 'channel',
                targetId: channelId,
                permission: 'viewChannels',
            },
        );

        return { success: true };
    }

    /**
     * Handles 'send_message_server' event.
     */
    @Event('send_message_server')
    @NeedAuth()
    @Validate(SendMessageServerSchema)
    @RateLimit(10, 1000) // 10 messages per second
    @Dedup()
    public async onSendMessageServer(
        payload: ISendMessageServerEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<IMessageServerSentEvent['payload']> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const {
            serverId,
            channelId,
            text,
            replyToId,
            stickerId,
            poll,
            attachments,
            noEmbeds,
            noEmbedsUrls,
        } = payload;
        const userId = authenticatedUser.userId;

        await assertWsNotMuted(this.muteRepo, userId, 'send messages');
        await assertWsNotWarned(this.warningRepo, userId, 'send messages');

        const member = await this.serverMemberRepo.findByServerAndUser(
            serverId,
            userId,
        );
        if (!member) {
            throw new ApiError(403, 'Not a member of this server');
        }

        const channel = await this.channelRepo.findById(channelId);
        if (channel?.type === 'link') {
            throw new ApiError(403, 'Cannot send messages to a link channel');
        }

        const canSend = await this.permissionService.hasChannelPermission(
            serverId,
            userId,
            channelId,
            'sendMessages',
        );
        if (canSend === false) {
            throw new ApiError(
                403,
                'No permission to send messages in this channel',
            );
        }

        if (channel !== null && (channel.slowMode ?? 0) > 0) {
            const hasBypass = await this.permissionService.hasChannelPermission(
                serverId,
                userId,
                channelId,
                'bypassSlowmode',
            );

            if (!hasBypass) {
                await assertSlowModeAllows(
                    this.redisService,
                    this.messageRepo,
                    channelId,
                    userId,
                    (channel.slowMode ?? 0) * 1000,
                );
            }
        }

        const {
            userIds: mentionedUserIds,
            roleIds: mentionedRoleIds,
            everyone: mentionedEveryone,
        } = this.parseMentions(text ?? '');

        if (mentionedEveryone) {
            const canPingEveryone = await this.permissionService.hasPermission(
                serverId,
                userId,
                'pingRolesAndEveryone',
            );
            if (!canPingEveryone) {
                throw new ApiError(403, 'No permission to ping @everyone');
            }
        }

        if (mentionedRoleIds.length > 0) {
            const canPingRoles = await this.permissionService.hasPermission(
                serverId,
                userId,
                'pingRolesAndEveryone',
            );
            if (!canPingRoles) {
                throw new ApiError(403, 'No permission to ping roles');
            }
        }

        if (replyToId !== undefined && replyToId !== '') {
            const repliedToMessage = await this.messageRepo.findById(replyToId);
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

        await assertNoUnauthorizedExternalEmoji({
            permissionService: this.permissionService,
            emojiRepo: this.emojiRepo,
            stickerRepo: this.stickerRepo,
            serverId,
            userId,
            channelId,
            emojiIds: extractCustomEmojiIds(text ?? ''),
            stickerId,
            error: new ApiError(
                403,
                ErrorMessages.CHANNEL.NO_PERMISSION_EXTERNAL_EMOJI,
            ),
        });

        const created = await this.transactionManager.runInTransaction(
            async (session) => {
                const msg = await this.messageRepo.create(
                    {
                        serverId: serverId,
                        channelId: channelId,
                        senderId: userId,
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
                        poll:
                            poll !== undefined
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
                    `[ServerController] Server message sent in channel ${channelId} by ${userId}`,
                );

                await this.channelRepo.updateLastMessageAt(
                    channelId,
                    undefined,
                    session,
                );
                await this.serverChannelReadRepo.upsert(
                    serverId,
                    channelId,
                    userId,
                    session,
                );

                return msg;
            },
        );
        assertDefined(created.createdAt, ErrorMessages.MESSAGE.NOT_FOUND);

        const redis = this.redisService.getClient();
        await redis.setex(
            `channel_latest:${channelId}`,
            3600 * 24 * 7,
            Date.now().toString(),
        );

        const broadcastPayload: IMessageServerEvent['payload'] = {
            messageId: created.snowflakeId,
            id: created.snowflakeId,
            serverId,
            channelId,
            senderId: userId,
            senderIsBot: authenticatedUser.isBot,
            senderUsername: authenticatedUser.username,
            text: created.text,
            createdAt: created.createdAt.toISOString(),
            replyToId: created.replyToId?.toString(),
            repliedTo: undefined,
            isEdited: false,
            isPinned: false,
            isSticky: false,
            isWebhook: false,
            embeds: created.embeds || [],
            components: created.components || [],
            attachments: created.attachments || [],
            reactions: [],
            interaction: null,
            stickerId: created.stickerId?.toString() ?? null,
            poll: created.poll ?? null,
            noEmbeds: created.noEmbeds,
        };

        this.wsServer.broadcastToChannel(
            channelId,
            {
                type: 'message_server',
                payload: broadcastPayload,
            },
            undefined,
            ws,
        );

        await this.wsServer.broadcastToServerWithPermission(
            serverId,
            {
                type: 'message_server',
                payload: broadcastPayload,
            },
            {
                type: 'channel',
                targetId: channelId,
                permission: 'viewChannels',
            },
            undefined,
            ws,
            { onlyBots: true },
        );

        this.handleMentions(
            serverId,
            channelId,
            userId,
            authenticatedUser.username,
            mentionedUserIds,
            mentionedRoleIds,
            mentionedEveryone,
            broadcastPayload,
        ).catch((err) =>
            logger.error(
                `[ServerController] Failed to handle mentions: ${err.message}`,
            ),
        );

        await this.wsServer.broadcastToServerWithPermission(
            serverId,
            {
                type: 'channel_unread_updated',
                payload: {
                    serverId,
                    channelId,
                    lastMessageAt: created.createdAt.toISOString(),
                    senderId: userId,
                },
            },
            {
                type: 'channel',
                targetId: channelId,
                permission: 'viewChannels',
            },
            undefined,
            ws,
            { excludeBots: true },
        );

        // notify all server members with view permission.
        const members = await this.serverMemberRepo.findByServerId(serverId);
        const serverUnreadEvent: IServerUnreadUpdatedEvent = {
            type: 'server_unread_updated',
            payload: { serverId, hasUnread: true },
        };
        if (channel !== null) {
            for (const m of members) {
                const targetUserId = m.userId.toString();
                if (targetUserId === userId) continue;
                try {
                    const canView =
                        (
                            await resolveChannelVisibility(
                                this.permissionService,
                                serverId,
                                targetUserId,
                                [channel],
                            )
                        ).get(channel.snowflakeId) === true;
                    if (canView) {
                        this.wsServer.broadcastToUser(
                            targetUserId,
                            serverUnreadEvent,
                            undefined,
                            undefined,
                            { excludeBots: true },
                        );
                    }
                } catch (err) {
                    logger.debug(
                        `[ServerController] Skip server_unread for user ${targetUserId}: ${(err as Error).message}`,
                    );
                }
            }
        }

        let slowModeNextMessageAllowedAt: string | null = null;
        if (channel !== null && (channel.slowMode ?? 0) > 0) {
            const lastSentAt =
                created.createdAt instanceof Date
                    ? created.createdAt
                    : new Date(created.createdAt);
            slowModeNextMessageAllowedAt = new Date(
                lastSentAt.getTime() + (channel.slowMode ?? 0) * 1000,
            ).toISOString();
        }

        if (created.text && created.text.includes('http')) {
            Promise.resolve()
                .then(() => this.embedService.processServerMessage(created))
                .catch((err) =>
                    logger.error(
                        `[ServerController] Failed to process embeds: ${err}`,
                    ),
                );
        }

        return {
            messageId: created.snowflakeId,
            id: created.snowflakeId,
            serverId,
            channelId,
            senderId: userId,
            senderUsername: authenticatedUser.username,
            text: created.text,
            createdAt: created.createdAt.toISOString(),
            replyToId: created.replyToId?.toString(),
            isEdited: false,
            isPinned: false,
            isSticky: false,
            isWebhook: false,
            slowModeNextMessageAllowedAt,
            embeds: created.embeds || [],
            components: created.components || [],
            attachments: created.attachments || [],
            reactions: [],
            interaction: null,
            stickerId: created.stickerId?.toString() ?? null,
            poll: created.poll ?? null,
            senderIsBot: authenticatedUser.isBot,
            noEmbeds: created.noEmbeds,
        };
    }

    /**
     * Handles 'edit_message_server' event.
     * Edits an existing server message.
     */
    @Event('edit_message_server')
    @NeedAuth()
    @Validate(EditMessageServerSchema)
    @RateLimit(5, 1000)
    public async onEditMessageServer(
        payload: IEditMessageServerEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<IMessageServerEditedEvent['payload']> {
        if (authenticatedUser === undefined) {
            throw new ApiError(401, 'Authentication required');
        }

        const { messageId, text } = payload;
        const userId = authenticatedUser.userId;

        await assertWsNotMuted(this.muteRepo, userId, 'edit messages');
        await assertWsNotWarned(this.warningRepo, userId, 'edit messages');

        const message = await this.messageRepo.findById(messageId);

        if (message === null) {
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
        assertDefined(message.serverId, 'Message not found');

        const member = await this.serverMemberRepo.findByServerAndUser(
            message.serverId,
            userId,
        );
        const serverObj = await this.serverRepo.findById(message.serverId);
        const isOwner =
            serverObj !== null && serverObj.ownerId.toString() === userId;

        if (
            isOwner === false &&
            member !== null &&
            member.communicationDisabledUntil !== undefined &&
            new Date(member.communicationDisabledUntil) > new Date()
        ) {
            throw new ApiError(
                403,
                'You cannot edit messages while timed out.',
            );
        }

        await assertNoUnauthorizedExternalEmoji({
            permissionService: this.permissionService,
            emojiRepo: this.emojiRepo,
            stickerRepo: this.stickerRepo,
            serverId: message.serverId.toString(),
            userId,
            channelId: message.channelId.toString(),
            emojiIds: extractCustomEmojiIds(text),
            error: new ApiError(
                403,
                ErrorMessages.CHANNEL.NO_PERMISSION_EXTERNAL_EMOJI,
            ),
        });

        const previousText = message.text;
        const updated = await this.messageRepo.updateMessage(messageId, {
            text,
            editedAt: new Date(),
            isEdited: true,
        });
        if (!updated) {
            throw new ApiError(500, 'Failed to update message');
        }

        logger.info(
            `[ServerController] Server message ${messageId} edited by ${userId}`,
        );

        const broadcastPayload: IMessageServerEditedEvent['payload'] = {
            messageId,
            serverId: message.serverId.toString(),
            channelId: message.channelId.toString(),
            text: updated.text,
            editedAt:
                updated.editedAt?.toISOString() ?? new Date().toISOString(),
            isEdited: true,
            attachments: updated.attachments || [],
        };

        this.wsServer.broadcastToChannel(
            message.channelId.toString(),
            {
                type: 'message_server_edited',
                payload: broadcastPayload,
            },
            undefined,
            ws,
        );

        await this.wsServer.broadcastToServerWithPermission(
            message.serverId.toString(),
            {
                type: 'message_server_edited',
                payload: broadcastPayload,
            },
            {
                type: 'channel',
                targetId: message.channelId.toString(),
                permission: 'viewChannels',
            },
            undefined,
            ws,
            { onlyBots: true },
        );

        const channelObj = await this.channelRepo.findById(message.channelId);

        await this.serverAuditLogService.createAndBroadcast({
            serverId: message.serverId,
            actorId: userId,
            actionType: 'edit_message',
            targetId: message.snowflakeId,
            targetType: 'message',
            targetUserId: message.senderId,
            changes: [
                {
                    field: 'text',
                    before: previousText,
                    after: text,
                },
            ],
            metadata: {
                channelId: message.channelId.toString(),
                channelName: channelObj ? channelObj.name : 'Unknown Channel',
            },
        });

        if (updated.text && updated.text.includes('http')) {
            Promise.resolve()
                .then(() => this.embedService.processServerMessage(updated))
                .catch((err) =>
                    logger.error(
                        `[ServerController] Failed to process embeds: ${err}`,
                    ),
                );
        }

        return broadcastPayload;
    }

    /**
     * Handles 'delete_message_server' event.
     * Deletes a server message.
     */
    @Event('delete_message_server')
    @NeedAuth()
    @Validate(DeleteMessageServerSchema)
    @RateLimit(5, 1000)
    public async onDeleteMessageServer(
        payload: IDeleteMessageServerEvent['payload'],
        authenticatedUser?: IWsUser,
        ws?: WebSocket,
    ): Promise<{ success: boolean }> {
        if (!authenticatedUser) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId, messageId } = payload;
        const userId = authenticatedUser.userId;

        const message = await this.messageRepo.findById(messageId);

        if (message === null) {
            throw new ApiError(404, 'Message not found');
        }

        const isAuthor =
            !isSystemMessage(message) && message.senderId.toString() === userId;
        const canManage = await this.permissionService.hasChannelPermission(
            serverId,
            userId,
            message.channelId,
            'manageMessages',
        );
        const canDeleteOthers =
            await this.permissionService.hasChannelPermission(
                serverId,
                userId,
                message.channelId,
                'deleteMessagesOfOthers',
            );

        if (!isAuthor && !canManage && !canDeleteOthers) {
            throw new ApiError(403, 'No permission to delete this message');
        }
        assertDefined(message.serverId, 'Message not found');

        const member = await this.serverMemberRepo.findByServerAndUser(
            message.serverId,
            userId,
        );
        const serverObj = await this.serverRepo.findById(message.serverId);
        const isOwner =
            serverObj !== null && serverObj.ownerId.toString() === userId;

        if (
            isOwner === false &&
            member !== null &&
            member.communicationDisabledUntil !== undefined &&
            new Date(member.communicationDisabledUntil) > new Date()
        ) {
            throw new ApiError(
                403,
                'You cannot delete messages while timed out.',
            );
        }

        const channelObj = await this.channelRepo.findById(message.channelId);

        await this.messageRepo.softDelete(messageId);

        logger.info(
            `[ServerController] Server message ${messageId} deleted by ${userId}`,
        );

        await this.wsServer.broadcastToServerWithPermission(
            message.serverId,
            {
                type: 'message_server_deleted',
                payload: {
                    messageId,
                    serverId: message.serverId,
                    channelId: message.channelId.toString(),
                    hard: true,
                },
            },
            {
                type: 'channel',
                targetId: message.channelId.toString(),
                permission: 'seeDeletedMessages',
                negate: true,
            },
            undefined,
            ws,
        );

        await this.wsServer.broadcastToServerWithPermission(
            message.serverId,
            {
                type: 'message_server_deleted',
                payload: {
                    messageId,
                    serverId: message.serverId,
                    channelId: message.channelId.toString(),
                    hard: false,
                },
            },
            {
                type: 'channel',
                targetId: message.channelId.toString(),
                permission: 'seeDeletedMessages',
                negate: false,
            },
            undefined,
            ws,
        );

        await this.wsServer.broadcastToServerWithPermission(
            message.serverId,
            {
                type: 'message_server_deleted',
                payload: {
                    messageId,
                    serverId: message.serverId,
                    channelId: message.channelId.toString(),
                    hard: true,
                },
            },
            {
                type: 'channel',
                targetId: message.channelId.toString(),
                permission: 'viewChannels',
            },
            undefined,
            ws,
            { onlyBots: true },
        );

        await this.serverAuditLogService.createAndBroadcast({
            serverId: message.serverId,
            actorId: userId,
            actionType: 'delete_message',
            targetId: message.snowflakeId,
            targetType: 'message',
            targetUserId: message.senderId,
            metadata: {
                channelId: message.channelId.toString(),
                channelName: channelObj ? channelObj.name : 'Unknown Channel',
                messageText: message.text,
            },
        });

        return { success: true };
    }

    /**
     * Handles 'mark_channel_read' event.
     * Marks a channel as read for the user.
     */
    @Event('mark_channel_read')
    @NeedAuth()
    @Validate(MarkChannelReadSchema)
    @RateLimit(5, 1000)
    public async onMarkChannelRead(
        payload: IMarkChannelReadEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<{ success: boolean }> {
        if (!authenticatedUser) {
            throw new ApiError(401, 'Authentication required');
        }

        const { serverId, channelId } = payload;
        const userId = authenticatedUser.userId;

        const member = await this.serverMemberRepo.findByServerAndUser(
            serverId,
            userId,
        );
        if (!member) {
            throw new ApiError(403, 'Not a member of this server');
        }

        const redis = this.redisService.getClient();
        const userReadKey = `channel_read_ts:${userId}:${channelId}`;

        const updatedRead = await this.serverChannelReadRepo.upsert(
            serverId,
            channelId,
            userId,
        );

        await redis.setex(userReadKey, 3600 * 24 * 7, Date.now().toString());

        logger.debug(
            `[ServerController] User ${userId} marked channel ${channelId} as read`,
        );

        const unreadPayload: IChannelUnreadUpdatedEvent['payload'] = {
            serverId,
            channelId,
            lastMessageAt: null,
            senderId: userId,
            lastReadAt: updatedRead.lastReadAt.toISOString(),
        };

        this.wsServer.broadcastToUser(userId, {
            type: 'channel_unread_updated',
            payload: unreadPayload,
        });

        // notify whether server still has unread channels for this user.
        const channels = await this.channelRepo.findByServerIds([serverId]);
        const reads = await this.serverChannelReadRepo.findByUserId(userId);
        const readMap = new Map(
            reads.map((r) => [r.channelId.toString(), r.lastReadAt]),
        );
        const visibility = await resolveChannelVisibility(
            this.permissionService,
            serverId,
            userId,
            channels,
        );
        const hasUnread = channels.some((ch) =>
            isChannelUnread(
                ch,
                readMap.get(ch.snowflakeId),
                visibility.get(ch.snowflakeId) === true,
            ),
        );
        this.wsServer.broadcastToUser(userId, {
            type: 'server_unread_updated',
            payload: { serverId, hasUnread },
        });

        return { success: true };
    }

    /**
     * Handles 'typing_server' event.
     * Broadcasts typing indicator to the channel.
     */
    @Event('typing_server')
    @NeedAuth()
    @Validate(TypingServerSchema)
    @RateLimit(100, 1000) // 100 typing events per second
    public async onTypingServer(
        payload: ITypingServerEvent['payload'],
        authenticatedUser?: IWsUser,
    ): Promise<void> {
        if (!authenticatedUser) {
            return;
        }

        const { serverId, channelId } = payload;
        const userId = authenticatedUser.userId;
        await assertWsNotMuted(this.muteRepo, userId, 'send typing indicators');
        await assertWsNotWarned(
            this.warningRepo,
            userId,
            'send typing indicators',
        );

        const canSend = await this.permissionService.hasChannelPermission(
            serverId,
            userId,
            channelId,
            'sendMessages',
        );
        if (canSend !== true) {
            return;
        }

        const TYPING_TTL_SECONDS = 10;
        const expiresAt = new Date(
            Date.now() + TYPING_TTL_SECONDS * 1000,
        ).toISOString();
        const redisKey = `typing:channel:${channelId}:${userId}`;
        const redisValue = JSON.stringify({
            username: authenticatedUser.username,
            expiresAt,
        });

        const redis = this.redisService.getClient();
        redis
            .setex(redisKey, TYPING_TTL_SECONDS, redisValue)
            .catch((err: unknown) => {
                logger.warn(
                    `[ServerController] Failed to cache typing indicator: ${(err as Error).message}`,
                );
            });

        const typingPayload: ITypingServerBroadcastEvent['payload'] = {
            channelId,
            senderId: userId,
            senderUsername: authenticatedUser.username,
        };

        this.wsServer.broadcastToChannel(channelId, {
            type: 'typing_server',
            payload: typingPayload,
        });
    }

    // ========================================================================
    // Helper Methods
    // ========================================================================

    /**
     * Parses mentions from message text.
     * Format: <userid:'userId'>, <roleid:'roleId'>, <everyone>
     */
    private parseMentions(text: string): {
        userIds: string[];
        roleIds: string[];
        everyone: boolean;
    } {
        const userIds: string[] = [];
        const roleIds: string[] = [];
        let everyone = false;

        const MAX_USER_MENTIONS = 50;
        const MAX_ROLE_MENTIONS = 10;

        // Parse user mentions: <userid:'userId'>
        const userMentionRegex = /<userid:'([^']+)'>/g;
        let match;
        while ((match = userMentionRegex.exec(text)) !== null) {
            if (match[1] !== undefined) {
                if (isValidSnowflakeId(match[1])) {
                    userIds.push(match[1]);
                    if (userIds.length >= MAX_USER_MENTIONS) {
                        break;
                    }
                }
            }
        }

        // Parse role mentions: <roleid:'roleId'>
        const roleMentionRegex = /<roleid:'([^']+)'>/g;
        while ((match = roleMentionRegex.exec(text)) !== null) {
            if (match[1] !== undefined) {
                if (isValidSnowflakeId(match[1])) {
                    roleIds.push(match[1]);
                    if (roleIds.length >= MAX_ROLE_MENTIONS) {
                        break;
                    }
                }
            }
        }

        // Parse @everyone mention: <everyone>
        const everyoneRegex = /<everyone>/g;
        if (everyoneRegex.test(text)) {
            everyone = true;
        }

        return { userIds, roleIds, everyone };
    }

    /**
     * Handles mention notifications.
     * Resolves role members, stores pings, and broadcasts to online users.
     */
    private async handleMentions(
        serverId: string,
        channelId: string,
        senderId: string,
        senderUsername: string,
        mentionedUserIds: string[],
        mentionedRoleIds: string[],
        mentionedEveryone: boolean,
        message: IMessageServer,
    ): Promise<void> {
        const allMentionedUserIds = new Set<string>();

        // Add direct user mentions
        for (const userId of mentionedUserIds) {
            if (userId !== senderId) {
                allMentionedUserIds.add(userId);
            }
        }

        const allMembers =
            mentionedRoleIds.length > 0 || mentionedEveryone
                ? await this.serverMemberRepo.findByServerId(serverId)
                : [];

        // Resolve role members
        if (mentionedRoleIds.length > 0) {
            for (const roleId of mentionedRoleIds) {
                const membersWithRole = allMembers.filter((m) =>
                    m.roles.some((r) => r.toString() === roleId),
                );
                membersWithRole.forEach((m) => {
                    if (m.userId.toString() !== senderId) {
                        allMentionedUserIds.add(m.userId.toString());
                    }
                });
            }
        }

        // Resolve @everyone members
        if (mentionedEveryone) {
            allMembers.forEach((m) => {
                if (m.userId.toString() !== senderId) {
                    allMentionedUserIds.add(m.userId.toString());
                }
            });
        }

        const channel = await this.channelRepo.findById(channelId);
        const channelName = channel ? channel.name : 'Unknown';

        await forEachWithConcurrency(
            [...allMentionedUserIds],
            MENTION_FANOUT_CONCURRENCY,
            async (mentionedUserId) => {
                try {
                    const mentionedUser =
                        await this.userRepo.findById(mentionedUserId);
                    if (!mentionedUser || mentionedUser.username === undefined)
                        return;

                    // Check if mentioned user is a member
                    const mentionedMember =
                        await this.serverMemberRepo.findByServerAndUser(
                            serverId,
                            mentionedUserId,
                        );
                    if (!mentionedMember) return;

                    const canViewChannel =
                        await this.permissionService.hasChannelPermission(
                            serverId,
                            mentionedUserId,
                            channelId,
                            'viewChannels',
                        );
                    if (canViewChannel !== true) return;

                    if (message.messageId === '') return;

                    // Store ping for ALL users (online and offline)
                    const pingData = {
                        type: 'mention' as const,
                        sender: senderUsername,
                        senderId,
                        serverId,
                        channelId,
                        message: {
                            messageId: message.messageId,
                            text: message.text,
                            createdAt: message.createdAt,
                        },
                    };

                    const ping = await this.pingService.addPing(
                        mentionedUserId,
                        pingData,
                    );

                    // Emit socket event only for online users
                    if (await this.wsServer.isUserOnline(mentionedUserId)) {
                        const mentionPayload: IMentionEvent['payload'] = {
                            type: 'mention',
                            sender: senderUsername,
                            senderId,
                            serverId,
                            channelId,
                            pingId:
                                ping.id === 'temporary' ? undefined : ping.id,
                            message,
                        };

                        this.wsServer.broadcastToUser(mentionedUserId, {
                            type: 'mention',
                            payload: mentionPayload,
                        });
                    }

                    await notifyUser(mentionedUserId, 'mention', {
                        type: 'mention',
                        senderName: senderUsername,
                        serverId,
                        channelId,
                        channelName,
                        preview: message.text,
                    }).catch((err) =>
                        logger.error(
                            `[ServerController] Failed to push notify: ${err}`,
                        ),
                    );
                } catch (err) {
                    logger.error(
                        `[ServerController] Failed to deliver mention to ${mentionedUserId}: ${(err as Error).message}`,
                    );
                }
            },
        );
    }
}
