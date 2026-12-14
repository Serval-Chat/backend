import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import {
    ICON_UPLOAD_MAX_BYTES,
    InvalidIconUploadError,
    removeIconFile,
    saveIconUpload,
} from './iconUpload';
import { ImagePresets } from './imageProcessing';

describe('iconUpload', () => {
    let dir: string;

    const upload = async (
        content: Buffer,
        size = content.length,
    ): Promise<Express.Multer.File> => {
        const filePath = path.join(dir, `tmp-${Math.random()}`);
        await fs.promises.writeFile(filePath, content);
        return { path: filePath, size } as Express.Multer.File;
    };

    const png = (): Promise<Buffer> =>
        sharp({
            create: {
                width: 10,
                height: 10,
                channels: 4,
                background: { r: 0, g: 0, b: 255, alpha: 1 },
            },
        })
            .png()
            .toBuffer();

    beforeEach(async () => {
        dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'icon-upload-'));
    });

    afterEach(async () => {
        await fs.promises.rm(dir, { recursive: true, force: true });
    });

    it('saves a webp under a random hex name and removes the temp file', async () => {
        const file = await upload(await png());
        const out = path.join(dir, 'out');

        const filename = await saveIconUpload(
            file,
            out,
            ImagePresets.roleIcon(),
        );

        expect(filename).toMatch(/^[a-f0-9]{32}\.webp$/);
        expect((await sharp(path.join(out, filename)).metadata()).format).toBe(
            'webp',
        );
        expect(fs.existsSync(file.path)).toBe(false);
    });

    it('rejects oversize files before decoding and removes the temp file', async () => {
        const file = await upload(await png(), ICON_UPLOAD_MAX_BYTES + 1);

        await expect(
            saveIconUpload(file, dir, ImagePresets.roleIcon()),
        ).rejects.toThrow(
            new InvalidIconUploadError('File size too large. Max 1MB.'),
        );
        expect(fs.existsSync(file.path)).toBe(false);
    });

    it('rejects non-images and removes the temp file', async () => {
        const file = await upload(Buffer.from('nope'));

        await expect(
            saveIconUpload(file, dir, ImagePresets.roleIcon()),
        ).rejects.toBeInstanceOf(InvalidIconUploadError);
        expect(fs.existsSync(file.path)).toBe(false);
    });

    it('only removes files with the generated name shape', async () => {
        const keep = path.join(dir, 'keep.txt');
        await fs.promises.writeFile(keep, 'x');
        const generated = `${'e'.repeat(32)}.webp`;
        await fs.promises.writeFile(path.join(dir, generated), 'x');

        await removeIconFile(dir, 'keep.txt');
        await removeIconFile(dir, generated);

        expect(fs.existsSync(keep)).toBe(true);
        expect(fs.existsSync(path.join(dir, generated))).toBe(false);
    });
});
