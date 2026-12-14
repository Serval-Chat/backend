import {
    Controller,
    Get,
    Post,
    Patch,
    Delete,
    Body,
    Param,
    UseGuards,
    UseInterceptors,
    UploadedFile,
    Inject,
} from '@nestjs/common';
import { isValidSnowflakeId } from '@/utils/snowflake';
import { getOnboardingConfig } from '@/utils/serverOnboarding';
import { FileInterceptor } from '@nestjs/platform-express';
import {
    ApiTags,
    ApiOperation,
    ApiResponse,
    ApiOkResponse,
    ApiBearerAuth,
    ApiConsumes,
    ApiBody,
} from '@nestjs/swagger';
import {
    ServerUnreadStatusResponseDTO,
    ServerCreateResponseDTO,
    OnboardingSettingsResponseDTO,
    ServerMarkReadResponseDTO,
    ServerDeleteResponseDTO,
    ServerVerificationResponseDTO,
    VoiceStatesResponseDTO,
} from './dto/server.extra.response.dto';
import { TYPES } from '@/di/types';
import type {
    IServerRepository,
    IServer,
} from '@/di/interfaces/IServerRepository';
import type { IServerMemberRepository } from '@/di/interfaces/IServerMemberRepository';
import type { IChannelRepository } from '@/di/interfaces/IChannelRepository';
import type { IRoleRepository } from '@/di/interfaces/IRoleRepository';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { IInviteRepository } from '@/di/interfaces/IInviteRepository';
import type { IVanityLinkRepository } from '@/di/interfaces/IVanityLinkRepository';
import type { IMessageRepository } from '@/di/interfaces/IMessageRepository';
import type { IServerBanRepository } from '@/di/interfaces/IServerBanRepository';
import type { IServerChannelReadRepository } from '@/di/interfaces/IServerChannelReadRepository';
import { PermissionService } from '@/permissions/PermissionService';
import { ILogger } from '@/di/interfaces/ILogger';
import { WsServer } from '@/ws/server';
import { ErrorMessages } from '@/constants/errorMessages';
import {
    isChannelUnread,
    resolveChannelVisibility,
} from '@/services/ServerUnread';
import { CurrentUser } from '@/modules/auth/current-user.decorator';
import { ApiError } from '@/utils/ApiError';
import { AuthGuard } from '@/modules/auth/auth.module';
import { IChannel } from '@/di/interfaces/IChannelRepository';
import { imageFileFilter, imageUploadLimits, storage } from '@/config/multer';
import path from 'path';
import fs from 'fs';
import mongoose from 'mongoose';
import { processAndSaveImage, ImagePresets } from '@/utils/imageProcessing';
import {
    CreateServerRequestDTO,
    UpdateServerRequestDTO,
    SetDefaultRoleRequestDTO,
    ServerOnboardingSettingsRequestDTO,
} from './dto/server.request.dto';
import { UpdateDefaultRoleRequestDTO } from './dto/server-default-role.request.dto';
import {
    ServerStatsResponseDTO,
    ServerResponseDTO,
    SetDefaultRoleResponseDTO,
    UploadIconResponseDTO,
    UploadBannerResponseDTO,
} from './dto/server.response.dto';
import { ServerDiscoveryStatusDTO } from './dto/server-discovery.dto';
import { EmojiResponseDTO } from './dto/emoji.response.dto';
import { PingService } from '@/services/PingService';
import type { IAuditLogRepository } from '@/di/interfaces/IAuditLogRepository';
import type { IServerAuditLogService } from '@/di/interfaces/IServerAuditLogService';
import type { IRedisService } from '@/di/interfaces/IRedisService';
import { NoBot } from '@/modules/auth/bot.decorator';
import {
    ServerDiscoveryService,
    normalizeDiscoveryTags,
} from '@/services/ServerDiscoveryService';
import { sanitizeDeletedMessageRetentionMinutes } from '@/utils/deletedMessageRetention';
import { findUserServers, moveJoinedServerToTop } from '@/utils/serverOrder';

@Controller('api/v1/servers')
@ApiTags('Servers')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class ServerController {
    private readonly UPLOADS_DIR = path.join(
        process.cwd(),
        'uploads',
        'servers',
    );

    public constructor(
        @Inject(TYPES.ServerRepository)
        private serverRepo: IServerRepository,
        @Inject(TYPES.ServerMemberRepository)
        private serverMemberRepo: IServerMemberRepository,
        @Inject(TYPES.ChannelRepository)
        private channelRepo: IChannelRepository,
        @Inject(TYPES.RoleRepository)
        private roleRepo: IRoleRepository,
        @Inject(TYPES.UserRepository)
        private userRepo: IUserRepository,
        @Inject(TYPES.InviteRepository)
        private inviteRepo: IInviteRepository,
        @Inject(TYPES.VanityLinkRepository)
        private vanityLinkRepo: IVanityLinkRepository,
        @Inject(TYPES.MessageRepository)
        private messageRepo: IMessageRepository,
        @Inject(TYPES.ServerBanRepository)
        private serverBanRepo: IServerBanRepository,
        @Inject(TYPES.ServerChannelReadRepository)
        private serverChannelReadRepo: IServerChannelReadRepository,
        @Inject(TYPES.PermissionService)
        private permissionService: PermissionService,
        @Inject(TYPES.WsServer)
        private wsServer: WsServer,
        @Inject(TYPES.PingService)
        private pingService: PingService,
        @Inject(TYPES.Logger)
        private logger: ILogger,
        @Inject(TYPES.AuditLogRepository)
        private auditLogRepo: IAuditLogRepository,
        @Inject(TYPES.ServerAuditLogService)
        private serverAuditLogService: IServerAuditLogService,
        @Inject(TYPES.RedisService)
        private redisService: IRedisService,
        @Inject(TYPES.ServerDiscoveryService)
        private discoveryService: ServerDiscoveryService,
    ) {
        if (fs.existsSync(this.UPLOADS_DIR) === false) {
            fs.mkdirSync(this.UPLOADS_DIR, { recursive: true });
        }
    }

    private async validateOnboardingSettings(
        serverId: string,
        body: ServerOnboardingSettingsRequestDTO,
        current: NonNullable<IServer['onboarding']>,
    ): Promise<NonNullable<IServer['onboarding']>> {
        const next: NonNullable<IServer['onboarding']> = {
            enabled: body.enabled ?? current.enabled,
            guidelines:
                body.guidelines !== undefined
                    ? body.guidelines.map((r) => r.trim()).filter(Boolean)
                    : current.guidelines,
            selfAssignableRoleIds: current.selfAssignableRoleIds,
            landingChannelId: current.landingChannelId ?? null,
            welcomeChannelIds: current.welcomeChannelIds,
        };

        if (body.selfAssignableRoleIds !== undefined) {
            const uniqueRoleIds = [...new Set(body.selfAssignableRoleIds)];
            const roles = await this.roleRepo.findByServerId(serverId);
            const roleMap = new Map(roles.map((r) => [r.snowflakeId, r]));
            next.selfAssignableRoleIds = uniqueRoleIds.map((roleId) => {
                const role = roleMap.get(roleId);
                if (role === undefined) {
                    throw new ApiError(400, ErrorMessages.ROLE.NOT_IN_SERVER);
                }
                if (role.name.trim().toLowerCase() === '@everyone') {
                    throw new ApiError(
                        400,
                        'The @everyone role cannot be self-assignable',
                    );
                }
                if (role.managed === true) {
                    throw new ApiError(
                        400,
                        'Managed roles cannot be self-assignable',
                    );
                }
                return roleId;
            });
        }

        if (body.landingChannelId !== undefined) {
            if (
                body.landingChannelId === null ||
                body.landingChannelId === ''
            ) {
                next.landingChannelId = null;
            } else {
                const channel = await this.channelRepo.findByIdAndServer(
                    body.landingChannelId,
                    serverId,
                );
                if (channel === null) {
                    throw new ApiError(400, 'Landing channel is not in server');
                }
                if (channel.type === 'link') {
                    throw new ApiError(
                        400,
                        'Landing channel cannot be a link channel',
                    );
                }
                next.landingChannelId = body.landingChannelId;
            }
        }

        if (body.welcomeChannelIds !== undefined) {
            if (body.welcomeChannelIds.length > 8) {
                throw new ApiError(400, 'Welcome channels cannot exceed 8');
            }
            const uniqueChannelIds = [...new Set(body.welcomeChannelIds)];
            const channels = await this.channelRepo.findByServerId(serverId);
            const channelIds = new Set(channels.map((c) => c.snowflakeId));
            next.welcomeChannelIds = uniqueChannelIds.map((channelId) => {
                if (!channelIds.has(channelId)) {
                    throw new ApiError(400, 'Welcome channel is not in server');
                }
                return channelId;
            });
        }

        return next;
    }

    @Get()
    @ApiOperation({ summary: 'Get user servers' })
    @ApiResponse({ status: 200, type: [ServerResponseDTO] })
    public async getServers(
        @CurrentUser('id') userId: string,
    ): Promise<IServer[]> {
        const servers = await findUserServers(
            this.serverMemberRepo,
            this.serverRepo,
            userId,
        );

        return await Promise.all(
            servers.map(async (server) => {
                const memberCount = await this.serverMemberRepo.countByServerId(
                    server.id,
                );
                const canManage =
                    (await this.permissionService.hasPermission(
                        server.id,
                        userId,
                        'manageServer',
                    )) === true;
                const canInvite = await this.permissionService.hasAnyPermission(
                    server.id,
                    userId,
                    ['inviteUsers', 'manageInvites'],
                );
                const vanityLink = await this.vanityLinkRepo.findByServerId(
                    server.id,
                );
                return {
                    ...server,
                    memberCount,
                    canManage,
                    canInvite,
                    preferredInviteCode: vanityLink?.code,
                };
            }),
        );
    }

    @Post()
    @ApiBearerAuth()
    @UseGuards(AuthGuard)
    @NoBot()
    @ApiOperation({ summary: 'Create server' })
    @ApiResponse({
        status: 201,
        type: ServerCreateResponseDTO,
        description: 'Server created',
    })
    @ApiResponse({ status: 400, description: 'Invalid name' })
    public async createServer(
        @CurrentUser('id') userId: string,
        @Body() body: CreateServerRequestDTO,
    ): Promise<{ server: IServer; channel: IChannel }> {
        const { name } = body;

        const server = await this.serverRepo.create({
            name: name.trim(),
            ownerId: userId,
        });

        // Initialize default '@everyone' role with default permissions
        await this.roleRepo.create({
            serverId: server.id,
            name: '@everyone',
            color: '#99aab5',
            position: 0,
            permissions: {
                sendMessages: true,
                manageMessages: false,
                manageChannels: false,
                manageRoles: false,
                banMembers: false,
                kickMembers: false,
                manageInvites: false,
                inviteUsers: true,
                manageServer: false,
                administrator: false,
                pingRolesAndEveryone: false,
                pinMessages: false,
            },
        });

        // Create initial '#general' text channel
        const channel = await this.channelRepo.create({
            serverId: server.id,
            name: 'general',
            type: 'text',
            position: 0,
        });

        // Automatically add the creator as the first member
        await this.serverMemberRepo.create({
            serverId: server.id,
            userId: userId,
            roles: [],
        });

        await moveJoinedServerToTop(
            {
                userRepo: this.userRepo,
                serverMemberRepo: this.serverMemberRepo,
                serverRepo: this.serverRepo,
                wsServer: this.wsServer,
            },
            userId,
            server.id,
        ).catch((err: unknown) => {
            this.logger.error(
                'Failed to place created server in order',
                (err as Error).stack,
            );
        });

        const withSystemChannel = await this.serverRepo.update(server.id, {
            systemChannelId: channel.snowflakeId,
        });

        return { server: withSystemChannel ?? server, channel };
    }

    @Get('unread')
    @ApiOperation({ summary: 'Get unread status' })
    @ApiOkResponse({
        type: ServerUnreadStatusResponseDTO,
        description: 'Unread status per server',
    })
    public async getUnreadStatus(
        @CurrentUser('id') userId: string,
    ): Promise<Record<string, { hasUnread: boolean; pingCount: number }>> {
        const memberships = await this.serverMemberRepo.findByUserId(userId);
        const serverIds = memberships.map((m) => m.serverId);

        if (serverIds.length === 0) return {};

        const channels = await this.channelRepo.findByServerIds(serverIds);
        const reads = await this.serverChannelReadRepo.findByUserId(userId);
        const pings = await this.pingService.getPingsForUser(userId);

        const readMap = new Map<string, Date>();
        reads.forEach((read) =>
            readMap.set(read.channelId.toString(), read.lastReadAt),
        );

        const pingCounts: Record<string, number> = {};
        pings.forEach((p) => {
            if (p.serverId !== undefined) {
                pingCounts[p.serverId] = (pingCounts[p.serverId] ?? 0) + 1;
            }
        });

        const unreadMap: Record<string, boolean> = {};
        serverIds.forEach((id) => (unreadMap[id.toString()] = false));

        for (const serverId of serverIds) {
            const serverIdStr = serverId.toString();
            const serverChannels = channels.filter(
                (c) => c.serverId?.toString() === serverIdStr,
            );
            if (serverChannels.length === 0) continue;

            const visibility = await resolveChannelVisibility(
                this.permissionService,
                serverIdStr,
                userId,
                serverChannels,
            );

            for (const channel of serverChannels) {
                if (unreadMap[serverIdStr] === true) break;
                if (
                    isChannelUnread(
                        channel,
                        readMap.get(channel.snowflakeId),
                        visibility.get(channel.snowflakeId) === true,
                    )
                ) {
                    unreadMap[serverIdStr] = true;
                }
            }
        }

        const result: Record<
            string,
            { hasUnread: boolean; pingCount: number }
        > = {};
        serverIds.forEach((id) => {
            const serverIdStr = id.toString();
            result[serverIdStr] = {
                hasUnread: unreadMap[serverIdStr] ?? false,
                pingCount: pingCounts[serverIdStr] ?? 0,
            };
        });

        return result;
    }

    @Get('emojis')
    @ApiOperation({ summary: 'Get all emojis from all joined servers' })
    @ApiOkResponse({
        type: [EmojiResponseDTO],
        description: 'Aggregate list of server emojis',
    })
    public async getAllServerEmojis(
        @CurrentUser('id') userId: string,
    ): Promise<EmojiResponseDTO[]> {
        const memberships = await this.serverMemberRepo.findByUserId(userId);
        const serverIds = memberships.map((m) => m.serverId);

        if (serverIds.length === 0) return [];

        const EmojiModel = mongoose.model('Emoji');
        const emojis = await EmojiModel.find({
            serverId: { $in: serverIds },
        })
            .sort({ name: 1 })
            .exec();

        return emojis.map((e) => ({
            id: e.snowflakeId as string,
            name: e.name,
            imageUrl: e.imageUrl,
            serverId:
                e.serverId !== undefined && e.serverId !== null
                    ? e.serverId.toString()
                    : undefined,
            createdBy:
                e.createdBy !== undefined && e.createdBy !== null
                    ? e.createdBy.toString()
                    : undefined,
            createdAt: e.createdAt,
        }));
    }

    @Post(':serverId/ack')
    @ApiOperation({ summary: 'Mark server as read' })
    @ApiResponse({
        status: 201,
        type: ServerMarkReadResponseDTO,
        description: 'Server marked as read',
    })
    @ApiResponse({ status: 400, description: 'Invalid ID' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    public async markServerAsRead(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<{ message: string }> {
        const member = await this.serverMemberRepo.findByServerAndUser(
            serverId,
            userId,
        );
        if (member === null) {
            throw new ApiError(403, ErrorMessages.SERVER.NOT_MEMBER);
        }

        const channels = await this.channelRepo.findByServerId(serverId);
        if (channels.length > 0) {
            const ServerChannelReadModel = mongoose.model('ServerChannelRead');
            // Bulk update read timestamps for all channels in the server
            const operations = channels.map((channel) => ({
                updateOne: {
                    filter: {
                        serverId: serverId,
                        channelId: channel.snowflakeId,
                        userId: userId,
                    },
                    update: { $set: { lastReadAt: new Date() } },
                    upsert: true,
                },
            }));
            await ServerChannelReadModel.bulkWrite(operations);
        }

        await this.pingService.clearServerPings(userId, serverId);

        return { message: 'Server marked as read' };
    }

    @Get(':serverId/onboarding-settings')
    @NoBot()
    @ApiOperation({ summary: 'Get server onboarding settings' })
    @ApiOkResponse({
        type: OnboardingSettingsResponseDTO,
        description: 'Onboarding settings retrieved',
    })
    public async getOnboardingSettings(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<NonNullable<IServer['onboarding']>> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        const server = await this.serverRepo.findById(serverId);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        return getOnboardingConfig(server);
    }

    @Patch(':serverId/onboarding-settings')
    @NoBot()
    @ApiOperation({ summary: 'Update server onboarding settings' })
    @ApiOkResponse({
        type: OnboardingSettingsResponseDTO,
        description: 'Onboarding settings updated',
    })
    public async updateOnboardingSettings(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
        @Body() body: ServerOnboardingSettingsRequestDTO,
    ): Promise<NonNullable<IServer['onboarding']>> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        const server = await this.serverRepo.findById(serverId);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        const current = getOnboardingConfig(server);
        const onboarding = await this.validateOnboardingSettings(
            serverId,
            body,
            current,
        );

        const updatedServer = await this.serverRepo.update(serverId, {
            onboarding,
        });
        if (updatedServer === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        this.wsServer.broadcastToServer(serverId, {
            type: 'server_updated',
            payload: { serverId, server: updatedServer, senderId: userId },
        });

        await this.serverAuditLogService.createAndBroadcast({
            serverId: serverId,
            actorId: userId,
            actionType: 'update_server',
            targetId: serverId,
            targetType: 'server',
            changes: [
                {
                    field: 'onboarding',
                    before: current,
                    after: onboarding,
                },
            ],
        });

        return onboarding;
    }

    @Get(':serverId')
    @ApiOperation({ summary: 'Get server details' })
    @ApiResponse({ status: 200, type: ServerResponseDTO })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server Not Found' })
    public async getServerDetails(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<IServer> {
        const member = await this.serverMemberRepo.findByServerAndUser(
            serverId,
            userId,
        );
        if (member === null) {
            throw new ApiError(403, ErrorMessages.SERVER.NOT_MEMBER);
        }

        const server = await this.serverRepo.findById(serverId);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        const memberCount =
            await this.serverMemberRepo.countByServerId(serverId);

        return {
            ...server,
            memberCount,
        };
    }

    @Get(':serverId/stats')
    @ApiOperation({ summary: 'Get server stats' })
    @ApiResponse({ status: 200, type: ServerStatsResponseDTO })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server Not Found' })
    public async getServerStats(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<ServerStatsResponseDTO> {
        const member = await this.serverMemberRepo.findByServerAndUser(
            serverId,
            userId,
        );
        if (member === null) {
            throw new ApiError(403, ErrorMessages.SERVER.NOT_MEMBER);
        }

        const server = await this.serverRepo.findById(serverId);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        const members = await this.serverMemberRepo.findByServerId(serverId);
        const totalCount = members.length;

        const userIds = members.map((m) => m.userId);
        const users = await this.userRepo.findByIds(userIds);
        const userMap = new Map(users.map((u) => [u.snowflakeId, u]));

        // Calculate online count by checking presence for each member
        let onlineCount = 0;
        for (const m of members) {
            const userIdStr = m.userId.toString();
            const isInvisible =
                userMap.get(userIdStr)?.presenceStatus === 'offline';
            if (!isInvisible && (await this.wsServer.isUserOnline(userIdStr))) {
                onlineCount++;
            }
        }

        const bannedUsers = await this.serverBanRepo.findByServerId(serverId);
        const bannedUserCount = bannedUsers.length;

        const owner = await this.userRepo.findById(server.ownerId);
        const ownerName =
            owner !== null
                ? (owner.displayName ?? owner.username ?? 'Unknown')
                : 'Unknown';

        // Identify the most recent member by join date
        const sortedMembers = [...members].sort((a, b) => {
            const dateA = a.joinedAt ? new Date(a.joinedAt).getTime() : 0;
            const dateB = b.joinedAt ? new Date(b.joinedAt).getTime() : 0;
            return dateB - dateA;
        });
        const newestMemberId = sortedMembers[0]?.userId.toString();
        const newestMemberUser =
            newestMemberId !== undefined ? userMap.get(newestMemberId) : null;
        const newestMember =
            newestMemberUser?.displayName ??
            newestMemberUser?.username ??
            'Unknown';

        const channels = await this.channelRepo.findByServerId(serverId);
        const channelCount = channels.length;

        const EmojiModel = mongoose.model('Emoji');
        const emojiCount = await EmojiModel.countDocuments({
            serverId: serverId,
        }).exec();

        // Update all-time high if current online count exceeds previous record
        let allTimeHigh = server.allTimeHigh ?? 0;
        if (onlineCount > allTimeHigh) {
            allTimeHigh = onlineCount;
            await this.serverRepo.update(serverId, { allTimeHigh });
        }

        return {
            onlineCount,
            totalCount,
            bannedUserCount,
            serverId: server.id,
            serverName: server.name,
            ownerName,
            createdAt: server.createdAt
                ? server.createdAt.toISOString()
                : new Date().toISOString(),
            allTimeHigh,
            newestMember,
            channelCount,
            emojiCount,
        };
    }

    @Patch(':serverId')
    @ApiOperation({ summary: 'Update server' })
    @ApiResponse({ status: 200, type: ServerResponseDTO })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server Not Found' })
    public async updateServer(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
        @Body() body: UpdateServerRequestDTO,
    ): Promise<IServer> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        const updates: Record<string, unknown> = {};
        if (body.name !== undefined && body.name !== '')
            updates.name = body.name;
        if (body.description !== undefined)
            updates.description = body.description.trim();
        if (body.banner !== undefined) updates.banner = body.banner;
        if (body.disableCustomFonts !== undefined)
            updates.disableCustomFonts = body.disableCustomFonts;
        if (body.disableUsernameGlowAndCustomColor !== undefined)
            updates.disableUsernameGlowAndCustomColor =
                body.disableUsernameGlowAndCustomColor;
        if (body.markdownBlockadeRules !== undefined)
            updates.markdownBlockadeRules = body.markdownBlockadeRules;
        if (body.discoveryEnabled !== undefined)
            updates.discoveryEnabled = body.discoveryEnabled;
        if (body.deletedMessageRetentionMinutes !== undefined) {
            updates.deletedMessageRetentionMinutes =
                sanitizeDeletedMessageRetentionMinutes(
                    body.deletedMessageRetentionMinutes,
                );
        }

        if (body.tags !== undefined)
            updates.tags = normalizeDiscoveryTags(body.tags);

        if (body.joinMessagesEnabled !== undefined)
            updates.joinMessagesEnabled = body.joinMessagesEnabled;
        if (body.leaveMessagesEnabled !== undefined)
            updates.leaveMessagesEnabled = body.leaveMessagesEnabled;

        if (body.systemChannelId !== undefined) {
            if (body.systemChannelId === null || body.systemChannelId === '') {
                updates.systemChannelId = null;
            } else {
                const channel = await this.channelRepo.findByIdAndServer(
                    body.systemChannelId,
                    serverId,
                );
                if (channel === null) {
                    throw new ApiError(400, 'System channel is not in server');
                }
                if (channel.type !== 'text') {
                    throw new ApiError(
                        400,
                        'System channel must be a text channel',
                    );
                }
                updates.systemChannelId = body.systemChannelId;
            }
        }

        if (body.defaultRoleId !== undefined) {
            const roleId = body.defaultRoleId;
            if (roleId !== null && roleId !== '') {
                const role = await this.roleRepo.findById(roleId);
                if (role === null) {
                    throw new ApiError(404, ErrorMessages.ROLE.NOT_FOUND);
                }
                if (role.serverId.toString() !== serverId) {
                    throw new ApiError(400, ErrorMessages.ROLE.NOT_IN_SERVER);
                }
                if (role.name.trim().toLowerCase() === '@everyone') {
                    throw new ApiError(
                        400,
                        ErrorMessages.ROLE.CANNOT_SET_EVERYONE_DEFAULT,
                    );
                }
                updates.defaultRoleId = roleId;
            } else {
                updates.defaultRoleId = null;
            }
        }

        const existingServer = await this.serverRepo.findById(serverId);
        const server = await this.serverRepo.update(serverId, updates);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        this.permissionService.invalidateCache(serverId);

        this.wsServer.broadcastToServer(serverId.toString(), {
            type: 'server_updated',
            payload: {
                serverId,
                server,
                senderId: userId,
            },
        });

        const changes = [];
        if (existingServer !== null) {
            if (
                body.name !== undefined &&
                body.name !== '' &&
                body.name !== existingServer.name
            )
                changes.push({
                    field: 'name',
                    before: existingServer.name,
                    after: body.name,
                });
            if (body.banner !== undefined)
                changes.push({
                    field: 'banner',
                    before: existingServer.banner,
                    after: body.banner,
                });
            if (body.defaultRoleId !== undefined)
                changes.push({
                    field: 'defaultRoleId',
                    before: existingServer.defaultRoleId?.toString() ?? null,
                    after: body.defaultRoleId ?? null,
                });
            if (
                body.tags !== undefined &&
                JSON.stringify(body.tags) !==
                    JSON.stringify(existingServer.tags)
            )
                changes.push({
                    field: 'tags',
                    before: existingServer.tags,
                    after: updates.tags,
                });
            if (
                body.description !== undefined &&
                body.description.trim() !== (existingServer.description ?? '')
            )
                changes.push({
                    field: 'description',
                    before: existingServer.description ?? '',
                    after: body.description.trim(),
                });
            if (
                body.discoveryEnabled !== undefined &&
                body.discoveryEnabled !==
                    (existingServer.discoveryEnabled ?? false)
            )
                changes.push({
                    field: 'discoveryEnabled',
                    before: existingServer.discoveryEnabled ?? false,
                    after: body.discoveryEnabled,
                });
            if (
                body.systemChannelId !== undefined &&
                updates.systemChannelId !==
                    (existingServer.systemChannelId ?? null)
            )
                changes.push({
                    field: 'systemChannelId',
                    before: existingServer.systemChannelId ?? null,
                    after: updates.systemChannelId,
                });
            if (
                body.joinMessagesEnabled !== undefined &&
                body.joinMessagesEnabled !==
                    (existingServer.joinMessagesEnabled ?? true)
            )
                changes.push({
                    field: 'joinMessagesEnabled',
                    before: existingServer.joinMessagesEnabled ?? true,
                    after: body.joinMessagesEnabled,
                });
            if (
                body.leaveMessagesEnabled !== undefined &&
                body.leaveMessagesEnabled !==
                    (existingServer.leaveMessagesEnabled ?? true)
            )
                changes.push({
                    field: 'leaveMessagesEnabled',
                    before: existingServer.leaveMessagesEnabled ?? true,
                    after: body.leaveMessagesEnabled,
                });
            if (
                body.deletedMessageRetentionMinutes !== undefined &&
                sanitizeDeletedMessageRetentionMinutes(
                    existingServer.deletedMessageRetentionMinutes,
                ) !== updates.deletedMessageRetentionMinutes
            )
                changes.push({
                    field: 'deletedMessageRetentionMinutes',
                    before: sanitizeDeletedMessageRetentionMinutes(
                        existingServer.deletedMessageRetentionMinutes,
                    ),
                    after: updates.deletedMessageRetentionMinutes,
                });
        }

        if (changes.length > 0) {
            await this.serverAuditLogService.createAndBroadcast({
                serverId: serverId,
                actorId: userId,
                actionType: 'update_server',
                targetId: serverId,
                targetType: 'server',
                changes,
            });
        }

        await this.discoveryService.refreshServer(serverId);

        return server;
    }

    @Delete(':serverId/deleted-messages')
    @ApiOperation({ summary: 'Permanently delete all deleted server messages' })
    @ApiOkResponse({ description: 'Deleted server messages were purged' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @NoBot()
    public async flushDeletedMessages(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<{ message: string; deletedCount: number }> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        const deletedCount =
            await this.messageRepo.hardDeleteDeletedByServerId(serverId);

        if (deletedCount > 0) {
            this.wsServer.broadcastToServer(serverId, {
                type: 'server_deleted_messages_flushed',
                payload: { serverId },
            });
            await this.serverAuditLogService.createAndBroadcast({
                serverId,
                actorId: userId,
                actionType: 'flush_deleted_messages',
                targetId: serverId,
                targetType: 'server',
                metadata: { deletedCount },
            });
        }

        return { message: 'Deleted messages flushed', deletedCount };
    }

    @Get(':serverId/discovery-status')
    @ApiOperation({ summary: 'Get server discovery eligibility status' })
    @ApiResponse({ status: 200, type: ServerDiscoveryStatusDTO })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server Not Found' })
    public async getDiscoveryStatus(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<ServerDiscoveryStatusDTO> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        return await this.discoveryService.getStatus(serverId);
    }

    @Post(':serverId/roles/default')
    @ApiOperation({ summary: 'Set default role' })
    @ApiResponse({ status: 201, type: SetDefaultRoleResponseDTO })
    @ApiResponse({ status: 400, description: 'Bad Request' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server or role not found' })
    public async setDefaultRole(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
        @Body() body: SetDefaultRoleRequestDTO,
    ): Promise<{ defaultRoleId: string | null }> {
        const { roleId } = body;

        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        if (roleId !== null && roleId !== '') {
            const role = await this.roleRepo.findById(roleId);
            if (role === null) {
                throw new ApiError(404, ErrorMessages.ROLE.NOT_FOUND);
            }
            if (role.serverId.toString() !== serverId) {
                throw new ApiError(400, ErrorMessages.ROLE.NOT_IN_SERVER);
            }
            if (role.name.trim().toLowerCase() === '@everyone') {
                throw new ApiError(
                    400,
                    ErrorMessages.ROLE.CANNOT_SET_EVERYONE_DEFAULT,
                );
            }
        }

        const existingServer = await this.serverRepo.findById(serverId);
        const server = await this.serverRepo.update(serverId, {
            defaultRoleId:
                roleId !== null && roleId !== '' ? roleId : undefined,
        });

        if (server !== null) {
            this.permissionService.invalidateCache(serverId);
            this.wsServer.broadcastToServer(serverId.toString(), {
                type: 'server_updated',
                payload: {
                    serverId,
                    server,
                    senderId: userId,
                },
            });

            await this.serverAuditLogService.createAndBroadcast({
                serverId: serverId,
                actorId: userId,
                actionType: 'update_server',
                targetId: serverId,
                targetType: 'server',
                changes: [
                    {
                        field: 'defaultRoleId',
                        before:
                            existingServer?.defaultRoleId !== undefined
                                ? existingServer.defaultRoleId.toString()
                                : null,
                        after: roleId,
                    },
                ],
            });
        }

        return { defaultRoleId: roleId };
    }

    @Post(':serverId/verification-request')
    @ApiOperation({ summary: 'Apply for server verification' })
    @ApiResponse({
        status: 201,
        type: ServerVerificationResponseDTO,
        description: 'Verification requested',
    })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server Not Found' })
    public async requestVerification(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<{ message: string }> {
        const server = await this.serverRepo.findById(serverId);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        if (server.ownerId.toString() !== userId) {
            throw new ApiError(
                403,
                'Only the server owner can apply for verification.',
            );
        }

        if (server.verified === true || server.verificationRequested === true) {
            return { message: 'Already verified or request pending.' };
        }

        await this.serverRepo.update(serverId, {
            verificationRequested: true,
        });
        await this.serverAuditLogService.createAndBroadcast({
            serverId: serverId,
            actorId: userId,
            actionType: 'request_server_verification',
            targetId: serverId,
            targetType: 'server',
            changes: [
                { field: 'verificationRequested', before: false, after: true },
            ],
        });
        return { message: 'Verification requested' };
    }

    @Delete(':serverId')
    @ApiOperation({ summary: 'Delete server' })
    @ApiOkResponse({
        type: ServerDeleteResponseDTO,
        description: 'Server deleted',
    })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server Not Found' })
    public async deleteServer(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<{ message: string }> {
        const server = await this.serverRepo.findById(serverId);
        if (server === null) {
            throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
        }

        if (server.ownerId.toString() !== userId) {
            throw new ApiError(403, ErrorMessages.SERVER.ONLY_OWNER_DELETE);
        }

        await this.serverRepo.delete(serverId);
        await this.channelRepo.deleteByServerId(serverId);
        await this.serverMemberRepo.deleteByServerId(serverId);
        await this.roleRepo.deleteByServerId(serverId);
        await this.inviteRepo.deleteByServerId(serverId);
        await this.vanityLinkRepo.deleteByServerId(serverId);
        await this.messageRepo.deleteByServerId(serverId);
        await this.discoveryService.removeServer(serverId);

        this.wsServer.broadcastToServer(serverId.toString(), {
            type: 'server_deleted',
            payload: { serverId, senderId: userId },
        });

        await this.serverAuditLogService.createAndBroadcast({
            serverId: serverId,
            actorId: userId,
            actionType: 'delete_server',
            targetId: serverId,
            targetType: 'server',
            changes: [{ field: 'status', before: 'active', after: 'deleted' }],
        });

        return { message: 'Server deleted' };
    }

    @Post(':serverId/icon')
    @ApiOperation({ summary: 'Upload server icon' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: {
                icon: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @UseInterceptors(
        FileInterceptor('icon', {
            storage,
            fileFilter: imageFileFilter,
            limits: imageUploadLimits,
        }),
    )
    @ApiResponse({ status: 201, type: UploadIconResponseDTO })
    @ApiResponse({ status: 400, description: 'Bad Request' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    public async uploadServerIcon(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
        @UploadedFile() icon: Express.Multer.File | undefined,
    ): Promise<{ icon: string }> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        if (icon === undefined) {
            throw new ApiError(400, ErrorMessages.FILE.NO_FILE_UPLOADED);
        }

        const ext = icon.mimetype === 'image/gif' ? 'gif' : 'png';
        const filename = `${serverId}-${Date.now()}.${ext}`;
        const filepath = path.join(this.UPLOADS_DIR, filename);

        try {
            const input = icon.path || icon.buffer;
            if (input === '') {
                throw new ApiError(500, ErrorMessages.FILE.DATA_MISSING);
            }

            await processAndSaveImage(
                input,
                filepath,
                ImagePresets.serverIcon(ext === 'gif'),
            );

            const iconUrl = `/api/v1/servers/icon/${filename}`;
            const existingServer = await this.serverRepo.findById(serverId);
            const updatedServer = await this.serverRepo.update(serverId, {
                icon: iconUrl,
            });
            if (updatedServer === null) {
                throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
            }

            this.wsServer.broadcastToServer(serverId.toString(), {
                type: 'server_icon_updated',
                payload: {
                    serverId,
                    icon: iconUrl,
                    senderId: userId,
                },
            });

            await this.serverAuditLogService.createAndBroadcast({
                serverId: serverId,
                actorId: userId,
                actionType: 'update_server',
                targetId: serverId,
                targetType: 'server',
                changes: [
                    {
                        field: 'icon',
                        before: existingServer?.icon ?? null,
                        after: iconUrl,
                    },
                ],
            });

            await this.discoveryService.refreshServer(serverId);

            return { icon: iconUrl };
        } finally {
            if (icon.path !== '' && fs.existsSync(icon.path) === true) {
                fs.unlinkSync(icon.path);
            }
        }
    }

    @Post(':serverId/banner')
    @ApiOperation({ summary: 'Upload server banner' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: {
                banner: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @UseInterceptors(
        FileInterceptor('banner', {
            storage,
            fileFilter: imageFileFilter,
            limits: imageUploadLimits,
        }),
    )
    @ApiResponse({ status: 201, type: UploadBannerResponseDTO })
    @ApiResponse({ status: 400, description: 'Bad Request' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    public async uploadServerBanner(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
        @UploadedFile() banner: Express.Multer.File | undefined,
    ): Promise<{ banner: string }> {
        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        if (banner === undefined) {
            throw new ApiError(400, ErrorMessages.FILE.NO_FILE_UPLOADED);
        }

        const ext = banner.mimetype === 'image/gif' ? 'gif' : 'png';
        const filename = `${serverId}-banner-${Date.now()}.${ext}`;
        const filepath = path.join(this.UPLOADS_DIR, filename);

        try {
            const input = banner.path || banner.buffer;
            if (input === '') {
                throw new ApiError(500, ErrorMessages.FILE.DATA_MISSING);
            }

            await processAndSaveImage(
                input,
                filepath,
                ImagePresets.serverBanner(ext === 'gif'),
            );

            const bannerUrl = `/api/v1/servers/banner/${filename}`;
            const existingServer = await this.serverRepo.findById(serverId);
            const updatedServer = await this.serverRepo.update(serverId, {
                banner: { type: 'image', value: bannerUrl },
            });
            if (updatedServer === null) {
                throw new ApiError(404, ErrorMessages.SERVER.NOT_FOUND);
            }

            this.wsServer.broadcastToServer(serverId.toString(), {
                type: 'server_banner_updated',
                payload: {
                    serverId,
                    banner: { type: 'image', value: bannerUrl },
                    senderId: userId,
                },
            });

            await this.serverAuditLogService.createAndBroadcast({
                serverId: serverId,
                actorId: userId,
                actionType: 'update_server',
                targetId: serverId,
                targetType: 'server',
                changes: [
                    {
                        field: 'banner',
                        before: existingServer?.banner ?? null,
                        after: bannerUrl,
                    },
                ],
            });

            await this.discoveryService.refreshServer(serverId);

            return { banner: bannerUrl };
        } finally {
            if (banner.path !== '' && fs.existsSync(banner.path) === true) {
                fs.unlinkSync(banner.path);
            }
        }
    }
    @Patch(':serverId/default-role')
    @ApiOperation({ summary: 'Update server default role' })
    @ApiResponse({ status: 200, type: SetDefaultRoleResponseDTO })
    @ApiResponse({ status: 400, description: 'Bad Request' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    @ApiResponse({ status: 404, description: 'Server or role not found' })
    public async updateDefaultRole(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
        @Body() body: UpdateDefaultRoleRequestDTO,
    ): Promise<{ defaultRoleId: string | null }> {
        const { roleId } = body;

        await this.permissionService.requirePermission(
            serverId,
            userId,
            'manageServer',
            new ApiError(403, ErrorMessages.SERVER.NO_PERMISSION_MANAGE),
        );

        if (roleId !== '') {
            const role = await this.roleRepo.findById(roleId);
            if (role === null) {
                throw new ApiError(404, ErrorMessages.ROLE.NOT_FOUND);
            }
            if (role.serverId.toString() !== serverId) {
                throw new ApiError(400, ErrorMessages.ROLE.NOT_IN_SERVER);
            }
            if (role.name.trim().toLowerCase() === '@everyone') {
                throw new ApiError(
                    400,
                    ErrorMessages.ROLE.CANNOT_SET_EVERYONE_DEFAULT,
                );
            }
        }

        const existingServer = await this.serverRepo.findById(serverId);
        const server = await this.serverRepo.update(serverId, {
            defaultRoleId: roleId !== '' ? roleId : undefined,
        });

        if (server !== null) {
            this.wsServer.broadcastToServer(serverId, {
                type: 'server_updated',
                payload: {
                    serverId,
                    server,
                },
            });

            await this.serverAuditLogService.createAndBroadcast({
                serverId: serverId,
                actorId: userId,
                actionType: 'update_server',
                targetId: serverId,
                targetType: 'server',
                changes: [
                    {
                        field: 'defaultRoleId',
                        before:
                            existingServer?.defaultRoleId !== undefined
                                ? existingServer.defaultRoleId.toString()
                                : null,
                        after: roleId,
                    },
                ],
            });
        }

        return { defaultRoleId: roleId };
    }

    @Get(':serverId/voice-states')
    @ApiOperation({ summary: 'Get current voice states' })
    @ApiOkResponse({
        type: VoiceStatesResponseDTO,
        description: 'Voice states map',
    })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    public async getVoiceStates(
        @Param('serverId') serverId: string,
        @CurrentUser('id') userId: string,
    ): Promise<Record<string, string[]>> {
        const member = await this.serverMemberRepo.findByServerAndUser(
            serverId,
            userId,
        );
        if (member === null) {
            throw new ApiError(403, ErrorMessages.SERVER.NOT_MEMBER);
        }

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
                                    serverId,
                                    userId,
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
            this.logger.error(
                '[ServerController] Failed to fetch voice states for getVoiceStates:',
                error,
            );
        }

        return voiceStates;
    }
}
