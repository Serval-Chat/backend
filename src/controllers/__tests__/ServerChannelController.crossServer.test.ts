/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServerChannelController } from '../ServerChannelController';

const attackerServerId = '1111111111111111111';
const victimServerId = '2222222222222222222';
const userId = '3333333333333333333';
const victimCategoryId = '4444444444444444444';
const victimChannelId = '5555555555555555555';
const ownCategoryId = '6666666666666666666';

const victimCategory = {
    snowflakeId: victimCategoryId,
    serverId: victimServerId,
    name: 'Staff',
    position: 0,
    permissions: { everyone: { viewChannels: false } },
};
const ownCategory = {
    snowflakeId: ownCategoryId,
    serverId: attackerServerId,
    name: 'Mine',
    position: 0,
    permissions: {},
};
const victimChannel = {
    snowflakeId: victimChannelId,
    serverId: victimServerId,
    name: 'secret',
    type: 'text',
    position: 0,
    permissions: { everyone: { viewChannels: false } },
};

const scopedLookup =
    (records: { snowflakeId: string; serverId: string }[]) =>
    async (id: string, serverId?: string): Promise<any> =>
        records.find(
            (r) =>
                r.snowflakeId === id &&
                (serverId === undefined || r.serverId === serverId),
        ) ?? null;

const mockCategoryRepo = {
    findById: jest.fn(scopedLookup([victimCategory, ownCategory])),
    findByIdAndServer: jest.fn(scopedLookup([victimCategory, ownCategory])),
    findByServerId: jest.fn(async (serverId: string) =>
        [victimCategory, ownCategory].filter((c) => c.serverId === serverId),
    ),
    update: jest.fn(async (id: string, data: any) => ({
        snowflakeId: id,
        ...data,
    })),
    delete: jest.fn().mockResolvedValue(true),
};
const mockChannelRepo = {
    findById: jest.fn(scopedLookup([victimChannel])),
    findByIdAndServer: jest.fn(scopedLookup([victimChannel])),
    findByServerId: jest.fn().mockResolvedValue([]),
    update: jest.fn(),
    delete: jest.fn(),
};
const mockPermissionService = {
    requirePermission: jest.fn().mockResolvedValue(undefined),
    normalizePermissionMap: jest.fn(async (_s: string, map: any) => map),
    invalidateCache: jest.fn(),
};
const mockServerMemberRepo = {
    findByServerAndUser: jest.fn().mockResolvedValue({ userId }),
};
const mockWsServer = {
    broadcastToServer: jest.fn(),
    broadcastToServerWithPermission: jest.fn(),
};
const mockServerAuditLogService = { createAndBroadcast: jest.fn() };
const mockRoleRepo = { findByServerId: jest.fn().mockResolvedValue([]) };

const mockExportService = { handleChannelDeletion: jest.fn() };
const mockServerRepo = {
    findById: jest.fn().mockResolvedValue({ name: 'Mine' }),
};

const buildController = (): ServerChannelController =>
    new ServerChannelController(
        mockChannelRepo as any,
        mockServerMemberRepo as any,
        {} as any,
        mockCategoryRepo as any,
        {} as any,
        mockPermissionService as any,
        { error: jest.fn(), warn: jest.fn() } as any,
        mockWsServer as any,
        mockExportService as any,
        mockServerRepo as any,
        {} as any,
        mockServerAuditLogService,
        mockRoleRepo as any,
        {} as any,
    );

const openToEveryone = {
    permissions: { everyone: { viewChannels: true } },
} as any;

describe('ServerChannelController - IDs from another server', () => {
    let controller: ServerChannelController;

    beforeEach(() => {
        jest.clearAllMocks();
        controller = buildController();
    });

    const expectNoWrites = (): void => {
        expect(mockCategoryRepo.update).not.toHaveBeenCalled();
        expect(mockCategoryRepo.delete).not.toHaveBeenCalled();
        expect(mockChannelRepo.update).not.toHaveBeenCalled();
        expect(mockChannelRepo.delete).not.toHaveBeenCalled();
        expect(mockWsServer.broadcastToServer).not.toHaveBeenCalled();
    };

    it('will not rename another server’s category', async () => {
        await expect(
            controller.updateCategory(
                attackerServerId,
                victimCategoryId,
                userId,
                { name: 'pwned' },
            ),
        ).rejects.toMatchObject({ status: 404 });
        expectNoWrites();
    });

    it('will not delete another server’s category', async () => {
        await expect(
            controller.deleteCategory(
                attackerServerId,
                victimCategoryId,
                userId,
            ),
        ).rejects.toMatchObject({ status: 404 });
        expectNoWrites();
    });

    it('will not delete another server’s channel', async () => {
        await expect(
            controller.deleteChannel(attackerServerId, victimChannelId, userId),
        ).rejects.toMatchObject({ status: 404 });
        expectNoWrites();
        expect(
            mockServerAuditLogService.createAndBroadcast,
        ).not.toHaveBeenCalled();
    });

    it('will not read another server’s category permissions', async () => {
        await expect(
            controller.getCategoryPermissions(
                attackerServerId,
                victimCategoryId,
                userId,
            ),
        ).rejects.toMatchObject({ status: 404 });
    });

    it('will not rewrite another server’s category permissions', async () => {
        await expect(
            controller.updateCategoryPermissions(
                attackerServerId,
                victimCategoryId,
                userId,
                openToEveryone,
            ),
        ).rejects.toMatchObject({ status: 404 });
        expectNoWrites();
    });

    it('will not read another server’s channel permissions', async () => {
        await expect(
            controller.getChannelPermissions(
                attackerServerId,
                victimChannelId,
                userId,
            ),
        ).rejects.toMatchObject({ status: 404 });
    });

    it('will not rewrite another server’s channel permissions', async () => {
        await expect(
            controller.updateChannelPermissions(
                attackerServerId,
                victimChannelId,
                userId,
                openToEveryone,
            ),
        ).rejects.toMatchObject({ status: 404 });
        expectNoWrites();
    });

    it('reorders only the categories of the server in the URL', async () => {
        await controller.reorderCategories(attackerServerId, userId, {
            categoryPositions: [
                { categoryId: ownCategoryId, position: 3 },
                { categoryId: victimCategoryId, position: 9 },
            ],
        });

        expect(mockCategoryRepo.update).toHaveBeenCalledTimes(1);
        expect(mockCategoryRepo.update).toHaveBeenCalledWith(ownCategoryId, {
            position: 3,
        });
        expect(mockWsServer.broadcastToServer).toHaveBeenCalledWith(
            attackerServerId,
            expect.objectContaining({
                payload: expect.objectContaining({
                    categoryPositions: [
                        { categoryId: ownCategoryId, position: 3 },
                    ],
                }),
            }),
        );
    });
});
