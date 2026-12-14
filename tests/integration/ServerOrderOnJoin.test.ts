import request from 'supertest';
import type { Express } from 'express';

import { User } from '../../src/models/User';
import type { IUser } from '../../src/models/User';
import { setup, teardown } from './setup';
import { createTestUser, generateAuthToken } from './helpers';

const savedOrder = async (userId: string): Promise<unknown[]> =>
    (await User.findOne({ snowflakeId: userId }).lean())?.serverSettings
        ?.order ?? [];

describe('newly joined servers go to the top of the server list', () => {
    let app: Express;
    let owner: IUser;
    let ownerToken: string;

    const createServer = async (token: string, name: string) => {
        const res = await request(app)
            .post('/api/v1/servers')
            .set('Authorization', `Bearer ${token}`)
            .send({ name });
        expect(res.status).toBe(201);
        return res.body.server.id as string;
    };

    beforeAll(async () => {
        const result = await setup();
        app = result.app;
        owner = await createTestUser({
            login: `order-owner-${Date.now()}@example.com`,
        });
        ownerToken = await generateAuthToken(owner);
    });

    afterAll(async () => {
        await teardown();
    });

    it('places each created server above the ones created before it', async () => {
        const first = await createServer(ownerToken, 'First');
        const second = await createServer(ownerToken, 'Second');

        expect(await savedOrder(owner.snowflakeId)).toEqual([second, first]);
    });

    it('places a server joined by invite above an existing saved order', async () => {
        const joinedId = await createServer(ownerToken, 'Joined');
        const inviteRes = await request(app)
            .post(`/api/v1/servers/${joinedId}/invites`)
            .set('Authorization', `Bearer ${ownerToken}`)
            .send({});
        expect(inviteRes.status).toBe(200);

        const joiner = await createTestUser({
            login: `order-joiner-${Date.now()}@example.com`,
        });
        const joinerToken = await generateAuthToken(joiner);
        const ownServer = await createServer(joinerToken, 'Own');
        const settingsRes = await request(app)
            .patch('/api/v1/settings/server-settings')
            .set('Authorization', `Bearer ${joinerToken}`)
            .send({ order: [ownServer] });
        expect(settingsRes.status).toBe(200);

        const joinRes = await request(app)
            .post(`/api/v1/invites/${inviteRes.body.code as string}/join`)
            .set('Authorization', `Bearer ${joinerToken}`);
        expect(joinRes.status).toBe(200);

        expect(await savedOrder(joiner.snowflakeId)).toEqual([
            joinedId,
            ownServer,
        ]);
    });
});
