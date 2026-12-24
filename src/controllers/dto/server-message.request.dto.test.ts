import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { SendMessageRequestDTO } from './server-message.request.dto';

const validateAttachmentId = async (attachmentId: string) =>
    validate(
        plainToInstance(SendMessageRequestDTO, {
            content: 'hi',
            attachments: [
                {
                    attachmentId,
                    type: 'text',
                    mimeType: 'text/plain',
                    name: 'a.txt',
                    size: 1,
                },
            ],
        }),
        { whitelist: true, forbidNonWhitelisted: true },
    );

describe('SendMessageRequestDTO attachmentId', () => {
    it('accepts a stored upload filename', async () => {
        expect(
            await validateAttachmentId('a1b2c3d4e5f60718293a-notes.txt'),
        ).toHaveLength(0);
    });

    it.each(['../../.env', '/etc/passwd', 'a/b.txt', '..\\..\\.env'])(
        'rejects %s',
        async (attachmentId) => {
            const errors = await validateAttachmentId(attachmentId);
            expect(JSON.stringify(errors)).toContain('Invalid attachment ID');
        },
    );
});
