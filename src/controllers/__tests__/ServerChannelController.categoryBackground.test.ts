/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ServerChannelController } from '../ServerChannelController';
import { ImagePresets, processAndSaveImage } from '@/utils/imageProcessing';

jest.mock('@/utils/imageProcessing', () => ({
    processAndSaveImage: jest.fn().mockResolvedValue(undefined),
    ImagePresets: {
        categoryBackground: jest.fn((isGif: boolean) => ({
            format: isGif ? 'gif' : 'webp',
            animated: isGif,
        })),
    },
}));

const serverId = '1111111111111111111';
const categoryId = '2222222222222222222';
const userId = '3333333333333333333';

const mockCategoryRepo = {
    findById: jest.fn(),
    findByIdAndServer: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
};
const mockChannelRepo = {
    findByServerId: jest.fn().mockResolvedValue([]),
    update: jest.fn(),
};
const mockPermissionService = {
    requirePermission: jest.fn(),
    invalidateCache: jest.fn(),
};
const mockWsServer = { broadcastToServer: jest.fn() };
const mockServerAuditLogService = { createAndBroadcast: jest.fn() };

function buildController(uploadsDir: string): ServerChannelController {
    const controller = new ServerChannelController(
        mockChannelRepo as any,
        {} as any,
        {} as any,
        mockCategoryRepo as any,
        {} as any,
        mockPermissionService as any,
        { error: jest.fn(), warn: jest.fn() } as any,
        mockWsServer as any,
        {} as any,
        {} as any,
        {} as any,
        mockServerAuditLogService,
        {} as any,
        {} as any,
    );
    (controller as any).UPLOADS_DIR = uploadsDir;
    return controller;
}

describe('ServerChannelController - category background', () => {
    let uploadsDir: string;
    let tmpUploadPath: string;
    let controller: ServerChannelController;

    const category = (backgroundImage: string | null = null): any => ({
        snowflakeId: categoryId,
        serverId,
        name: 'Lounge',
        position: 0,
        backgroundImage,
    });

    const upload = (mimetype = 'image/png'): Express.Multer.File =>
        ({
            mimetype,
            path: tmpUploadPath,
            buffer: Buffer.alloc(0),
        }) as Express.Multer.File;

    // The old file is unlinked fire-and-forget, so poll instead of a fixed tick.
    const isRemoved = async (file: string): Promise<boolean> => {
        for (let i = 0; i < 100 && fs.existsSync(file); i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return !fs.existsSync(file);
    };

    beforeEach(() => {
        jest.clearAllMocks();
        uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-bg-'));
        tmpUploadPath = path.join(uploadsDir, 'multer-temp');
        fs.writeFileSync(tmpUploadPath, 'raw');
        controller = buildController(uploadsDir);
        mockPermissionService.requirePermission.mockResolvedValue(undefined);
        mockCategoryRepo.update.mockImplementation(
            async (_id: string, data: any) => ({ ...category(), ...data }),
        );
    });

    afterEach(() => {
        fs.rmSync(uploadsDir, { recursive: true, force: true });
    });

    it('stores a processed webp, broadcasts and audits the change', async () => {
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(category());

        const result = await controller.uploadCategoryBackground(
            serverId,
            categoryId,
            userId,
            upload(),
        );

        expect(ImagePresets.categoryBackground).toHaveBeenCalledWith(false);
        expect(processAndSaveImage).toHaveBeenCalledWith(
            tmpUploadPath,
            expect.stringMatching(
                new RegExp(`${categoryId}-background-\\d+\\.webp$`),
            ),
            expect.objectContaining({ format: 'webp' }),
        );
        expect(result.backgroundImage).toMatch(
            new RegExp(
                `^/api/v1/servers/banner/${categoryId}-background-\\d+\\.webp$`,
            ),
        );
        expect(mockCategoryRepo.update).toHaveBeenCalledWith(categoryId, {
            backgroundImage: result.backgroundImage,
        });
        expect(mockWsServer.broadcastToServer).toHaveBeenCalledWith(serverId, {
            type: 'category_updated',
            payload: {
                serverId,
                category: expect.objectContaining({
                    backgroundImage: result.backgroundImage,
                }),
                senderId: userId,
            },
        });
        expect(
            mockServerAuditLogService.createAndBroadcast,
        ).toHaveBeenCalledWith(
            expect.objectContaining({
                actionType: 'edit_category',
                targetId: categoryId,
                changes: [
                    {
                        field: 'backgroundImage',
                        before: null,
                        after: result.backgroundImage,
                    },
                ],
            }),
        );
        expect(fs.existsSync(tmpUploadPath)).toBe(false);
    });

    it('keeps gifs animated', async () => {
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(category());

        const result = await controller.uploadCategoryBackground(
            serverId,
            categoryId,
            userId,
            upload('image/gif'),
        );

        expect(ImagePresets.categoryBackground).toHaveBeenCalledWith(true);
        expect(result.backgroundImage).toMatch(/\.gif$/);
    });

    it('deletes the previous background file when replacing it', async () => {
        const oldName = `${categoryId}-background-1.webp`;
        fs.writeFileSync(path.join(uploadsDir, oldName), 'old');
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(
            category(`/api/v1/servers/banner/${oldName}`),
        );

        await controller.uploadCategoryBackground(
            serverId,
            categoryId,
            userId,
            upload(),
        );

        expect(await isRemoved(path.join(uploadsDir, oldName))).toBe(true);
    });

    it('removes the new file when the category disappears mid-upload', async () => {
        const oldName = `${categoryId}-background-1.webp`;
        fs.writeFileSync(path.join(uploadsDir, oldName), 'old');
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(
            category(`/api/v1/servers/banner/${oldName}`),
        );
        mockCategoryRepo.update.mockResolvedValue(null);
        let savedTo = '';
        jest.mocked(processAndSaveImage).mockImplementationOnce(
            async (_input, output) => {
                savedTo = output;
                fs.writeFileSync(output, 'new');
                return undefined as any;
            },
        );

        await expect(
            controller.uploadCategoryBackground(
                serverId,
                categoryId,
                userId,
                upload(),
            ),
        ).rejects.toMatchObject({ status: 404 });

        expect(await isRemoved(savedTo)).toBe(true);
        expect(fs.existsSync(path.join(uploadsDir, oldName))).toBe(true);
    });

    it('rejects a category from another server', async () => {
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(null);
        mockCategoryRepo.findById.mockResolvedValue({
            ...category(),
            serverId: '9999999999999999999',
        });

        await expect(
            controller.uploadCategoryBackground(
                serverId,
                categoryId,
                userId,
                upload(),
            ),
        ).rejects.toMatchObject({ status: 404 });

        expect(mockCategoryRepo.findByIdAndServer).toHaveBeenCalledWith(
            categoryId,
            serverId,
        );
        expect(processAndSaveImage).not.toHaveBeenCalled();
        expect(mockCategoryRepo.update).not.toHaveBeenCalled();
        expect(fs.existsSync(tmpUploadPath)).toBe(false);
    });

    it('rejects callers without manageChannels and cleans the temp upload', async () => {
        mockPermissionService.requirePermission.mockRejectedValue(
            Object.assign(new Error('Forbidden'), { status: 403 }),
        );

        await expect(
            controller.uploadCategoryBackground(
                serverId,
                categoryId,
                userId,
                upload(),
            ),
        ).rejects.toMatchObject({ status: 403 });

        expect(mockPermissionService.requirePermission).toHaveBeenCalledWith(
            serverId,
            userId,
            'manageChannels',
            expect.anything(),
        );
        expect(mockCategoryRepo.update).not.toHaveBeenCalled();
        expect(fs.existsSync(tmpUploadPath)).toBe(false);
    });

    it('rejects a request without a file', async () => {
        await expect(
            controller.uploadCategoryBackground(
                serverId,
                categoryId,
                userId,
                undefined,
            ),
        ).rejects.toMatchObject({ status: 400 });
        expect(mockCategoryRepo.update).not.toHaveBeenCalled();
    });

    it('removes the background and its file', async () => {
        const oldName = `${categoryId}-background-1.webp`;
        fs.writeFileSync(path.join(uploadsDir, oldName), 'old');
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(
            category(`/api/v1/servers/banner/${oldName}`),
        );

        const result = await controller.removeCategoryBackground(
            serverId,
            categoryId,
            userId,
        );

        expect(result).toEqual({ backgroundImage: null });
        expect(mockCategoryRepo.update).toHaveBeenCalledWith(categoryId, {
            backgroundImage: null,
        });
        expect(mockWsServer.broadcastToServer).toHaveBeenCalledWith(
            serverId,
            expect.objectContaining({ type: 'category_updated' }),
        );
        expect(await isRemoved(path.join(uploadsDir, oldName))).toBe(true);
    });

    it('refuses to remove the background of another server’s category', async () => {
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(null);

        await expect(
            controller.removeCategoryBackground(serverId, categoryId, userId),
        ).rejects.toMatchObject({ status: 404 });
        expect(mockCategoryRepo.update).not.toHaveBeenCalled();
    });

    it('deletes the background file when the category is deleted', async () => {
        const oldName = `${categoryId}-background-1.webp`;
        fs.writeFileSync(path.join(uploadsDir, oldName), 'old');
        mockCategoryRepo.findByIdAndServer.mockResolvedValue(
            category(`/api/v1/servers/banner/${oldName}`),
        );
        mockCategoryRepo.delete.mockResolvedValue(true);

        await controller.deleteCategory(serverId, categoryId, userId);

        expect(await isRemoved(path.join(uploadsDir, oldName))).toBe(true);
    });
});
