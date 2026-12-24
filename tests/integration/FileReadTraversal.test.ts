import fs from 'fs';
import path from 'path';
import request from 'supertest';
import type { Express } from 'express';

import type { IUser } from '../../src/models/User';
import {
    createTestChannel,
    createTestMessage,
    createTestServer,
    createTestUser,
    generateAuthToken,
} from './helpers';
import { setup, teardown } from './setup';

const TRAVERSAL = '../../package.json';

describe('files outside the upload directories stay unreadable', () => {
    let app: Express;
    let owner: IUser;
    let token: string;
    let messagesUrl: string;
    let serverId: string;
    let channelId: string;

    beforeAll(async () => {
        app = (await setup()).app;
        owner = await createTestUser({
            login: `traversal-${Date.now()}@example.com`,
        });
        token = await generateAuthToken(owner);
        serverId = (await createTestServer(owner.snowflakeId)).snowflakeId;
        channelId = (await createTestChannel(serverId)).snowflakeId;
        messagesUrl = `/api/v1/servers/${serverId}/channels/${channelId}/messages`;
    });

    afterAll(async () => {
        await teardown();
    });

    it('refuses an encoded path on the public role icon route', async () => {
        const res = await request(app).get(
            `/api/v1/servers/x/roles/icon/${encodeURIComponent(TRAVERSAL)}`,
        );

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Icon not found' });
    });

    it('still serves a real role icon', async () => {
        const dir = path.join(process.cwd(), 'uploads', 'role-icons');
        const filename = `${'c'.repeat(32)}.webp`;
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, filename), 'icon-bytes');

        try {
            const res = await request(app).get(
                `/api/v1/servers/x/roles/icon/${filename}`,
            );
            expect(res.status).toBe(200);
            expect(res.headers['content-type']).toBe('image/webp');
        } finally {
            fs.rmSync(path.join(dir, filename), { force: true });
        }
    });

    it('rejects a message whose attachmentId is a path', async () => {
        const res = await request(app)
            .post(messagesUrl)
            .set('Authorization', `Bearer ${token}`)
            .send({
                content: 'hi',
                attachments: [
                    {
                        attachmentId: TRAVERSAL,
                        type: 'text',
                        mimeType: 'text/plain',
                        name: 'a',
                        size: 1,
                    },
                ],
            });

        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toContain('Invalid attachment ID');
    });

    it('returns no content for a path already stored on a message', async () => {
        await createTestMessage(serverId, channelId, owner.snowflakeId, {
            attachments: [
                {
                    attachmentId: TRAVERSAL,
                    type: 'text',
                    mimeType: 'text/plain',
                    name: 'a',
                    size: 1,
                },
            ],
        });

        const res = await request(app)
            .get(messagesUrl)
            .query({ includeAttachmentContent: 'true' })
            .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        const [attachment] = res.body[0].attachments;
        expect(attachment.attachmentId).toBe(TRAVERSAL);
        expect(attachment.content).toBeUndefined();
    });
});
