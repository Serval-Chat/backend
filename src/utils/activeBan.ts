import type { IBanRepository } from '@/di/interfaces/IBanRepository';

export interface BanInfo {
    reason: string;
    expirationTimestamp?: Date;
}

export async function findActiveBanInfo(
    banRepo: IBanRepository,
    userId: string,
): Promise<BanInfo | null> {
    await banRepo.checkExpired(userId);
    const ban = await banRepo.findActiveByUserId(userId);
    if (ban === null) return null;
    return {
        reason: ban.reason,
        ...(ban.expirationTimestamp !== undefined && {
            expirationTimestamp: ban.expirationTimestamp,
        }),
    };
}
