import { promises as fsPromises } from 'fs';
import os from 'os';
import path from 'path';

import { isAiGeneratedImage } from './aiProvenance';

const fixture = (name: string): string =>
    path.join(__dirname, '__fixtures__', 'c2pa', name);

describe('isAiGeneratedImage', () => {
    it.each([
        ['c2pa-ai.png', 'fully AI-generated'],
        ['c2pa-ai-edited.png', 'composite with AI-generated content'],
        [
            'c2pa-ai-then-edited.png',
            'AI-generated, then edited by another tool',
        ],
    ])('flags %s (%s)', async (name) => {
        await expect(
            isAiGeneratedImage(fixture(name), 'image/png'),
        ).resolves.toBe(true);
    });

    it('does not flag a camera capture with C2PA credentials', async () => {
        await expect(
            isAiGeneratedImage(fixture('c2pa-photo.png'), 'image/png'),
        ).resolves.toBe(false);
    });

    it('does not flag an image without C2PA credentials', async () => {
        const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'c2pa-'));
        const plain = path.join(dir, 'plain.png');
        await fsPromises.writeFile(
            plain,
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                'base64',
            ),
        );

        try {
            await expect(isAiGeneratedImage(plain, 'image/png')).resolves.toBe(
                false,
            );
        } finally {
            await fsPromises.rm(dir, { recursive: true, force: true });
        }
    });

    it('returns false instead of throwing for unreadable input', async () => {
        await expect(
            isAiGeneratedImage(fixture('missing.png'), 'image/png'),
        ).resolves.toBe(false);
    });
});
