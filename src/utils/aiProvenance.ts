import { Context, Reader } from '@contentauth/c2pa-node';

import logger from '@/utils/logger';

const AI_SOURCE_TYPES = new Set([
    'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
    'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia',
]);

// No network access (SSRF); signer trust is unused.
const readerContext = new Context({
    verify: {
        remoteManifestFetch: false,
        ocspFetch: false,
        verifyAfterReading: false,
        verifyTrust: false,
    },
});

interface ActionsAssertion {
    label?: string;
    data?: { actions?: { digitalSourceType?: unknown }[] };
}

export async function isAiGeneratedImage(
    filePath: string,
    mimeType: string,
): Promise<boolean> {
    try {
        const reader = await Reader.fromAsset(
            { path: filePath, mimeType },
            readerContext,
        );
        if (reader === null) {
            return false;
        }

        // Edited AI images keep the AI source in an ingredient manifest.
        return Object.values(reader.json().manifests ?? {}).some((manifest) =>
            ((manifest.assertions ?? []) as ActionsAssertion[]).some(
                (assertion) =>
                    assertion.label?.startsWith('c2pa.actions') === true &&
                    (assertion.data?.actions ?? []).some(
                        (action) =>
                            typeof action.digitalSourceType === 'string' &&
                            AI_SOURCE_TYPES.has(action.digitalSourceType),
                    ),
            ),
        );
    } catch (error) {
        logger.debug(`No readable C2PA manifest in ${filePath}`, error);
        return false;
    }
}
