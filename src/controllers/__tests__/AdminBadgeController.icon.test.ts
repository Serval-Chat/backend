/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminBadgeController } from '../AdminBadgeController';
import { BadgeIconController } from '../BadgeIconController';

describe('custom badge icons', () => {
    let tmpRoot: string;
    let controller: AdminBadgeController;
    const mockUserRepo = { removeBadgeFromAllUsers: jest.fn() };
    const mockBadgeRepo = {
        findAll: jest.fn(),
        findByIdOrSnowflake: jest.fn(),
        findByIdsOrSnowflakes: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        deleteByIdOrSnowflake: jest.fn(),
    };

    const iconsDir = (): string => path.join(tmpRoot, 'uploads', 'badge-icons');

    const tempUpload = async (
        content?: Buffer,
    ): Promise<Express.Multer.File> => {
        const buffer =
            content ??
            (await sharp({
                create: {
                    width: 300,
                    height: 120,
                    channels: 4,
                    background: { r: 255, g: 0, b: 0, alpha: 1 },
                },
            })
                .png()
                .toBuffer());
        const filePath = path.join(tmpRoot, `upload-${Math.random()}.png`);
        await fs.promises.writeFile(filePath, buffer);
        return { path: filePath, size: buffer.length } as Express.Multer.File;
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        tmpRoot = await fs.promises.mkdtemp(
            path.join(os.tmpdir(), 'badge-icons-'),
        );
        jest.spyOn(process, 'cwd').mockReturnValue(tmpRoot);
        mockBadgeRepo.update.mockImplementation(
            async (id: string, changes: any) => ({ id, ...changes }),
        );
        controller = new AdminBadgeController(
            mockUserRepo as any,
            mockBadgeRepo,
        );
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        await fs.promises.rm(tmpRoot, { recursive: true, force: true });
    });

    it('converts an upload to a 128x128 webp and removes the temp file', async () => {
        mockBadgeRepo.findByIdOrSnowflake.mockResolvedValue({ id: 'b1' });
        const upload = await tempUpload();

        const result = await controller.uploadBadgeIcon('b1', upload);

        expect(result.iconImage).toMatch(/^[a-f0-9]{32}\.webp$/);
        const meta = await sharp(
            path.join(iconsDir(), String(result.iconImage)),
        ).metadata();
        expect(meta).toMatchObject({ format: 'webp', width: 128, height: 128 });
        expect(fs.existsSync(upload.path)).toBe(false);
    });

    it('replaces and deletes the previous icon file', async () => {
        await fs.promises.mkdir(iconsDir(), { recursive: true });
        const old = `${'a'.repeat(32)}.webp`;
        await fs.promises.writeFile(path.join(iconsDir(), old), 'x');
        mockBadgeRepo.findByIdOrSnowflake.mockResolvedValue({
            id: 'b1',
            iconImage: old,
        });

        await controller.uploadBadgeIcon('b1', await tempUpload());

        expect(fs.existsSync(path.join(iconsDir(), old))).toBe(false);
    });

    it('rejects a non-image and cleans up the temp file', async () => {
        mockBadgeRepo.findByIdOrSnowflake.mockResolvedValue({ id: 'b1' });
        const upload = await tempUpload(Buffer.from('not an image'));

        await expect(
            controller.uploadBadgeIcon('b1', upload),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(fs.existsSync(upload.path)).toBe(false);
        expect(mockBadgeRepo.update).not.toHaveBeenCalled();
    });

    it('rejects uploads for a missing badge and cleans up', async () => {
        mockBadgeRepo.findByIdOrSnowflake.mockResolvedValue(null);
        const upload = await tempUpload();

        await expect(
            controller.uploadBadgeIcon('missing', upload),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(fs.existsSync(upload.path)).toBe(false);
    });

    it('removes the icon file and clears the field', async () => {
        await fs.promises.mkdir(iconsDir(), { recursive: true });
        const old = `${'b'.repeat(32)}.webp`;
        await fs.promises.writeFile(path.join(iconsDir(), old), 'x');
        mockBadgeRepo.findByIdOrSnowflake.mockResolvedValue({
            id: 'b1',
            iconImage: old,
        });

        await controller.deleteBadgeIcon('b1');

        expect(mockBadgeRepo.update).toHaveBeenCalledWith('b1', {
            iconImage: null,
        });
        expect(fs.existsSync(path.join(iconsDir(), old))).toBe(false);
    });

    it('deletes the icon file when the badge is deleted', async () => {
        await fs.promises.mkdir(iconsDir(), { recursive: true });
        const old = `${'c'.repeat(32)}.webp`;
        await fs.promises.writeFile(path.join(iconsDir(), old), 'x');
        mockBadgeRepo.findByIdOrSnowflake.mockResolvedValue({
            id: 'b1',
            iconImage: old,
        });

        await controller.deleteBadge('b1');

        expect(fs.existsSync(path.join(iconsDir(), old))).toBe(false);
    });

    describe('public icon route', () => {
        it.each(['../../.env', '..%2F.env', 'x.png', `${'a'.repeat(32)}.WEBP`])(
            'rejects filename %s without touching disk',
            (filename) => {
                const res = { sendFile: jest.fn() } as any;
                expect(() =>
                    new BadgeIconController().getBadgeIcon(filename, res),
                ).toThrow(NotFoundException);
                expect(res.sendFile).not.toHaveBeenCalled();
            },
        );

        it('serves a valid filename from the badge icon directory', () => {
            const filename = `${'d'.repeat(32)}.webp`;
            const res = { sendFile: jest.fn() } as any;

            new BadgeIconController().getBadgeIcon(filename, res);

            expect(res.sendFile).toHaveBeenCalledWith(
                filename,
                expect.objectContaining({ root: iconsDir() }),
                expect.any(Function),
            );
        });
    });
});
