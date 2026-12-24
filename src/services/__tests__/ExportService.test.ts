/* eslint-disable @typescript-eslint/no-explicit-any */
import type { IExportJob } from '@/models/ExportJob';
import { ExportService } from '../ExportService';

const attackerServerId = '1111111111111111111';
const victimServerId = '2222222222222222222';
const userId = '3333333333333333333';
const victimChannelId = '5555555555555555555';
const dmChannelId = '7777777777777777777';

const channels = [
    { snowflakeId: victimChannelId, serverId: victimServerId, name: 'secret' },
    { snowflakeId: dmChannelId, type: 'dm' },
] as { snowflakeId: string; serverId?: string; name?: string }[];

const mockChannelRepo = {
    findById: jest.fn(
        async (id: string) =>
            channels.find((c) => c.snowflakeId === id) ?? null,
    ),
    findByIdAndServer: jest.fn(
        async (id: string, serverId: string) =>
            channels.find(
                (c) => c.snowflakeId === id && c.serverId === serverId,
            ) ?? null,
    ),
    update: jest.fn(),
};
const mockExportJobRepo = {
    create: jest.fn(async (data: any) => ({ snowflakeId: '9', ...data })),
    findLatestByChannel: jest.fn().mockResolvedValue(null),
    findPendingJobs: jest.fn(),
    update: jest.fn(),
};
const mockMessageRepo = { findCursorByChannelId: jest.fn() };
const mockServerRepo = {
    findById: jest.fn().mockResolvedValue({ name: 'Mine' }),
};
const mockUserRepo = {
    findById: jest.fn().mockResolvedValue({
        snowflakeId: userId,
        login: 'cat@ser.chat',
    }),
};
const mockMailService = {
    sendExportSuccessEmail: jest.fn(),
    sendExportFailureEmail: jest.fn(),
};

const buildService = (): ExportService =>
    new ExportService(
        mockExportJobRepo as any,
        mockChannelRepo as any,
        mockMessageRepo as any,
        mockServerRepo as any,
        mockUserRepo as any,
        { error: jest.fn() } as any,
        mockMailService as any,
        { addPing: jest.fn() } as any,
        { broadcastToUser: jest.fn() } as any,
    );

const pendingJob = (overrides: Partial<IExportJob>): IExportJob =>
    ({
        snowflakeId: '9',
        serverId: attackerServerId,
        channelId: victimChannelId,
        requestedBy: userId,
        attempts: 0,
        maxAttempts: 5,
        ...overrides,
    }) as IExportJob;

describe('ExportService channel ownership', () => {
    let service: ExportService;

    beforeEach(() => {
        jest.clearAllMocks();
        mockExportJobRepo.findPendingJobs.mockResolvedValue([]);
        service = buildService();
    });

    it.each([
        ['another server', victimChannelId],
        ['a DM', dmChannelId],
    ])('refuses to export a channel from %s', async (_label, channelId) => {
        await expect(
            service.requestExport(attackerServerId, channelId, userId),
        ).rejects.toThrow('Channel not found');
        expect(mockExportJobRepo.create).not.toHaveBeenCalled();
        expect(mockChannelRepo.update).not.toHaveBeenCalled();
    });

    it('does not reveal the export state of another server’s channel', async () => {
        expect(
            await service.getExportState(attackerServerId, victimChannelId),
        ).toBe('unknown');
    });

    it('still queues an export for the server’s own channel', async () => {
        await service.requestExport(victimServerId, victimChannelId, userId);
        expect(mockExportJobRepo.create).toHaveBeenCalledWith(
            expect.objectContaining({
                serverId: victimServerId,
                channelId: victimChannelId,
            }),
        );
    });

    it('does not run a cross-server job queued before the check existed', async () => {
        mockExportJobRepo.findPendingJobs.mockResolvedValue([pendingJob({})]);

        await service.processJobs();

        expect(mockMessageRepo.findCursorByChannelId).not.toHaveBeenCalled();
        expect(mockMailService.sendExportSuccessEmail).not.toHaveBeenCalled();
    });

    it('survives the final failure of a DM export job', async () => {
        mockExportJobRepo.findPendingJobs.mockResolvedValue([
            pendingJob({ channelId: dmChannelId, attempts: 4 }),
        ]);

        await expect(service.processJobs()).resolves.toBeUndefined();
        expect(mockExportJobRepo.update).toHaveBeenCalledWith(
            '9',
            expect.objectContaining({ status: 'failed' }),
        );
    });
});
