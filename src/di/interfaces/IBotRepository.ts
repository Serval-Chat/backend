import type { BotPermissions, IBot } from '@/models/Bot';

export type BotWithUser = IBot & {
    userIdUser?: {
        snowflakeId?: string;
        username?: string;
        displayName?: string | null;
        bio?: string;
        profilePicture?: string;
        banner?: string;
        bannerColor?: string;
        isBot?: boolean;
        botVerified?: boolean;
        createdAt?: Date;
    } | null;
};

export type BotUserView = 'public' | 'owner';

export type BotVerificationChanges = Partial<
    Pick<IBot, 'verified' | 'verificationOverride' | 'verificationRequested'>
>;

export interface IBotRepository {
    findByUserId(userId: string): Promise<IBot | null>;
    findByClientId(clientId: string): Promise<IBot | null>;
    findByUserIds(userIds: string[]): Promise<IBot[]>;
    findByClientIdWithUser(
        clientId: string,
        view: BotUserView,
    ): Promise<BotWithUser | null>;
    findByOwnerWithUser(ownerId: string): Promise<BotWithUser[]>;
    countByOwner(ownerId: string): Promise<number>;
    create(data: {
        clientId: string;
        botTokenHash: string;
        userId: string;
        ownerId: string;
        botPermissions: BotPermissions;
    }): Promise<IBot>;
    updatePermissions(clientId: string, changes: BotPermissions): Promise<void>;
    updateTokenHash(clientId: string, botTokenHash: string): Promise<void>;
    delete(clientId: string): Promise<void>;
    listForAdmin(options: {
        userIds?: string[];
        limit: number;
        offset: number;
    }): Promise<BotWithUser[]>;
    listAwaitingReview(options: {
        limit: number;
        offset: number;
    }): Promise<BotWithUser[]>;
    countAwaitingReview(): Promise<number>;
    updateVerification(
        clientId: string,
        changes: BotVerificationChanges,
    ): Promise<void>;
}
