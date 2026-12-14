import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import {
    type ImageProcessingOptions,
    getImageMetadata,
    processAndSaveImage,
} from '@/utils/imageProcessing';

export const ICON_UPLOAD_MAX_BYTES = 1024 * 1024;

export const iconsDir = (kind: 'badge-icons' | 'role-icons'): string =>
    path.join(process.cwd(), 'uploads', kind);

const ICON_FILENAME = /^[a-f0-9]{32}\.webp$/;

export const isIconFilename = (filename: string): boolean =>
    ICON_FILENAME.test(filename);

export class InvalidIconUploadError extends Error {}

export async function saveIconUpload(
    file: Express.Multer.File,
    dir: string,
    options: ImageProcessingOptions,
): Promise<string> {
    try {
        if (file.size > ICON_UPLOAD_MAX_BYTES) {
            throw new InvalidIconUploadError('File size too large. Max 1MB.');
        }

        let metadata;
        try {
            metadata = await getImageMetadata(file.path);
        } catch {
            throw new InvalidIconUploadError('Invalid image file');
        }
        if (!metadata.width || !metadata.height) {
            throw new InvalidIconUploadError('Invalid image file');
        }

        await fs.promises.mkdir(dir, { recursive: true });
        const filename = `${randomBytes(16).toString('hex')}.webp`;
        await processAndSaveImage(file.path, path.join(dir, filename), options);
        return filename;
    } finally {
        await fs.promises.rm(file.path, { force: true });
    }
}

export async function removeIconFile(
    dir: string,
    filename: string | undefined,
): Promise<void> {
    if (filename === undefined || !isIconFilename(filename)) return;
    await fs.promises.rm(path.join(dir, filename), { force: true });
}
