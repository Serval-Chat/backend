import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { generateSnowflakeId } from '@/utils/snowflake';

import { BotController } from './BotController';

const OWNER_ID = new Types.ObjectId().toHexString();
const BOT_USER_ID = new Types.ObjectId().toHexString();
const SERVER_ID = generateSnowflakeId();

const mockWsServer = {
    broadcastToServer: jest.fn(),
    subscribeUserToServer: jest.fn(),
};
const mockSlashCommandRepo = {
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    findById: jest.fn(),
    findByBotId: jest.fn().mockResolvedValue([]),
    findAll: jest.fn().mockResolvedValue([]),
    deleteByBotId: jest.fn().mockResolvedValue(0),
};

const mockUserRepo = {
    findById: jest.fn(),
    findByUsername: jest.fn(),
    create: jest.fn(),
    updateProfileFields: jest.fn(),
    update: jest.fn(),
    updateProfilePicture: jest.fn(),
    updateBanner: jest.fn(),
    updateDecoration: jest.fn(),
};

const mockServerMemberRepo = {
    findServerIdsByUserId: jest.fn().mockResolvedValue([]),
    countByUserId: jest.fn(),
    findByServerAndUser: jest.fn(),
    create: jest.fn(),
};

const mockRoleRepo = {
    create: jest.fn(),
    findById: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    findMaxPositionByServerId: jest.fn(),
    findByServerId: jest.fn(),
    findEveryoneRole: jest.fn(),
};

const mockPermissionService = {
    invalidateCache: jest.fn(),
    hasPermission: jest.fn(),
};

const mockBotRepo = {
    findByClientId: jest.fn(),
    findByClientIdWithUser: jest.fn(),
    updateVerification: jest.fn(),
};

const mockServerRepo = {
    findById: jest.fn(),
};

const mockServerBanRepo = {
    findByServerAndUser: jest.fn(),
};

let controller: BotController;

beforeEach(() => {
    jest.clearAllMocks();
    controller = new BotController(
        mockWsServer as never,
        mockSlashCommandRepo as never,
        mockUserRepo as never,
        mockServerMemberRepo as never,
        mockRoleRepo as never,
        mockPermissionService as never,
        mockBotRepo as never,
        mockServerRepo as never,
        mockServerBanRepo as never,
    );
});

describe('getPublicInfo', () => {
    it('throws NotFoundException when bot does not exist', async () => {
        mockBotRepo.findByClientIdWithUser.mockResolvedValue(null);
        await expect(
            controller.getPublicInfo('0123456789abcdef0123456789abcdef'),
        ).rejects.toThrow(NotFoundException);
    });

    it('returns public bot info including server count and defaults verified to false when unset', async () => {
        const botUserOid = new Types.ObjectId();
        mockBotRepo.findByClientIdWithUser.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            botPermissions: { readMessages: true, sendMessages: false },
            userId: botUserOid.toHexString(),
            userIdUser: {
                snowflakeId: botUserOid.toHexString(),
                username: 'mybot',
                displayName: 'My Bot',
                bio: 'A bot',
                profilePicture: undefined,
            },
        });
        mockServerMemberRepo.countByUserId.mockResolvedValue(7);

        const result = await controller.getPublicInfo(
            '0123456789abcdef0123456789abcdef',
        );

        expect(result.clientId).toBe('0123456789abcdef0123456789abcdef');
        expect(result.username).toBe('mybot');
        expect(result.displayName).toBe('My Bot');
        expect(result.serverCount).toBe(7);
        expect(result.verified).toBe(false);
    });

    it('surfaces verified: true for a verified bot', async () => {
        const botUserOid = new Types.ObjectId();
        mockBotRepo.findByClientIdWithUser.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            botPermissions: { readMessages: true, sendMessages: false },
            userId: botUserOid.toHexString(),
            verified: true,
            userIdUser: {
                snowflakeId: botUserOid.toHexString(),
                username: 'mybot',
            },
        });
        mockServerMemberRepo.countByUserId.mockResolvedValue(0);

        const result = await controller.getPublicInfo(
            '0123456789abcdef0123456789abcdef',
        );

        expect(result.verified).toBe(true);
    });
});

describe('authorizeToServer', () => {
    const req = { user: { id: OWNER_ID } } as never;

    it('throws BadRequestException for invalid serverId', async () => {
        await expect(
            controller.authorizeToServer(
                req,
                '0123456789abcdef0123456789abcdef',
                {
                    serverId: 'not-an-objectid',
                },
            ),
        ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when bot does not exist', async () => {
        mockBotRepo.findByClientId.mockResolvedValue(null);
        await expect(
            controller.authorizeToServer(
                req,
                '0123456789abcdef0123456789abcdef',
                { serverId: SERVER_ID },
            ),
        ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when bot lacks joinServers permission', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            userId: new Types.ObjectId(BOT_USER_ID),
            ownerId: new Types.ObjectId(OWNER_ID),
            botPermissions: { joinServers: false },
        });
        await expect(
            controller.authorizeToServer(
                req,
                '0123456789abcdef0123456789abcdef',
                { serverId: SERVER_ID },
            ),
        ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when server does not exist', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            userId: new Types.ObjectId(BOT_USER_ID),
            botPermissions: { joinServers: true },
        });
        mockServerRepo.findById.mockResolvedValue(null);

        await expect(
            controller.authorizeToServer(
                req,
                '0123456789abcdef0123456789abcdef',
                { serverId: SERVER_ID },
            ),
        ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when caller is not a server member', async () => {
        const otherOwnerId = new Types.ObjectId().toHexString();
        const callerReq = { user: { id: OWNER_ID } } as never;

        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            userId: new Types.ObjectId(BOT_USER_ID),
            botPermissions: { joinServers: true },
        });
        mockServerRepo.findById.mockResolvedValue({
            _id: new Types.ObjectId(),
            name: 'Test Server',
            ownerId: new Types.ObjectId(otherOwnerId),
            deletedAt: undefined,
        });
        mockServerMemberRepo.findByServerAndUser.mockResolvedValue(null);

        await expect(
            controller.authorizeToServer(
                callerReq,
                '0123456789abcdef0123456789abcdef',
                { serverId: SERVER_ID },
            ),
        ).rejects.toThrow(ForbiddenException);
    });

    it('throws ConflictException when bot is already in the server', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            userId: new Types.ObjectId(BOT_USER_ID),
            botPermissions: { joinServers: true },
        });
        mockServerRepo.findById.mockResolvedValue({
            _id: new Types.ObjectId(),
            name: 'Test Server',
            ownerId: new Types.ObjectId(OWNER_ID),
            deletedAt: undefined,
        });
        mockServerMemberRepo.findByServerAndUser.mockResolvedValue({
            _id: new Types.ObjectId(),
        });

        await expect(
            controller.authorizeToServer(
                req,
                '0123456789abcdef0123456789abcdef',
                { serverId: SERVER_ID },
            ),
        ).rejects.toThrow(ConflictException);
    });

    it('throws ForbiddenException when bot is banned from the server', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            userId: new Types.ObjectId(BOT_USER_ID),
            botPermissions: { joinServers: true },
        });
        mockServerRepo.findById.mockResolvedValue({
            _id: new Types.ObjectId(),
            name: 'Test Server',
            ownerId: new Types.ObjectId(OWNER_ID),
            deletedAt: undefined,
        });
        mockServerMemberRepo.findByServerAndUser.mockResolvedValue(null);
        mockServerBanRepo.findByServerAndUser.mockResolvedValue({
            _id: new Types.ObjectId(),
        });

        await expect(
            controller.authorizeToServer(
                req,
                '0123456789abcdef0123456789abcdef',
                { serverId: SERVER_ID },
            ),
        ).rejects.toThrow(ForbiddenException);
    });

    it('adds bot to server and broadcasts member_added event on success', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: '0123456789abcdef0123456789abcdef',
            userId: new Types.ObjectId(BOT_USER_ID),
            botPermissions: { joinServers: true },
        });
        mockServerRepo.findById.mockResolvedValue({
            _id: new Types.ObjectId(),
            name: 'Test Server',
            ownerId: new Types.ObjectId(OWNER_ID),
            deletedAt: undefined,
            defaultRoleId: undefined,
        });
        mockServerMemberRepo.findByServerAndUser.mockResolvedValue(null);
        mockServerBanRepo.findByServerAndUser.mockResolvedValue(null);
        mockRoleRepo.findEveryoneRole.mockResolvedValue(null);
        mockUserRepo.findById.mockResolvedValue({ username: 'testbot' });
        mockRoleRepo.findMaxPositionByServerId.mockResolvedValue({
            position: 1,
        });
        mockRoleRepo.create.mockResolvedValue({
            _id: new Types.ObjectId(),
            name: 'testbot',
            managed: true,
        });
        mockServerMemberRepo.create.mockResolvedValue({});

        const result = await controller.authorizeToServer(
            req,
            '0123456789abcdef0123456789abcdef',
            {
                serverId: SERVER_ID,
            },
        );

        expect(result).toEqual({
            serverId: SERVER_ID,
            serverName: 'Test Server',
        });
        expect(mockServerMemberRepo.create).toHaveBeenCalledWith(
            expect.objectContaining({
                serverId: expect.any(String),
                userId: expect.any(String),
            }),
        );
        expect(mockWsServer.broadcastToServer).toHaveBeenCalledWith(
            SERVER_ID,
            expect.objectContaining({ type: 'member_added' }),
        );
    });
});

describe('authorizeToServer as a non-owner', () => {
    const CLIENT_ID = '0123456789abcdef0123456789abcdef';
    const MANAGER_ID = generateSnowflakeId();
    const req = { user: { id: MANAGER_ID } } as never;

    beforeEach(() => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: CLIENT_ID,
            snowflakeId: generateSnowflakeId(),
            userId: BOT_USER_ID,
            botPermissions: { joinServers: true },
        });
        mockServerRepo.findById.mockResolvedValue({
            name: 'Test Server',
            ownerId: generateSnowflakeId(),
        });
        mockServerBanRepo.findByServerAndUser.mockResolvedValue(null);
        mockRoleRepo.findEveryoneRole.mockResolvedValue(null);
        mockRoleRepo.create.mockResolvedValue({ snowflakeId: 'managed-role' });
        mockUserRepo.findById.mockResolvedValue({ username: 'testbot' });
        mockServerMemberRepo.findByServerAndUser.mockImplementation(
            async (_serverId: string, userId: string) =>
                userId === MANAGER_ID ? { userId, roles: ['some-role'] } : null,
        );
    });

    it('lets a member with manageServer add the bot', async () => {
        mockPermissionService.hasPermission.mockResolvedValue(true);

        const result = await controller.authorizeToServer(req, CLIENT_ID, {
            serverId: SERVER_ID,
        });

        expect(mockPermissionService.hasPermission).toHaveBeenCalledWith(
            SERVER_ID,
            MANAGER_ID,
            'manageServer',
        );
        expect(result).toEqual({
            serverId: SERVER_ID,
            serverName: 'Test Server',
        });
        expect(mockServerMemberRepo.create).toHaveBeenCalled();
    });

    it('rejects a member without manageServer', async () => {
        mockPermissionService.hasPermission.mockResolvedValue(false);

        await expect(
            controller.authorizeToServer(req, CLIENT_ID, {
                serverId: SERVER_ID,
            }),
        ).rejects.toThrow('Manage Server permission required');
        expect(mockServerMemberRepo.create).not.toHaveBeenCalled();
    });
});

describe('requestVerification', () => {
    const req = { user: { id: OWNER_ID } } as never;
    const CLIENT_ID = '0123456789abcdef0123456789abcdef';

    it('throws NotFoundException when bot does not exist', async () => {
        mockBotRepo.findByClientId.mockResolvedValue(null);

        await expect(
            controller.requestVerification(req, CLIENT_ID),
        ).rejects.toThrow(NotFoundException);
        expect(mockBotRepo.updateVerification).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when caller is not the owner', async () => {
        const otherOwnerId = new Types.ObjectId().toHexString();
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: CLIENT_ID,
            ownerId: new Types.ObjectId(otherOwnerId),
            verified: false,
            verificationRequested: false,
        });

        await expect(
            controller.requestVerification(req, CLIENT_ID),
        ).rejects.toThrow(ForbiddenException);
        expect(mockBotRepo.updateVerification).not.toHaveBeenCalled();
    });

    it('is a no-op and does not touch the database when already verified', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: CLIENT_ID,
            ownerId: new Types.ObjectId(OWNER_ID),
            verified: true,
            verificationRequested: false,
        });

        const result = await controller.requestVerification(req, CLIENT_ID);

        expect(result).toEqual({
            message: 'Already verified or request pending.',
        });
        expect(mockBotRepo.updateVerification).not.toHaveBeenCalled();
    });

    it('is a no-op when a request is already pending', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: CLIENT_ID,
            ownerId: new Types.ObjectId(OWNER_ID),
            verified: false,
            verificationRequested: true,
        });

        const result = await controller.requestVerification(req, CLIENT_ID);

        expect(result).toEqual({
            message: 'Already verified or request pending.',
        });
        expect(mockBotRepo.updateVerification).not.toHaveBeenCalled();
    });

    it('sets verificationRequested to true for a fresh application', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            clientId: CLIENT_ID,
            ownerId: new Types.ObjectId(OWNER_ID),
            verified: false,
            verificationRequested: false,
        });

        const result = await controller.requestVerification(req, CLIENT_ID);

        expect(mockBotRepo.updateVerification).toHaveBeenCalledWith(CLIENT_ID, {
            verificationRequested: true,
        });
        expect(result).toEqual({ message: 'Verification requested' });
    });
});

describe('getBotServers', () => {
    const req = { user: { id: OWNER_ID } } as never;

    it('throws ForbiddenException for non-owner/non-self access', async () => {
        const otherUserId = new Types.ObjectId().toHexString();
        mockBotRepo.findByClientId.mockResolvedValue({
            _id: new Types.ObjectId(),
            clientId: '0123456789abcdef0123456789abcdef',
            ownerId: new Types.ObjectId(otherUserId),
            userId: new Types.ObjectId(BOT_USER_ID),
        });

        await expect(
            controller.getBotServers(req, '0123456789abcdef0123456789abcdef'),
        ).rejects.toThrow(ForbiddenException);
    });

    it('returns mapped server list for owner', async () => {
        mockBotRepo.findByClientId.mockResolvedValue({
            _id: new Types.ObjectId(),
            clientId: '0123456789abcdef0123456789abcdef',
            ownerId: new Types.ObjectId(OWNER_ID),
            userId: new Types.ObjectId(BOT_USER_ID),
        });
        mockServerMemberRepo.countByUserId.mockResolvedValue(5);

        const result = await controller.getBotServers(
            req,
            '0123456789abcdef0123456789abcdef',
        );
        expect(result).toEqual({ count: 5 });
    });
});
