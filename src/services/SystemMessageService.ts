import { Inject, Injectable } from '@nestjs/common';
import { TYPES } from '@/di/types';
import type {
    IMessage,
    IMessageRepository,
} from '@/di/interfaces/IMessageRepository';
import type { IChannelRepository } from '@/di/interfaces/IChannelRepository';
import type { IServerRepository } from '@/di/interfaces/IServerRepository';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { IBadgeRepository } from '@/di/interfaces/IBadgeRepository';
import type { ILogger } from '@/di/interfaces/ILogger';
import type { IWsServer } from '@/ws/interfaces/IWsServer';
import type {
    IChannelUnreadUpdatedEvent,
    IMessageDmEvent,
    IMessageServerEvent,
} from '@/ws/protocol/events/messages';
import { ChannelService } from '@/services/ChannelService';
import { SPECIAL_BADGES } from '@/config/env';
import {
    pickSystemMessageVariant,
    type SystemMessageType,
} from '@/utils/systemMessages';

@Injectable()
export class SystemMessageService {
    public constructor(
        @Inject(TYPES.MessageRepository)
        private messageRepo: IMessageRepository,
        @Inject(TYPES.ChannelRepository)
        private channelRepo: IChannelRepository,
        @Inject(TYPES.ServerRepository)
        private serverRepo: IServerRepository,
        @Inject(TYPES.UserRepository)
        private userRepo: IUserRepository,
        @Inject(TYPES.WsServer)
        private wsServer: IWsServer,
        @Inject(TYPES.Logger)
        private logger: ILogger,
        @Inject(TYPES.ChannelService)
        private channelService: ChannelService,
        @Inject(TYPES.BadgeRepository)
        private badgeRepo: IBadgeRepository,
    ) {}

    public async announcePin(data: {
        serverId: string;
        channelId: string;
        actorId: string;
        pinnedMessageId: string;
    }): Promise<IMessage> {
        return await this.sendToServerChannel({
            serverId: data.serverId,
            channelId: data.channelId,
            type: 'message_pinned',
            actorId: data.actorId,
            referencedMessageId: data.pinnedMessageId,
        });
    }

    // No unread or push: friend_added already notifies both sides.
    public async announceFriendAccepted(
        accepterId: string,
        requesterId: string,
    ): Promise<IMessage> {
        const channel = await this.channelService.getOrCreateDmChannel(
            accepterId,
            requesterId,
        );
        const variant = pickSystemMessageVariant('friend_accepted');
        const message = await this.messageRepo.create({
            senderId: accepterId,
            receiverId: requesterId,
            channelId: channel.snowflakeId,
            type: 'friend_accepted',
            variant,
            text: '',
        });

        const [accepter, requester] = await Promise.all([
            this.userRepo.findById(accepterId),
            this.userRepo.findById(requesterId),
        ]);

        const event: IMessageDmEvent = {
            type: 'message_dm',
            payload: {
                messageId: message.snowflakeId,
                id: message.snowflakeId,
                channelId: channel.snowflakeId,
                senderId: accepterId,
                senderUsername: accepter?.username ?? 'Unknown',
                receiverId: requesterId,
                receiverUsername: requester?.username ?? 'Unknown',
                type: 'friend_accepted',
                variant,
                text: '',
                createdAt: (message.createdAt ?? new Date()).toISOString(),
                isEdited: false,
                isPinned: false,
                isSticky: false,
                isWebhook: false,
                stickerId: null,
                poll: null,
                embeds: [],
                components: [],
                attachments: [],
                reactions: [],
                interaction: null,
                senderIsBot: accepter?.isBot ?? false,
            },
        };
        this.wsServer.broadcastToUser(accepterId, event);
        this.wsServer.broadcastToUser(requesterId, event);

        return message;
    }

    public async announceMemberJoin(
        serverId: string,
        userId: string,
    ): Promise<IMessage | null> {
        return await this.announceInSystemChannel(
            serverId,
            userId,
            'member_join',
        );
    }

    public async announceMemberLeave(
        serverId: string,
        userId: string,
    ): Promise<IMessage | null> {
        // Bot joins aren't announced, so neither are their leaves.
        const user = await this.userRepo.findById(userId);
        if (user?.isBot === true) return null;

        return await this.announceInSystemChannel(
            serverId,
            userId,
            'member_leave',
        );
    }

    private async announceInSystemChannel(
        serverId: string,
        userId: string,
        type: 'member_join' | 'member_leave',
    ): Promise<IMessage | null> {
        const server = await this.serverRepo.findById(serverId);
        const enabled =
            type === 'member_join'
                ? server?.joinMessagesEnabled
                : server?.leaveMessagesEnabled;
        if (
            server === null ||
            enabled === false ||
            server.systemChannelId === undefined ||
            server.systemChannelId === null
        ) {
            return null;
        }

        // The system channel may have been deleted or retyped since.
        const channel = await this.channelRepo.findByIdAndServer(
            server.systemChannelId,
            serverId,
        );
        if (channel === null || channel.type !== 'text') return null;

        return await this.sendToServerChannel({
            serverId,
            channelId: channel.snowflakeId,
            type,
            actorId: userId,
        });
    }

    public async sendToServerChannel(data: {
        serverId: string;
        channelId: string;
        type: SystemMessageType;
        actorId: string;
        referencedMessageId?: string;
    }): Promise<IMessage> {
        const { serverId, channelId, type, actorId, referencedMessageId } =
            data;
        const actor = await this.userRepo.findById(actorId);
        const specialUser =
            type === 'member_join' &&
            (await this.hasSpecialBadge(actor?.badges ?? []));
        const variant = pickSystemMessageVariant(type);
        const message = await this.messageRepo.create({
            serverId,
            channelId,
            senderId: actorId,
            type,
            variant,
            ...(specialUser ? { specialUser } : {}),
            text: '',
            ...(referencedMessageId === undefined
                ? {}
                : { referencedMessageId }),
        });

        await this.channelRepo.updateLastMessageAt(channelId);

        const createdAt = (message.createdAt ?? new Date()).toISOString();

        const messagePayload: IMessageServerEvent = {
            type: 'message_server',
            payload: {
                messageId: message.snowflakeId,
                id: message.snowflakeId,
                serverId,
                channelId,
                senderId: actorId,
                senderIsBot: actor?.isBot ?? false,
                senderUsername: actor?.username ?? 'Unknown',
                type,
                variant,
                ...(specialUser ? { specialUser } : {}),
                ...(referencedMessageId === undefined
                    ? {}
                    : { referencedMessageId }),
                text: '',
                createdAt,
                isEdited: false,
                isPinned: false,
                isSticky: false,
                isWebhook: false,
                embeds: [],
                components: [],
                attachments: [],
                reactions: [],
                interaction: null,
                stickerId: null,
                poll: null,
            },
        };
        this.wsServer.broadcastToChannel(channelId, messagePayload);
        await this.wsServer.broadcastToServerWithPermission(
            serverId,
            messagePayload,
            {
                type: 'channel',
                targetId: channelId,
                permission: 'viewChannels',
            },
            undefined,
            undefined,
            { onlyBots: true },
        );

        const unreadPayload: IChannelUnreadUpdatedEvent = {
            type: 'channel_unread_updated',
            payload: {
                serverId,
                channelId,
                lastMessageAt: createdAt,
                senderId: actorId,
            },
        };
        this.wsServer.broadcastToServer(
            serverId,
            unreadPayload,
            undefined,
            undefined,
            { excludeBots: true },
        );

        this.logger.debug(
            `[SystemMessageService] ${type} sent to channel ${channelId}`,
        );

        return message;
    }

    // Users store badge names while SPECIAL_BADGES may list snowflakes.
    private async hasSpecialBadge(userBadges: string[]): Promise<boolean> {
        if (userBadges.length === 0 || SPECIAL_BADGES.length === 0) {
            return false;
        }
        const special =
            await this.badgeRepo.findByIdsOrSnowflakes(SPECIAL_BADGES);
        return special.some((badge) => userBadges.includes(badge.id));
    }
}
