import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { Channel } from '@/models/Server';

import { MongooseChannelRepository } from './MongooseChannelRepository';

let mongod: MongoMemoryServer;
const repo = new MongooseChannelRepository();

beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
    await mongoose.disconnect();
    await mongod.stop();
});

describe('MongooseChannelRepository.findByServerIdAndNameIgnoreCase', () => {
    it('matches channel names exactly within the server, ignoring case', async () => {
        await Channel.create([
            { serverId: 's1', name: 'general', type: 'text' },
            { serverId: 's1', name: 'general-2', type: 'text' },
            { serverId: 's2', name: 'random', type: 'text' },
        ]);

        const found = await repo.findByServerIdAndNameIgnoreCase(
            's1',
            'GENERAL',
        );
        expect(found?.name).toBe('general');
        expect(found?.snowflakeId).toMatch(/^\d+$/);
        expect(
            await repo.findByServerIdAndNameIgnoreCase('s1', 'random'),
        ).toBeNull();
        expect(
            await repo.findByServerIdAndNameIgnoreCase('s1', 'gen.ral'),
        ).toBeNull();
    });
});
