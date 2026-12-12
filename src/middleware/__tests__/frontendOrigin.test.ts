import request from 'supertest';

import type { Application } from 'express';

import type * as ServerModule from '@/server';

function loadAppWithFrontendUrl(frontendUrl: string): Application {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = frontendUrl;
    try {
        let server: typeof ServerModule | undefined;
        jest.isolateModules(() => {
            server = require('@/server') as typeof ServerModule;
        });
        if (server === undefined) throw new Error('server module not loaded');
        return server.createApp();
    } finally {
        if (previous === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = previous;
    }
}

function directive(header: string, name: string): string[] {
    const found = header
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `));
    return found?.split(/\s+/).slice(1) ?? [];
}

describe('CORS and CSP follow FRONTEND_URL', () => {
    const app = loadAppWithFrontendUrl('https://chat.example/app/');

    it('allows the FRONTEND_URL origin', async () => {
        const res = await request(app)
            .get('/')
            .set('Origin', 'https://chat.example');

        expect(res.headers['access-control-allow-origin']).toBe(
            'https://chat.example',
        );
    });

    it('no longer allows ser.chat when FRONTEND_URL points elsewhere', async () => {
        const res = await request(app)
            .get('/')
            .set('Origin', 'https://ser.chat');

        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('puts the FRONTEND_URL origin and its websocket form in connect-src', async () => {
        const res = await request(app).get('/');
        const connectSrc = directive(
            res.headers['content-security-policy'] as string,
            'connect-src',
        );

        expect(connectSrc).toContain('https://chat.example');
        expect(connectSrc).toContain('wss://chat.example');
        expect(connectSrc).not.toContain('https://ser.chat');
    });
});
