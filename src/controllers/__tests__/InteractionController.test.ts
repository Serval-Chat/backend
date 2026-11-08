import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Types } from 'mongoose';
import { generateSnowflakeId } from '@/utils/snowflake';

import { InteractionController } from '../InteractionController';
import { IsHumanGuard } from '@/modules/auth/bot.guard';

const wsServer = {
    broadcastToUser: jest.fn(),
    broadcastToChannel: jest.fn(),
    broadcastToServerWithPermission: jest.fn(),
    broadcastToServer: jest.fn(),
};
const slashCommandRepo = {
    findByBotId: jest.fn(),
    findByNameAndBotIds: jest.fn(),
    findById: jest.fn(),
};

const permissionService = {
    hasChannelPermission: jest.fn(),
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
    getAllServerPermissions: jest.fn(),
    hasPermission: jest.fn(),
};

const serverMemberRepo = {
    findByServerAndUser: jest.fn(),
    findById: jest.fn(),
    findBotUserIds: jest.fn(),
    setTimeout: jest.fn(),
    setNickname: jest.fn(),
};
const botRepo = {
    findByUserIds: jest.fn(),
};
const userRepo = {
    findById: jest.fn(),
    findByExactName: jest.fn(),
};
const roleRepo = {
    findByIdAndServer: jest.fn(),
    findByServerIdAndNameIgnoreCase: jest.fn(),
};
const channelRepo = {
    findByIdAndServer: jest.fn(),
    findByServerIdAndNameIgnoreCase: jest.fn(),
};
const serverBanRepo = {
    findByServerAndUser: jest.fn(),
};
const muteRepo = {
    checkExpired: jest.fn().mockResolvedValue(undefined),
    findActiveByUserId: jest.fn().mockResolvedValue(null),
};

const warningRepo = {
    hasUnacknowledged: jest.fn().mockResolvedValue(false),
};

const messageRepo = {
    create: jest.fn(),
    findById: jest.fn(),
    updateMessage: jest.fn(),
};

const req = {
    user: {
        id: new Types.ObjectId().toHexString(),
        username: 'alice',
    },
} as never;

describe('InteractionController', () => {
    let controller: InteractionController;

    beforeEach(() => {
        jest.clearAllMocks();
        controller = new InteractionController(
            wsServer as never,
            slashCommandRepo as never,
            permissionService as never,
            serverMemberRepo as never,
            muteRepo as never,
            warningRepo as never,
            messageRepo as never,
            botRepo as never,
            userRepo as never,
            roleRepo as never,
            channelRepo as never,
            serverBanRepo as never,
        );
        muteRepo.findActiveByUserId.mockResolvedValue(null);
        warningRepo.hasUnacknowledged.mockResolvedValue(false);
    });

    it('marks interaction creation as human-only', () => {
        const guards =
            Reflect.getMetadata(
                GUARDS_METADATA,
                InteractionController.prototype.createInteraction,
            ) ?? [];

        expect(guards).toContain(IsHumanGuard);
    });

    it('rejects muted users before command validation', async () => {
        const userId = (req as { user: { id: string } }).user.id;
        muteRepo.findActiveByUserId.mockResolvedValue({
            _id: new Types.ObjectId(),
            userId: new Types.ObjectId(userId),
        });

        await expect(
            controller.createInteraction(req, {
                command: 'ban',
                options: [],
                serverId: new Types.ObjectId().toHexString(),
                channelId: new Types.ObjectId().toHexString(),
            }),
        ).rejects.toThrow(ForbiddenException);

        expect(serverMemberRepo.findByServerAndUser).not.toHaveBeenCalled();
        expect(slashCommandRepo.findByNameAndBotIds).not.toHaveBeenCalled();
    });

    it('rejects bot users before command validation', async () => {
        const botReq = {
            user: {
                id: new Types.ObjectId().toHexString(),
                username: 'helper-bot',
                isBot: true,
            },
        } as never;

        await expect(
            controller.createInteraction(botReq, {
                command: 'wave',
                options: [],
                serverId: new Types.ObjectId().toHexString(),
                channelId: new Types.ObjectId().toHexString(),
            }),
        ).rejects.toThrow(ForbiddenException);

        expect(muteRepo.findActiveByUserId).not.toHaveBeenCalled();
        expect(serverMemberRepo.findByServerAndUser).not.toHaveBeenCalled();
        expect(slashCommandRepo.findByNameAndBotIds).not.toHaveBeenCalled();
    });

    it('rejects createInteraction when required option is missing', async () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const botUserId = generateSnowflakeId();
        const botId = generateSnowflakeId();

        serverMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: 'member',
        });
        serverMemberRepo.findBotUserIds.mockResolvedValue([botUserId]);
        botRepo.findByUserIds.mockResolvedValue([
            { snowflakeId: botId, userId: botUserId },
        ]);
        permissionService.hasChannelPermission.mockResolvedValue(true);
        slashCommandRepo.findByNameAndBotIds.mockResolvedValue({
            snowflakeId: generateSnowflakeId(),
            botId,
            name: 'ban',
            description: 'Ban',
            options: [{ name: 'target', type: 3, required: true }],
            shouldReply: false,
        });

        await expect(
            controller.createInteraction(req, {
                command: 'ban',
                options: [],
                serverId,
                channelId,
            }),
        ).rejects.toThrow(BadRequestException);
    });

    it('creates invocation message and broadcasts when shouldReply is true', async () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const botUserId = generateSnowflakeId();
        const botId = generateSnowflakeId();
        const invocationId = generateSnowflakeId();

        serverMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: 'member',
        });
        serverMemberRepo.findBotUserIds.mockResolvedValue([botUserId]);
        botRepo.findByUserIds.mockResolvedValue([
            { snowflakeId: botId, userId: botUserId },
        ]);
        permissionService.hasChannelPermission.mockResolvedValue(true);
        slashCommandRepo.findByNameAndBotIds.mockResolvedValue({
            snowflakeId: generateSnowflakeId(),
            botId,
            name: 'wave',
            description: 'Wave',
            options: [{ name: 'target', type: 3, required: false }],
            shouldReply: true,
        });
        messageRepo.create.mockResolvedValue({
            snowflakeId: invocationId,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
        });

        const res = await controller.createInteraction(req, {
            command: 'wave',
            options: [{ name: 'target', value: 'u1' }],
            serverId,
            channelId,
        });

        expect(res).toEqual({ success: true });
        expect(messageRepo.create).toHaveBeenCalled();
        expect(wsServer.broadcastToChannel).toHaveBeenCalledWith(
            channelId,
            expect.objectContaining({
                type: 'message_server',
                payload: expect.objectContaining({
                    interaction: expect.objectContaining({ command: 'wave' }),
                }),
            }),
        );
    });

    it('resolves command by commandId and sends the interaction to that bot only', async () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const botUserId = generateSnowflakeId();
        const botId = generateSnowflakeId();
        const commandId = generateSnowflakeId();

        serverMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: 'member',
        });
        serverMemberRepo.findBotUserIds.mockResolvedValue([botUserId]);
        botRepo.findByUserIds.mockResolvedValue([
            { snowflakeId: botId, userId: botUserId },
        ]);
        permissionService.hasChannelPermission.mockResolvedValue(true);
        slashCommandRepo.findById.mockResolvedValue({
            snowflakeId: commandId,
            botId,
            name: 'wave',
            description: 'Wave',
            options: [],
            shouldReply: false,
        });

        const res = await controller.createInteraction(req, {
            command: 'wave',
            commandId,
            options: [],
            serverId,
            channelId,
        });

        expect(res).toEqual({ success: true });
        expect(slashCommandRepo.findById).toHaveBeenCalledWith(commandId);
        expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
            botUserId,
            expect.objectContaining({
                type: 'interaction_create_server',
                payload: expect.objectContaining({
                    command: 'wave',
                    commandId,
                }),
            }),
        );
        expect(wsServer.broadcastToServerWithPermission).not.toHaveBeenCalled();
    });

    it('rejects commandId when the owning bot is not in the server', async () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const botUserId = generateSnowflakeId();
        const serverBotId = generateSnowflakeId();
        const otherBotId = generateSnowflakeId();
        const commandId = generateSnowflakeId();

        serverMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: 'member',
        });
        serverMemberRepo.findBotUserIds.mockResolvedValue([botUserId]);
        botRepo.findByUserIds.mockResolvedValue([
            { snowflakeId: serverBotId, userId: botUserId },
        ]);
        permissionService.hasChannelPermission.mockResolvedValue(true);
        slashCommandRepo.findById.mockResolvedValue({
            snowflakeId: commandId,
            botId: otherBotId,
            name: 'wave',
            description: 'Wave',
            options: [],
            shouldReply: false,
        });

        await expect(
            controller.createInteraction(req, {
                command: 'wave',
                commandId,
                options: [],
                serverId,
                channelId,
            }),
        ).rejects.toThrow(BadRequestException);

        expect(wsServer.broadcastToUser).not.toHaveBeenCalled();
        expect(wsServer.broadcastToServerWithPermission).not.toHaveBeenCalled();
    });

    it('sends valid message button clicks only to the bot message author', async () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const messageId = generateSnowflakeId();
        const botUserId = new Types.ObjectId();

        serverMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: 'member',
        });
        permissionService.hasChannelPermission.mockResolvedValue(true);
        messageRepo.findById.mockResolvedValue({
            _id: new Types.ObjectId(),
            snowflakeId: messageId,
            senderId: botUserId,
            serverId,
            channelId,
            components: [
                {
                    type: 'button',
                    style: 'primary',
                    custom_id: 'cool',
                },
            ],
        });
        userRepo.findById.mockResolvedValue({ _id: botUserId, isBot: true });
        permissionService.getAllServerPermissions.mockResolvedValue({
            sendMessages: true,
        });

        await expect(
            controller.createComponentInteraction(req, {
                serverId,
                channelId,
                messageId,
                componentIndex: 0,
                customId: 'cool',
            }),
        ).resolves.toEqual({ success: true });

        expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
            botUserId.toString(),
            expect.objectContaining({
                type: 'component_interaction_create_server',
                payload: expect.objectContaining({
                    componentType: 'button',
                    customId: 'cool',
                    messageId,
                    componentIndex: 0,
                    senderId: (req as { user: { id: string } }).user.id,
                    senderPermissions: { sendMessages: true },
                }),
            }),
        );
    });

    it('rejects missing message buttons', async () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const messageId = new Types.ObjectId().toHexString();

        serverMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: 'member',
        });
        permissionService.hasChannelPermission.mockResolvedValue(true);
        messageRepo.findById.mockResolvedValue({
            _id: new Types.ObjectId(messageId),
            senderId: new Types.ObjectId(),
            serverId,
            channelId,
            components: [],
        });

        await expect(
            controller.createComponentInteraction(req, {
                serverId,
                channelId,
                messageId,
                componentIndex: 0,
                customId: 'missing',
            }),
        ).rejects.toThrow(BadRequestException);
    });

    describe('system commands', () => {
        const serverId = generateSnowflakeId();
        const channelId = generateSnowflakeId();
        const actorId = generateSnowflakeId();
        const targetId = generateSnowflakeId();
        const invocationId = generateSnowflakeId();

        const run = (
            command: string,
            options: { name: string; value: string }[],
        ) =>
            controller['handleSystemCommand'](
                actorId,
                serverId,
                channelId,
                command,
                options,
                invocationId,
            );

        beforeEach(() => {
            permissionService.hasPermission.mockResolvedValue(true);
            serverMemberRepo.findByServerAndUser.mockResolvedValue({
                userId: targetId,
            });
            userRepo.findById.mockImplementation(async (id: string) => ({
                snowflakeId: id,
                username: id === targetId ? 'target' : 'actor',
            }));
        });

        it('times out a member found by exact name and announces it', async () => {
            userRepo.findByExactName.mockResolvedValue([
                { snowflakeId: targetId },
            ]);
            serverMemberRepo.setTimeout.mockResolvedValue({
                serverId,
                userId: targetId,
                roles: [],
            });

            await run('timeout', [
                { name: 'user', value: 'Target' },
                { name: 'duration', value: '10' },
            ]);

            expect(userRepo.findByExactName).toHaveBeenCalledWith('Target');
            expect(serverMemberRepo.setTimeout).toHaveBeenCalledWith(
                serverId,
                targetId,
                expect.any(Date),
            );
            expect(wsServer.broadcastToServer).toHaveBeenCalledWith(
                serverId,
                expect.objectContaining({ type: 'member_updated' }),
            );
            expect(messageRepo.updateMessage).toHaveBeenCalledWith(
                invocationId,
                {
                    text: expect.stringContaining(
                        '**target** has been timed out for 10 minutes',
                    ),
                },
            );
        });

        it('clears a timeout by user id', async () => {
            serverMemberRepo.setTimeout.mockResolvedValue(null);

            await run('untimeout', [{ name: 'user', value: targetId }]);

            expect(serverMemberRepo.setTimeout).toHaveBeenCalledWith(
                serverId,
                targetId,
                null,
            );
            expect(messageRepo.updateMessage).toHaveBeenCalledWith(
                invocationId,
                { text: 'Timeout removed from **target**.' },
            );
        });

        it('clears your own nickname without needing moderateMembers', async () => {
            permissionService.hasPermission.mockResolvedValue(false);
            serverMemberRepo.setNickname.mockResolvedValue(null);

            await run('nick', [{ name: 'nickname', value: '   ' }]);

            expect(permissionService.hasPermission).not.toHaveBeenCalled();
            expect(serverMemberRepo.findByServerAndUser).toHaveBeenCalledWith(
                serverId,
                actorId,
            );
            expect(serverMemberRepo.setNickname).toHaveBeenCalledWith(
                serverId,
                actorId,
                null,
            );
        });

        it('reports users who are not in the server', async () => {
            serverMemberRepo.findByServerAndUser.mockResolvedValue(null);

            await run('untimeout', [{ name: 'user', value: targetId }]);

            expect(serverMemberRepo.setTimeout).not.toHaveBeenCalled();
            expect(wsServer.broadcastToUser).toHaveBeenCalledWith(
                actorId,
                expect.objectContaining({
                    payload: expect.objectContaining({
                        text: `User "${targetId}" not found in this server.`,
                    }),
                }),
            );
        });
    });

    describe('option resolvers', () => {
        const serverId = generateSnowflakeId();

        it('prefers a same-named user who is a member, then one who is banned', async () => {
            const [stranger, banned, member] = ['u1', 'u2', 'u3'].map((id) => ({
                snowflakeId: id,
                username: 'sam',
            }));
            userRepo.findByExactName.mockResolvedValue([
                stranger,
                banned,
                member,
            ]);
            serverMemberRepo.findByServerAndUser.mockImplementation(
                async (_s: string, userId: string) =>
                    userId === 'u3' ? { userId } : null,
            );
            serverBanRepo.findByServerAndUser.mockImplementation(
                async (_s: string, userId: string) =>
                    userId === 'u2' ? { userId } : null,
            );

            await expect(
                controller['resolveUser'](serverId, 'Sam'),
            ).resolves.toMatchObject({ id: 'u3' });

            serverMemberRepo.findByServerAndUser.mockResolvedValue(null);
            await expect(
                controller['resolveUser'](serverId, 'Sam'),
            ).resolves.toMatchObject({ id: 'u2' });
        });

        it('resolves channels and roles by id within the server, or by name', async () => {
            const channelId = generateSnowflakeId();
            const roleId = generateSnowflakeId();
            channelRepo.findByIdAndServer.mockResolvedValue({
                snowflakeId: channelId,
                name: 'general',
                type: 'text',
            });
            channelRepo.findByServerIdAndNameIgnoreCase.mockResolvedValue({
                snowflakeId: channelId,
                name: 'general',
                type: 'text',
            });
            roleRepo.findByIdAndServer.mockResolvedValue({
                snowflakeId: roleId,
                name: 'Mods',
                color: null,
            });
            roleRepo.findByServerIdAndNameIgnoreCase.mockResolvedValue(null);

            await expect(
                controller['resolveChannel'](serverId, channelId),
            ).resolves.toEqual({
                id: channelId,
                name: 'general',
                type: 'text',
            });
            expect(channelRepo.findByIdAndServer).toHaveBeenCalledWith(
                channelId,
                serverId,
            );
            await controller['resolveChannel'](serverId, 'General');
            expect(
                channelRepo.findByServerIdAndNameIgnoreCase,
            ).toHaveBeenCalledWith(serverId, 'General');

            await expect(
                controller['resolveRole'](serverId, `<roleid:'${roleId}'>`),
            ).resolves.toEqual({ id: roleId, name: 'Mods', color: null });
            await expect(
                controller['resolveRole'](serverId, 'nobody'),
            ).rejects.toThrow('Role "nobody" not found in this server');
        });
    });
});
