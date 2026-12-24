import { execFile } from 'child_process';
import { promises as fsPromises } from 'fs';
import path from 'path';
import { promisify } from 'util';

import { getEncoding } from 'istextorbinary';
import mime from 'mime-types';
import sharp from 'sharp';

import { extractOriginalFilename } from '@/config/multer';
import { SERVER_URL } from '@/config/env';
import type {
    IMessageAttachment,
    MessageAttachmentType,
} from '@/models/Attachment';
import { isAiGeneratedImage } from '@/utils/aiProvenance';
import { getImageMetadata } from '@/utils/imageProcessing';
import logger from '@/utils/logger';
import { sanitizeSvg } from '@/utils/svgSanitizer';

const execFileAsync = promisify(execFile);
const ffprobeStatic = require('ffprobe-static') as { path: string };

const KNOWN_ATTACHMENT_HOSTS = new Set([
    'kbity.catfla.re',
    'kbity.catflare.cloud',
    'rolling.catfla.re',
    'catfla.re',
    'ser.chat',
]);

const FILE_MARKER_RE = /\[%file%\]\(([^)]*)\)/g;

const TYPESCRIPT_EXTENSIONS = new Set(['ts', 'mts', 'cts']);

interface VideoProbeResult {
    streams?: {
        width?: number;
        height?: number;
    }[];
}

export function getUploadsDir(): string {
    return path.join(process.cwd(), 'uploads', 'uploads');
}

export const MAX_INLINE_ATTACHMENT_CONTENT_BYTES = 50 * 1024;

async function embedAttachmentContent(
    attachment: IMessageAttachment,
): Promise<void> {
    if (
        attachment.type !== 'text' ||
        attachment.size >= MAX_INLINE_ATTACHMENT_CONTENT_BYTES ||
        path.basename(attachment.attachmentId) !== attachment.attachmentId
    ) {
        return;
    }

    try {
        const filePath = path.join(getUploadsDir(), attachment.attachmentId);
        // attachment.size is whatever the sender claimed
        const stats = await fsPromises.stat(filePath);
        if (
            !stats.isFile() ||
            stats.size >= MAX_INLINE_ATTACHMENT_CONTENT_BYTES
        ) {
            return;
        }
        attachment.content = await fsPromises.readFile(filePath, 'utf8');
    } catch (error) {
        logger.error(
            `Failed to embed inline content for attachment: ${attachment.attachmentId}`,
            error,
        );
    }
}

export async function embedAttachmentContentForMessages(
    messages: { attachments?: IMessageAttachment[] }[],
): Promise<void> {
    const attachments = messages.flatMap(
        (message) => message.attachments ?? [],
    );
    await Promise.all(attachments.map(embedAttachmentContent));
}

export function getStoredFilenameFromUrl(rawUrl: string): string {
    const withoutSpoiler = rawUrl.endsWith('#spoiler')
        ? rawUrl.slice(0, -'#spoiler'.length)
        : rawUrl;

    let pathname: string;
    if (withoutSpoiler.startsWith('/')) {
        pathname = withoutSpoiler;
    } else {
        const parsed = new URL(withoutSpoiler);
        if (
            KNOWN_ATTACHMENT_HOSTS.has(parsed.hostname) === false &&
            parsed.hostname !==
                new URL(SERVER_URL !== '' ? SERVER_URL : parsed.origin).hostname
        ) {
            throw new Error(`Unknown attachment host: ${parsed.hostname}`);
        }
        pathname = parsed.pathname;
    }

    const prefixes = [
        '/api/v1/files/download/',
        '/api/v1/download/',
        '/uploads/',
    ];
    const prefix = prefixes.find((candidate) => pathname.startsWith(candidate));
    if (prefix === undefined) {
        throw new Error(`Unknown attachment download path: ${pathname}`);
    }

    const filename = decodeURIComponent(pathname.slice(prefix.length));
    const safeFilename = path.basename(filename);
    if (safeFilename !== filename || safeFilename === '') {
        throw new Error(`Invalid attachment filename: ${filename}`);
    }

    return safeFilename;
}

export function extractLegacyFileMarkers(text: string): {
    urls: string[];
    text: string;
} {
    const urls: string[] = [];
    const nextText = text
        .replace(FILE_MARKER_RE, (_match, url: string) => {
            urls.push(url);
            return '';
        })
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{2,}/g, '\n')
        .trim();

    return { urls, text: nextText };
}

const SVG_MIME_TYPE = 'image/svg+xml';
const SVG_SNIFF_BYTES = 4096;

async function readSample(filePath: string, size: number): Promise<Buffer> {
    const sampleSize = Math.min(SVG_SNIFF_BYTES, size);
    const handle = await fsPromises.open(filePath, 'r');
    const sample = Buffer.alloc(sampleSize);
    try {
        await handle.read(sample, 0, sampleSize, 0);
    } finally {
        await handle.close();
    }
    return sample;
}

export function containsSvgMarkup(sample: Buffer): boolean {
    const head = sample
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .slice(0, SVG_SNIFF_BYTES)
        .trimStart();

    // Raster files can contain SVG text in metadata (e.g. C2PA icons).
    if (!head.startsWith('<')) return false;
    if (/<svg[\s/>]/i.test(head)) return true;
    return /<\?xml[\s\S]*?<svg[\s/>]/i.test(head);
}

function getAttachmentType(
    mimeType: string,
    sample: Buffer,
): MessageAttachmentType {
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.startsWith('text/')) return 'text';
    if (mimeType === 'application/json') return 'text';
    return getEncoding(sample) === 'utf8' ? 'text' : 'file';
}

async function getVideoDimensions(
    filePath: string,
): Promise<{ width: number; height: number }> {
    const probeResult = (await execFileAsync(ffprobeStatic.path, [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'json',
        filePath,
    ])) as string | { stdout: string };
    const stdout =
        typeof probeResult === 'string' ? probeResult : probeResult.stdout;
    const parsed = JSON.parse(stdout) as VideoProbeResult;
    const stream = parsed.streams?.[0];
    if (
        stream?.width === undefined ||
        stream.height === undefined ||
        stream.width <= 0 ||
        stream.height <= 0
    ) {
        throw new Error(`Could not read video dimensions for ${filePath}`);
    }

    return { width: stream.width, height: stream.height };
}

export async function buildAttachmentMetadata(
    storedFilename: string,
    options: { spoiler?: boolean } = {},
): Promise<IMessageAttachment> {
    const safeFilename = path.basename(storedFilename);
    if (safeFilename !== storedFilename || safeFilename === '') {
        throw new Error(`Invalid attachment filename: ${storedFilename}`);
    }

    const filePath = path.join(getUploadsDir(), safeFilename);
    const originalName = extractOriginalFilename(safeFilename);
    const extension = originalName.split('.').pop()?.toLowerCase();

    let stats = await fsPromises.stat(filePath);
    let sample = await readSample(filePath, stats.size);

    if (containsSvgMarkup(sample)) {
        const raw = await fsPromises.readFile(filePath, 'utf8');
        await fsPromises.writeFile(filePath, sanitizeSvg(raw), 'utf8');
        stats = await fsPromises.stat(filePath);
        sample = await readSample(filePath, stats.size);
    }

    const originalMimeType = mime.lookup(originalName);
    const storedMimeType = mime.lookup(safeFilename);
    const detectedMimeType =
        originalMimeType !== false ? originalMimeType : storedMimeType;
    const trimmedMimeType =
        detectedMimeType !== false ? detectedMimeType.trim() : '';
    const declaredMimeType =
        extension !== undefined && TYPESCRIPT_EXTENSIONS.has(extension)
            ? 'text/typescript'
            : trimmedMimeType !== ''
              ? trimmedMimeType
              : 'application/octet-stream';
    const mimeType = containsSvgMarkup(sample)
        ? SVG_MIME_TYPE
        : declaredMimeType;

    const type = getAttachmentType(mimeType, sample);
    const attachment: IMessageAttachment = {
        attachmentId: safeFilename,
        type,
        mimeType,
        name: originalName,
        size: stats.size,
        ...(options.spoiler === true ? { spoiler: true } : {}),
    };

    if (type === 'image') {
        try {
            const metadata = (await getImageMetadata(filePath)) as {
                width?: number;
                height?: number;
            };
            if (
                metadata.width !== undefined &&
                metadata.height !== undefined &&
                metadata.width > 0 &&
                metadata.height > 0
            ) {
                attachment.width = metadata.width;
                attachment.height = metadata.height;
            }

            if (extension !== 'svg') {
                // The strip below removes C2PA data.
                if (await isAiGeneratedImage(filePath, mimeType)) {
                    attachment.aiGenerated = true;
                }
                const stripped = await sharp(filePath).toBuffer();
                await fsPromises.writeFile(filePath, stripped);
                stats = await fsPromises.stat(filePath);
                attachment.size = stats.size;
            }
        } catch (error) {
            logger.error(
                `Failed to read image metadata or strip EXIF data for attachment: ${safeFilename}`,
                error,
            );
        }
    }

    if (type === 'video') {
        const dimensions = await getVideoDimensions(filePath);
        attachment.width = dimensions.width;
        attachment.height = dimensions.height;
    }

    return attachment;
}

export async function buildAttachmentMetadataFromUrl(
    rawUrl: string,
): Promise<IMessageAttachment> {
    return buildAttachmentMetadata(getStoredFilenameFromUrl(rawUrl), {
        spoiler: rawUrl.endsWith('#spoiler'),
    });
}
