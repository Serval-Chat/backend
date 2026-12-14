import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

dotenv.config();

// Resolves a path against the current working directory
function ensureAbsolute(p: string): string {
    if (p === '') return '';
    return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

const JWT_SECRET = process.env.JWT_SECRET ?? '';
const APP_ENCRYPTION_KEY = process.env.APP_ENCRYPTION_KEY ?? '';
const PORT = Number(process.env.CHAT_PORT ?? -1);
const MONGO_URI = process.env.MONGO_URI ?? '';
const PROJECT_LEVEL = process.env.PROJ_LEVEL ?? '';
const LOGS_PATH = ensureAbsolute(process.env.LOGS_PATH ?? '');
const PUBLIC_FOLDER_PATH = ensureAbsolute(process.env.PUBLIC_FOLDER ?? '');
const USE_HTTPS = process.env.HTTPS ?? '';
const CERTS_PATH = ensureAbsolute(process.env.CERTS_PATH ?? '');
const VAPID_PUB = process.env.VAPID_PUBLIC_KEY ?? '';
const VAPID_PRI = process.env.VAPID_PRIVATE_KEY ?? '';
const VAPID_KEY_VERSION = process.env.VAPID_KEY_VERSION ?? 'v1';
const VAPID_EMAIL =
    process.env.VAPID_EMAIL !== undefined && process.env.VAPID_EMAIL !== ''
        ? process.env.VAPID_EMAIL
        : 'admin@localhost';
const SERVER_URL = process.env.SERVER_URL ?? '';
const GRAFANA_USER = process.env.GRAFANA_USER ?? '';
const GRAFANA_PASSWORD = process.env.GRAFANA_PASSWORD ?? '';
const WS_AUTH_TIMEOUT = Number(process.env.WS_AUTH_TIMEOUT ?? 10000);
const MAILGUN_API_KEY = process.env.MAILGUN_API_KEY ?? '';
const MAILGUN_DOMAIN = process.env.MAILGUN_DOMAIN ?? '';
const MAILGUN_BASE_URL =
    process.env.MAILGUN_BASE_URL ?? 'https://api.mailgun.net';
const FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:3000';
const METRICS_TOKEN = process.env.METRICS_TOKEN ?? '';
const KLIPY_API_KEY = process.env.KLIPY_API_KEY ?? '';
const MAX_MESSAGE_LENGTH = Number(process.env.MAX_MESSAGE_LENGTH ?? 2000);
const CF_TURNSTILE_SECRET = process.env.CF_TURNSTILE_SECRET ?? '';
const MAXMIND_LICENSE_KEY = process.env.MAXMIND_LICENSE_KEY ?? '';
const WEBAUTHN_RP_ID = process.env.WEBAUTHN_RP_ID ?? 'localhost';
const WEBAUTHN_RP_NAME = process.env.WEBAUTHN_RP_NAME ?? 'Serchat';
const WEBAUTHN_ORIGIN = process.env.WEBAUTHN_ORIGIN ?? 'http://localhost:5173';

const LOKI_HOST = process.env.LOKI_HOST ?? 'http://loki:3100';
const APP_VERSION = process.env.APP_VERSION ?? '0.0.0';
const LOG_LEVEL = process.env.LOG_LEVEL ?? 'info';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const ELASTICSEARCH_URL =
    process.env.ELASTICSEARCH_URL ?? 'http://localhost:19200';
const INSTANCE_NAME =
    process.env.INSTANCE_NAME ?? `node-${crypto.randomUUID().split('-')[0]}`;
const SCRAPER_HOST = process.env.SCRAPER_HOST ?? '';
const SCRAPER_PORT = Number(process.env.SCRAPER_PORT ?? -1);
const SNOWFLAKE_WORKER_ID = Number(process.env.SNOWFLAKE_WORKER_ID ?? 0);
const SPECIAL_BADGES = (process.env.SPECIAL_BADGES ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');

if (MAILGUN_API_KEY === '')
    console.warn('MAILGUN_API_KEY not set. Password reset will fail.');
if (MAILGUN_DOMAIN === '')
    console.warn('MAILGUN_DOMAIN not set. Password reset will fail.');

if (MAILGUN_API_KEY !== '' && FRONTEND_URL === '') {
    throw new Error('FRONTEND_URL must be set when MAILGUN is configured');
}

if (FRONTEND_URL !== '') {
    try {
        new URL(FRONTEND_URL);
    } catch {
        throw new Error('FRONTEND_URL must be a valid URL');
    }
}

if (PROJECT_LEVEL === 'release' && (process.env.FRONTEND_URL ?? '') === '') {
    throw new Error(
        'FRONTEND_URL must be set in release. CORS and the CSP allow only this origin, so the localhost default would lock out the web app.',
    );
}
const FRONTEND_ORIGIN = FRONTEND_URL !== '' ? new URL(FRONTEND_URL).origin : '';

if (process.env.NODE_ENV === 'test' && PROJECT_LEVEL === 'release') {
    throw new Error(
        "NODE_ENV=test with PROJ_LEVEL=release. Refusing to start: this combination silently drops env validation and every rate limiter's shared store.",
    );
}

if (JWT_SECRET === '') throw new Error('JWT_SECRET not set.');
if (APP_ENCRYPTION_KEY === '') throw new Error('APP_ENCRYPTION_KEY not set.');
if (APP_ENCRYPTION_KEY === JWT_SECRET)
    throw new Error('APP_ENCRYPTION_KEY cannot be the same as JWT_SECRET.');
const MIN_SECRET_LENGTH = 32;
if (JWT_SECRET.length < MIN_SECRET_LENGTH)
    throw new Error(
        `JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters (got ${JWT_SECRET.length}). Generate one with: openssl rand -base64 48`,
    );
if (APP_ENCRYPTION_KEY.length < MIN_SECRET_LENGTH)
    throw new Error(
        `APP_ENCRYPTION_KEY must be at least ${MIN_SECRET_LENGTH} characters (got ${APP_ENCRYPTION_KEY.length}). Generate one with: openssl rand -base64 48`,
    );

if (process.env.NODE_ENV !== 'test') {
    if (PORT === -1) throw new Error('CHAT_PORT not set.');
    if (MONGO_URI === '') throw new Error('MONGO_URI not set.');
    if (PROJECT_LEVEL === '') throw new Error('PROJ_LEVEL not set.');
    if (LOGS_PATH === '') throw new Error('LOGS_PATH not set.');
    if (PUBLIC_FOLDER_PATH === '') throw new Error('PUBLIC_FOLDER not set.');
    if (USE_HTTPS === '') throw new Error('HTTPS not set.');
    if (SERVER_URL === '') throw new Error('SERVER_URL not set.');
    if (SCRAPER_HOST === '') throw new Error('SCRAPER_HOST not set.');
    if (SCRAPER_PORT === -1) throw new Error('SCRAPER_PORT not set.');
}

if (
    process.env.NODE_ENV !== 'test' &&
    !['release', 'development'].includes(PROJECT_LEVEL)
) {
    throw new Error('Invalid PROJECT_LEVEL. Use "release" or "development".');
}

if (WEBAUTHN_ORIGIN !== '') {
    try {
        new URL(WEBAUTHN_ORIGIN);
    } catch {
        throw new Error('WEBAUTHN_ORIGIN must be a valid URL');
    }
}

if (process.env.NODE_ENV !== 'test' && !['on', 'off'].includes(USE_HTTPS)) {
    throw new Error('Invalid HTTPS. Use "on" or "off"');
}

try {
    if (!fs.existsSync(LOGS_PATH)) {
        fs.mkdirSync(LOGS_PATH, { recursive: true });
    }

    if (USE_HTTPS === 'on') {
        if (CERTS_PATH === '') throw new Error('CERTS_PATH not set.');
        if (!fs.existsSync(CERTS_PATH)) {
            console.error(`Certificates folder doesn't exist at ${CERTS_PATH}`);
            process.exit(1);
        }
    }
} catch (err: unknown) {
    const error = err as Error;
    throw new Error('Failed to create logs folder: ' + error.message);
}

if (process.env.NODE_ENV !== 'test' && !fs.existsSync(PUBLIC_FOLDER_PATH)) {
    throw new Error(`Public folder not found at ${PUBLIC_FOLDER_PATH}`);
}

export {
    JWT_SECRET,
    APP_ENCRYPTION_KEY,
    PORT,
    MONGO_URI,
    PROJECT_LEVEL,
    LOGS_PATH,
    PUBLIC_FOLDER_PATH,
    USE_HTTPS,
    CERTS_PATH,
    VAPID_PRI,
    VAPID_PUB,
    VAPID_KEY_VERSION,
    VAPID_EMAIL,
    SERVER_URL,
    GRAFANA_USER,
    GRAFANA_PASSWORD,
    WS_AUTH_TIMEOUT,
    MAILGUN_API_KEY,
    MAILGUN_DOMAIN,
    MAILGUN_BASE_URL,
    FRONTEND_URL,
    FRONTEND_ORIGIN,
    METRICS_TOKEN,
    LOKI_HOST,
    APP_VERSION,
    LOG_LEVEL,
    KLIPY_API_KEY,
    REDIS_URL,
    ELASTICSEARCH_URL,
    INSTANCE_NAME,
    MAX_MESSAGE_LENGTH,
    SCRAPER_HOST,
    SCRAPER_PORT,
    SNOWFLAKE_WORKER_ID,
    SPECIAL_BADGES,
    CF_TURNSTILE_SECRET,
    MAXMIND_LICENSE_KEY,
    WEBAUTHN_RP_ID,
    WEBAUTHN_RP_NAME,
    WEBAUTHN_ORIGIN,
};
