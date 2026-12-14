import {
    Controller,
    Get,
    Patch,
    Delete,
    Body,
    Query,
    Param,
    UseGuards,
    Inject,
    NotFoundException,
    ForbiddenException,
    InternalServerErrorException,
    Post,
} from '@nestjs/common';
import {
    ApiTags,
    ApiOperation,
    ApiResponse,
    ApiOkResponse,
    ApiBearerAuth,
    ApiQuery,
} from '@nestjs/swagger';
import {
    UnreadCountsResponseDTO,
    DmMessageListResponseDTO,
    DmMessageResponseDTO,
    DmMessageDeleteResponseDTO,
    DmPollVoteResponseDTO,
} from './dto/user-message.response.dto';
import { TYPES } from '@/di/types';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { IFriendshipRepository } from '@/di/interfaces/IFriendshipRepository';
import type {
    IMessageRepository,
    IMessage,
} from '@/di/interfaces/IMessageRepository';
import type { IDmUnreadRepository } from '@/di/interfaces/IDmUnreadRepository';
import type {
    IReactionRepository,
    ReactionData,
} from '@/di/interfaces/IReactionRepository';
import type { ILogger } from '@/di/interfaces/ILogger';
import { ErrorMessages } from '@/constants/errorMessages';
import { assertDefined } from '@/utils/typeGuards';
import { CurrentUser } from '@/modules/auth/current-user.decorator';
import { AuthGuard } from '@/modules/auth/auth.module';
import { WsServer } from '@/ws/server';
import { EmbedService } from '@/services/EmbedService';
import type { IMessageSearchService } from '@/di/interfaces/IMessageSearchService';
import {
    UserEditMessageRequestDTO,
    GetMessagesQueryDTO,
    MessageIdParamDTO,
    UserMessageParamsDTO,
} from './dto/user-message.request.dto';
import { PollVoteRequestDTO } from './dto/poll-vote.request.dto';
import { BadRequestException } from '@nestjs/common';
import { embedAttachmentContentForMessages } from '@/utils/attachments';
import { isSystemMessage } from '@/utils/systemMessages';

interface UnreadCountsResponse {
    counts: Record<string, number>;
}

interface MessageWithReactions extends IMessage {
    reactions: ReactionData[];
}

interface MessageResponse {
    message: IMessage;
    repliedMessage: IMessage | null;
}

@Controller('api/v1/messages')
@ApiTags('User Messages')
@UseGuards(AuthGuard)
@ApiBearerAuth()
export class UserMessageController {
    public constructor(
        @Inject(TYPES.UserRepository)
        private userRepo: IUserRepository,
        @Inject(TYPES.FriendshipRepository)
        private friendshipRepo: IFriendshipRepository,
        @Inject(TYPES.MessageRepository)
        private messageRepo: IMessageRepository,
        @Inject(TYPES.DmUnreadRepository)
        private dmUnreadRepo: IDmUnreadRepository,
        @Inject(TYPES.ReactionRepository)
        private reactionRepo: IReactionRepository,
        @Inject(TYPES.Logger)
        private logger: ILogger,
        @Inject(TYPES.WsServer)
        private wsServer: WsServer,
        @Inject(TYPES.EmbedService)
        private embedService: EmbedService,
        @Inject(TYPES.MessageSearchService)
        private searchService: IMessageSearchService,
    ) {}

    @Get('unread')
    @ApiOperation({ summary: 'Get unread counts' })
    @ApiOkResponse({
        type: UnreadCountsResponseDTO,
        description: 'Unread counts retrieved',
    })
    public async getUnreadCounts(
        @CurrentUser('id') meIdStr: string,
    ): Promise<UnreadCountsResponse> {
        const meId = meIdStr;
        const docs = await this.dmUnreadRepo.findByUser(meId);

        const unreadCounts: Record<string, number> = {};

        await Promise.all(
            docs.map(async (doc) => {
                const peerId = doc.peer;
                const areFriends = await this.friendshipRepo.areFriends(
                    meId,
                    peerId,
                );
                if (areFriends === true) {
                    unreadCounts[peerId.toString()] = doc.count;
                } else if (doc.count > 0) {
                    // Clean up orphaned unread records from non-friends
                    this.logger.warn(
                        `Cleaning up orphaned unread count for user ${meIdStr} from non-friend ${peerId.toString()}`,
                    );
                    await this.dmUnreadRepo.delete(meId, peerId);
                }
            }),
        );

        return { counts: unreadCounts };
    }

    @Get()
    @ApiOperation({ summary: 'Get messages' })
    @ApiQuery({ name: 'userId', required: true })
    @ApiQuery({ name: 'limit', required: false, type: Number })
    @ApiQuery({ name: 'before', required: false, type: String })
    @ApiQuery({ name: 'around', required: false, type: String })
    @ApiQuery({
        name: 'includeAttachmentContent',
        required: false,
        type: Boolean,
    })
    @ApiOkResponse({
        type: DmMessageListResponseDTO,
        description: 'Messages retrieved',
    })
    @ApiResponse({ status: 400, description: 'User ID is required' })
    @ApiResponse({
        status: 403,
        description: ErrorMessages.FRIENDSHIP.NOT_FRIENDS,
    })
    @ApiResponse({
        status: 404,
        description: ErrorMessages.AUTH.USER_NOT_FOUND,
    })
    public async getMessages(
        @CurrentUser('id') meId: string,
        @Query() query: GetMessagesQueryDTO,
    ): Promise<MessageWithReactions[]> {
        const {
            userId,
            limit,
            before,
            around,
            after,
            includeAttachmentContent,
        } = query;

        const userDoc = await this.userRepo.findById(userId);
        if (userDoc === null) {
            throw new NotFoundException(ErrorMessages.AUTH.USER_NOT_FOUND);
        }
        const otherUserId = userDoc.snowflakeId;

        if (
            (await this.friendshipRepo.areFriends(meId, otherUserId)) !== true
        ) {
            throw new ForbiddenException(ErrorMessages.FRIENDSHIP.NOT_FRIENDS);
        }

        const messageLimit = Math.min(limit, 500);
        const msgs = await this.messageRepo.findByConversation(
            meId,
            otherUserId,
            messageLimit,
            before,
            around,
            after,
        );

        const messageIds = msgs.map((m) => m.snowflakeId);
        const reactionsMap = await this.reactionRepo.getReactionsForMessages(
            messageIds,
            'dm',
            meId,
        );

        const messagesWithReactions = msgs.map(
            (msg) =>
                ({
                    ...msg,
                    reactions:
                        (reactionsMap as Record<string, unknown[]>)[
                            msg.snowflakeId
                        ] || [],
                }) as MessageWithReactions,
        );

        if (includeAttachmentContent === true) {
            await embedAttachmentContentForMessages(messagesWithReactions);
        }

        return messagesWithReactions;
    }

    @Get(':id')
    @ApiOperation({ summary: 'Get message by ID' })
    @ApiQuery({ name: 'userId', required: true })
    @ApiOkResponse({
        type: DmMessageResponseDTO,
        description: 'Message retrieved',
    })
    @ApiResponse({
        status: 403,
        description: ErrorMessages.FRIENDSHIP.NOT_FRIENDS,
    })
    @ApiResponse({ status: 404, description: ErrorMessages.MESSAGE.NOT_FOUND })
    public async getMessage(
        @Param() params: MessageIdParamDTO,
        @CurrentUser('id') meId: string,
        @Query('userId') userId: string,
    ): Promise<MessageResponse> {
        const { id } = params;

        const userDoc = await this.userRepo.findById(userId);
        if (userDoc === null) {
            throw new NotFoundException(ErrorMessages.AUTH.USER_NOT_FOUND);
        }
        const otherUserId = userDoc.snowflakeId;

        if (
            (await this.friendshipRepo.areFriends(meId, otherUserId)) !== true
        ) {
            throw new ForbiddenException(ErrorMessages.FRIENDSHIP.NOT_FRIENDS);
        }

        const targetMessage = await this.messageRepo.findById(id);
        if (targetMessage === null) {
            throw new NotFoundException(ErrorMessages.MESSAGE.NOT_FOUND);
        }
        assertDefined(
            targetMessage.receiverId,
            ErrorMessages.MESSAGE.NOT_FOUND,
        );

        const isPartOfConversation =
            (targetMessage.senderId.toString() === meId &&
                targetMessage.receiverId.toString() === otherUserId) ||
            (targetMessage.senderId.toString() === otherUserId &&
                targetMessage.receiverId.toString() === meId);

        if (isPartOfConversation === false) {
            throw new ForbiddenException(
                ErrorMessages.MESSAGE.NOT_IN_CONVERSATION,
            );
        }

        let repliedMessage = null;
        if (targetMessage.replyToId !== undefined) {
            repliedMessage = await this.messageRepo.findById(
                targetMessage.replyToId,
            );
        }

        return { message: targetMessage, repliedMessage };
    }

    @Get(':userId/:messageId')
    @ApiOperation({ summary: 'Get user message' })
    @ApiOkResponse({
        type: DmMessageResponseDTO,
        description: 'Message retrieved',
    })
    @ApiResponse({
        status: 403,
        description: ErrorMessages.FRIENDSHIP.NOT_FRIENDS,
    })
    @ApiResponse({ status: 404, description: ErrorMessages.MESSAGE.NOT_FOUND })
    public async getUserMessage(
        @Param() params: UserMessageParamsDTO,
        @CurrentUser('id') meId: string,
    ): Promise<MessageResponse> {
        const { userId, messageId } = params;

        if ((await this.friendshipRepo.areFriends(meId, userId)) !== true) {
            if (meId !== userId) {
                throw new ForbiddenException(
                    ErrorMessages.FRIENDSHIP.NOT_FRIENDS,
                );
            }
        }

        const message = await this.messageRepo.findById(messageId);
        if (message === null) {
            throw new NotFoundException(ErrorMessages.MESSAGE.NOT_FOUND);
        }
        assertDefined(message.receiverId, ErrorMessages.MESSAGE.NOT_FOUND);

        const isPartOfConversation =
            (message.senderId.toString() === meId &&
                message.receiverId.toString() === userId) ||
            (message.senderId.toString() === userId &&
                message.receiverId.toString() === meId);

        if (isPartOfConversation === false) {
            throw new ForbiddenException(
                ErrorMessages.MESSAGE.NOT_IN_CONVERSATION,
            );
        }

        let repliedMessage = null;
        if (message.repliedToMessageId !== undefined) {
            repliedMessage = await this.messageRepo.findById(
                message.repliedToMessageId,
            );
        } else if (message.replyToId !== undefined) {
            repliedMessage = await this.messageRepo.findById(message.replyToId);
        }

        return { message, repliedMessage };
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Edit message' })
    @ApiOkResponse({
        type: DmMessageResponseDTO,
        description: 'Message updated',
    })
    @ApiResponse({ status: 403, description: ErrorMessages.AUTH.UNAUTHORIZED })
    @ApiResponse({ status: 404, description: ErrorMessages.MESSAGE.NOT_FOUND })
    public async editMessage(
        @Param() params: MessageIdParamDTO,
        @CurrentUser('id') meId: string,
        @Body() body: UserEditMessageRequestDTO,
    ): Promise<IMessage> {
        const { id } = params;
        const { content } = body;

        const message = await this.messageRepo.findById(id);
        if (message === null) {
            throw new NotFoundException(ErrorMessages.MESSAGE.NOT_FOUND);
        }
        assertDefined(message.receiverId, ErrorMessages.MESSAGE.NOT_FOUND);

        if (isSystemMessage(message) || message.senderId.toString() !== meId) {
            throw new ForbiddenException(ErrorMessages.AUTH.UNAUTHORIZED);
        }

        const updated = await this.messageRepo.update(id, content);
        if (updated === null) {
            throw new InternalServerErrorException(
                ErrorMessages.SYSTEM.INTERNAL_ERROR,
            );
        }

        const broadcastPayload = {
            messageId: updated.snowflakeId,
            text: updated.text,
            editedAt: updated.editedAt
                ? updated.editedAt.toISOString()
                : new Date().toISOString(),
            isEdited: true as const,
        };
        this.wsServer.broadcastToUser(message.senderId.toString(), {
            type: 'message_dm_edited',
            payload: broadcastPayload,
        });
        this.wsServer.broadcastToUser(message.receiverId.toString(), {
            type: 'message_dm_edited',
            payload: broadcastPayload,
        });

        if (updated.text && updated.text.includes('http')) {
            Promise.resolve()
                .then(() => this.embedService.processUserMessage(updated))
                .catch((err) =>
                    this.logger.error('Failed to process embeds', err.stack),
                );
        }

        return updated;
    }

    @Post(':id/poll/vote')
    @ApiOperation({ summary: 'Vote on a poll' })
    @ApiOkResponse({
        type: DmPollVoteResponseDTO,
        description: 'Vote registered',
    })
    @ApiResponse({ status: 400, description: 'Invalid vote or not a poll' })
    @ApiResponse({ status: 403, description: ErrorMessages.AUTH.UNAUTHORIZED })
    @ApiResponse({ status: 404, description: ErrorMessages.MESSAGE.NOT_FOUND })
    public async votePoll(
        @Param() params: MessageIdParamDTO,
        @CurrentUser('id') meId: string,
        @Body() body: PollVoteRequestDTO,
    ): Promise<IMessage> {
        const { id } = params;

        const message = await this.messageRepo.findById(id);
        if (message === null) {
            throw new NotFoundException(ErrorMessages.MESSAGE.NOT_FOUND);
        }
        assertDefined(message.receiverId, ErrorMessages.MESSAGE.NOT_FOUND);

        if (!message.poll) {
            throw new BadRequestException(
                'This message does not contain a poll.',
            );
        }

        const { poll } = message;
        if (poll.expiresAt && new Date() > new Date(poll.expiresAt)) {
            throw new BadRequestException(
                'This poll has ended and can no longer be voted on.',
            );
        }

        if (!poll.multiSelect && body.optionIds.length > 1) {
            throw new BadRequestException(
                'This poll does not allow multiple selections.',
            );
        }

        const validOptionIds = poll.options.map((o) => o.id);
        const allValid = body.optionIds.every((id) =>
            validOptionIds.includes(id),
        );
        if (!allValid) {
            throw new BadRequestException(
                'One or more option IDs are invalid.',
            );
        }

        const updatedDoc = await this.messageRepo.setPollVote(
            id,
            meId,
            body.optionIds,
        );

        if (updatedDoc === null) {
            throw new NotFoundException(ErrorMessages.MESSAGE.NOT_FOUND);
        }

        if (updatedDoc.poll === undefined) {
            throw new InternalServerErrorException(
                'Poll data missing after update',
            );
        }

        const payload = {
            messageId: id,
            poll: updatedDoc.poll,
        };

        this.wsServer.broadcastToUser(message.senderId.toString(), {
            type: 'poll_vote_updated_dm',
            payload,
        });
        this.wsServer.broadcastToUser(message.receiverId.toString(), {
            type: 'poll_vote_updated_dm',
            payload,
        });

        return updatedDoc;
    }

    @Delete(':id')
    @ApiOperation({ summary: 'Delete message' })
    @ApiOkResponse({
        type: DmMessageDeleteResponseDTO,
        description: 'Message deleted',
    })
    @ApiResponse({ status: 403, description: ErrorMessages.AUTH.UNAUTHORIZED })
    @ApiResponse({ status: 404, description: ErrorMessages.MESSAGE.NOT_FOUND })
    public async deleteMessage(
        @Param() params: MessageIdParamDTO,
        @CurrentUser('id') meId: string,
    ): Promise<{ success: boolean }> {
        const { id } = params;

        const message = await this.messageRepo.findById(id);
        if (message === null) {
            throw new NotFoundException(ErrorMessages.MESSAGE.NOT_FOUND);
        }
        assertDefined(message.receiverId, ErrorMessages.MESSAGE.NOT_FOUND);

        if (isSystemMessage(message) || message.senderId.toString() !== meId) {
            throw new ForbiddenException(ErrorMessages.AUTH.UNAUTHORIZED);
        }

        const deleted = await this.messageRepo.hardDelete(id);
        if (deleted) {
            this.searchService.removeDmMessage(id).catch((err: unknown) => {
                this.logger.error(
                    'Failed to remove DM message from index',
                    (err as Error).stack,
                );
            });
            this.wsServer.broadcastToUser(message.senderId.toString(), {
                type: 'message_dm_deleted',
                payload: { messageId: id },
            });
            this.wsServer.broadcastToUser(message.receiverId.toString(), {
                type: 'message_dm_deleted',
                payload: { messageId: id },
            });
        }
        return { success: deleted };
    }
}
