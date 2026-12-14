import { ServerController } from '../ServerController';

describe('ServerController system channel settings', () => {
    const serverId = '1234567890123456789';
    const userId = '2234567890123456789';
    const channelId = '3234567890123456789';

    const serverRepo = { findById: jest.fn(), update: jest.fn() };
    const channelRepo = { findByIdAndServer: jest.fn() };
    const permissionService = {
        invalidateCache: jest.fn(),
        requirePermission: jest.fn().mockResolvedValue(undefined),
    };
    const wsServer = { broadcastToServer: jest.fn() };
    const auditLogService = { createAndBroadcast: jest.fn() };
    const discoveryService = { refreshServer: jest.fn() };
    const controller = new ServerController(
        serverRepo as never,
        {} as never,
        channelRepo as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        permissionService as never,
        wsServer as never,
        {} as never,
        {} as never,
        {} as never,
        auditLogService,
        {} as never,
        discoveryService as never,
    );

    beforeEach(() => {
        jest.clearAllMocks();
        serverRepo.findById.mockResolvedValue({
            id: serverId,
            ownerId: userId,
            systemChannelId: null,
            joinMessagesEnabled: true,
        });
        serverRepo.update.mockImplementation(
            async (_id, updates: Record<string, unknown>) => ({
                id: serverId,
                ...updates,
            }),
        );
        channelRepo.findByIdAndServer.mockResolvedValue({
            snowflakeId: channelId,
            serverId,
            type: 'text',
        });
    });

    it('stores a text channel of this server and audits the change', async () => {
        await controller.updateServer(serverId, userId, {
            systemChannelId: channelId,
        });

        expect(channelRepo.findByIdAndServer).toHaveBeenCalledWith(
            channelId,
            serverId,
        );
        expect(serverRepo.update).toHaveBeenCalledWith(serverId, {
            systemChannelId: channelId,
        });
        expect(auditLogService.createAndBroadcast).toHaveBeenCalledWith(
            expect.objectContaining({
                changes: [
                    {
                        field: 'systemChannelId',
                        before: null,
                        after: channelId,
                    },
                ],
            }),
        );
    });

    it('rejects a channel from another server', async () => {
        channelRepo.findByIdAndServer.mockResolvedValue(null);

        await expect(
            controller.updateServer(serverId, userId, {
                systemChannelId: channelId,
            }),
        ).rejects.toThrow('System channel is not in server');
        expect(serverRepo.update).not.toHaveBeenCalled();
    });

    it.each(['voice', 'link'])('rejects a %s channel', async (type) => {
        channelRepo.findByIdAndServer.mockResolvedValue({
            snowflakeId: channelId,
            serverId,
            type,
        });

        await expect(
            controller.updateServer(serverId, userId, {
                systemChannelId: channelId,
            }),
        ).rejects.toThrow('System channel must be a text channel');
        expect(serverRepo.update).not.toHaveBeenCalled();
    });

    it('clears the system channel with null', async () => {
        serverRepo.findById.mockResolvedValue({
            id: serverId,
            ownerId: userId,
            systemChannelId: channelId,
        });

        await controller.updateServer(serverId, userId, {
            systemChannelId: null,
        });

        expect(channelRepo.findByIdAndServer).not.toHaveBeenCalled();
        expect(serverRepo.update).toHaveBeenCalledWith(serverId, {
            systemChannelId: null,
        });
    });

    it('toggles join messages and audits the change', async () => {
        await controller.updateServer(serverId, userId, {
            joinMessagesEnabled: false,
        });

        expect(serverRepo.update).toHaveBeenCalledWith(serverId, {
            joinMessagesEnabled: false,
        });
        expect(auditLogService.createAndBroadcast).toHaveBeenCalledWith(
            expect.objectContaining({
                changes: [
                    {
                        field: 'joinMessagesEnabled',
                        before: true,
                        after: false,
                    },
                ],
            }),
        );
    });

    it('toggles leave messages separately and audits the change', async () => {
        await controller.updateServer(serverId, userId, {
            leaveMessagesEnabled: false,
        });

        expect(serverRepo.update).toHaveBeenCalledWith(serverId, {
            leaveMessagesEnabled: false,
        });
        expect(auditLogService.createAndBroadcast).toHaveBeenCalledWith(
            expect.objectContaining({
                changes: [
                    {
                        field: 'leaveMessagesEnabled',
                        before: true,
                        after: false,
                    },
                ],
            }),
        );
    });
});
