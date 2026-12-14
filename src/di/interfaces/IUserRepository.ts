import type { Types } from 'mongoose';
import type { AdminPermissions } from '@/permissions/AdminPermissions';
import type { NonEmptyString } from '@/types/branded';
import type { PresenceStatus } from '@/types/presence';
import type { IUser as IUserDocument } from '@/models/User';

export type NotificationPreferences = NonNullable<
    IUserDocument['notificationPreferences']
>;

// User DTO for creation
export interface CreateUserDTO {
    login: string;
    username: string;
    password: string;
    email?: string;
    displayName?: string;
    bio?: string;
    isBot?: boolean;
}

// User interface (domain model)
//
// Represents a registered user in the system
export interface IUser {
    _id: Types.ObjectId;
    snowflakeId: string;
    login?: string;
    username?: string;
    isBot?: boolean;
    botVerified?: boolean;
    displayName?: string;
    password?: string;
    passwordless?: boolean;
    recoveryKeys?: string[];
    email?: string;
    bio?: string;
    status?: string;
    profilePicture?: string;
    usernameFont?: string;
    // Visual gradient settings for the username display
    usernameGradient?: {
        enabled: boolean;
        colors: string[];
        angle: number;
    };
    // Visual glow effect settings for the username display
    usernameGlow?: {
        enabled: boolean;
        color: string;
        intensity: number;
    };
    language?: string;
    customStatus?: {
        text: string;
        emoji?: string;
        expiresAt: Date | null;
        updatedAt: Date;
    } | null;
    presenceStatus?: PresenceStatus;
    // Timestamp of when the user account was soft-deleted
    deletedAt?: Date;
    // Reason for account deletion (e.g., user request, ban)
    deletedReason?: string;
    // Anonymized username used after hard-deletion for historical message context
    anonymizedUsername?: string;
    permissions?: AdminPermissions;
    createdAt?: Date;
    updatedAt?: Date;
    pronouns?: string;
    timezone?: string | null;
    country?: string | null;
    city?: string | null;
    badges?: string[];
    totpSecret?: NonEmptyString | null;
    totpEnabled?: boolean;
    totpVerifiedAt?: Date | null;
    backupCodes?: string[];
    totpVerifyFailures?: number;
    totpLockedUntil?: Date | null;
    failedLoginAttempts?: number;
    loginLockedUntil?: Date | null;
    settings?: {
        muteNotifications?: boolean;
        useDiscordStyleMessages?: boolean;
        ownMessagesAlign?: 'left' | 'right';
        otherMessagesAlign?: 'left' | 'right';
        showYouLabel?: boolean;
        ownMessageColor?: string;
        otherMessageColor?: string;
        customFontUrl?: string;
        customFontFamily?: string;
        notificationSounds?: {
            id: string;
            name: string;
            url: string;
            enabled: boolean;
            volume?: number;
            normalizationGain?: number;
        }[];
        notificationVolume?: number;
        useDefaultSounds?: boolean;
        use24HourTime?: boolean;
        keybinds?: Record<
            string,
            {
                code: string;
                ctrl?: boolean;
                alt?: boolean;
                shift?: boolean;
                meta?: boolean;
            } | null
        >;
        sessionDuration?: '1d' | '7d' | '30d' | '90d';
    };
    banner?: string;
    bannerColor?: string;
    profilePrimaryColor?: string | null;
    profileAccentColor?: string | null;
    decorationId?: string;
    serverSettings?: {
        order: (
            | string
            | { id: string; name: string; color: string; serverIds: string[] }
        )[];
    };
    privacySettings?: {
        privateProfile?: boolean;
        hideDisplayName?: boolean;
        hidePronouns?: boolean;
        hideConnections?: boolean;
        hideBio?: boolean;
        hideStatus?: boolean;
    };
    frequentlyUsedEmojis?: FrequentlyUsedEmojiEntry[];
}

export interface FrequentlyUsedEmojiEntry {
    emoji: string;
    emojiType: 'unicode' | 'custom';
    emojiId?: string;
    count: number;
    lastUsedAt: Date;
}

export type ServerOrder = NonNullable<IUser['serverSettings']>['order'];

export interface IUserRepository {
    // Find user by ID (lean)
    findById(id: string): Promise<IUser | null>;

    findByIdWithTotpSecrets(id: string): Promise<IUser | null>;

    /**
     * Puts `serverId` first in the saved server order, removing any stale copy
     * (top level or inside a folder, dropping a folder that held only that
     * copy). An empty order is seeded with `seedServerIds` first, so servers
     * the user never placed keep their spot.
     */
    moveServerToTopOfOrder(
        userId: string,
        serverId: string,
        seedServerIds: string[],
    ): Promise<ServerOrder | null>;

    // Find multiple users by IDs
    findByIds(ids: string[]): Promise<IUser[]>;

    // Find user by login (username or email)
    findByLogin(login: string): Promise<IUser | null>;

    // Find user by username
    findByUsername(username: string): Promise<IUser | null>;

    // Find multiple users by usernames
    findByUsernames(usernames: string[]): Promise<IUser[]>;

    // Find users by username prefix from a list of user IDs
    findByUsernamePrefix(
        userIds: string[],
        prefix: string,
        limit?: number,
    ): Promise<IUser[]>;

    // Create a new user
    create(data: CreateUserDTO): Promise<IUser>;

    // Update user by ID
    update(id: string, data: Partial<IUser>): Promise<IUser | null>;

    // Soft delete user (mark as deleted without removing)
    softDelete(id: string, reason: string): Promise<boolean>;

    // Hard delete user by ID
    delete(id: string): Promise<boolean>;

    // Compare a password against the stored hash
    comparePassword(id: string, password: string): Promise<boolean>;

    // Update user's custom status
    updateCustomStatus(
        id: string,
        status: {
            text: string;
            emoji?: string;
            expiresAt: Date | null;
            updatedAt: Date;
        } | null,
    ): Promise<void>;

    // Update user's presence status
    updatePresenceStatus(id: string, status: PresenceStatus): Promise<void>;

    // Update user's profile picture
    updateProfilePicture(id: string, filename: string): Promise<void>;

    // Update user's login
    updateLogin(id: string, newLogin: string): Promise<void>;

    // Update user's password
    updatePassword(id: string, newPassword: string): Promise<void>;

    // Remove the password, mark the account passwordless, and set recovery key hashes
    enablePasswordless(id: string, recoveryKeyHashes: string[]): Promise<void>;

    // Admin recovery: restore a password, clear the passwordless flag and recovery keys
    disablePasswordless(id: string, newPassword: string): Promise<void>;

    // Atomically remove a recovery key hash; returns true only if this call removed it
    consumeRecoveryKey(id: string, keyHash: string): Promise<boolean>;

    // Update user's username style
    updateUsernameStyle(
        id: string,
        style: {
            usernameFont?: string;
            usernameGradient?: {
                enabled: boolean;
                colors: string[];
                angle: number;
            };
            usernameGlow?: {
                enabled: boolean;
                color: string;
                intensity: number;
            };
        },
    ): Promise<void>;

    // Update user's username
    updateUsername(id: string, newUsername: string): Promise<void>;

    // Update user's language preference
    updateLanguage(id: string, language: string): Promise<void>;

    // Update user's bio
    updateBio(id: string, bio: string | null): Promise<void>;

    // Update user's pronouns
    updatePronouns(id: string, pronouns: string | null): Promise<void>;

    // Update user's display name
    updateDisplayName(id: string, displayName: string | null): Promise<void>;

    // Find users with pagination and filtering (for admin)
    findMany(options: {
        limit?: number;
        offset?: number;
        search?: string;
        filter?: 'banned' | 'admin' | 'recent';
        includeDeleted?: boolean;
    }): Promise<IUser[]>;

    // Hard delete user by ID
    hardDelete(id: string): Promise<boolean>;

    // Update userPermissions
    updatePermissions(
        id: string,
        permissions: AdminPermissions,
    ): Promise<boolean>;

    // Remove a specific badge from all users
    removeBadgeFromAllUsers(badgeId: string): Promise<void>;

    // Update user settings
    updateSettings(
        id: string,
        settings: {
            muteNotifications?: boolean;
            useDiscordStyleMessages?: boolean;
            ownMessagesAlign?: 'left' | 'right';
            otherMessagesAlign?: 'left' | 'right';
            showYouLabel?: boolean;
            ownMessageColor?: string;
            otherMessageColor?: string;
            disableCustomUsernameFonts?: boolean;
            disableCustomUsernameColors?: boolean;
            disableCustomUsernameGlow?: boolean;
            limitedAnimations?: boolean;
            customFontUrl?: string;
            customFontFamily?: string;
            notificationSounds?: {
                id: string;
                name: string;
                url: string;
                enabled: boolean;
                volume?: number;
                normalizationGain?: number;
            }[];
            notificationVolume?: number;
            useDefaultSounds?: boolean;
            use24HourTime?: boolean;
            keybinds?: Record<
                string,
                {
                    code: string;
                    ctrl?: boolean;
                    alt?: boolean;
                    shift?: boolean;
                    meta?: boolean;
                } | null
            >;
            sessionDuration?: '1d' | '7d' | '30d' | '90d';
        },
    ): Promise<void>;

    // Count total users
    count(): Promise<number>;

    // Count users created after a certain date
    countCreatedAfter(date: Date): Promise<number>;

    // Update user's banner
    updateBanner(id: string, filename: string | null): Promise<void>;

    // Update user's decoration
    updateDecoration(id: string, decorationId: string | null): Promise<void>;

    clearDecorationFromAllUsers(decorationId: string): Promise<string[]>;

    findBotIdsMatching(search: string): Promise<string[]>;

    findByExactName(name: string): Promise<IUser[]>;

    updateProfileFields(
        id: string,
        fields: {
            displayName?: string;
            bio?: string;
            bannerColor?: string | null;
        },
    ): Promise<void>;

    findNotificationPreferences(
        id: string,
    ): Promise<NotificationPreferences | null>;

    updateNotificationPreferences(
        id: string,
        preferences: Partial<NotificationPreferences>,
    ): Promise<void>;

    // Replace a user's entire frequently-used emoji list
    updateFrequentlyUsedEmojis(
        id: string,
        emojis: FrequentlyUsedEmojiEntry[],
    ): Promise<void>;

    // Verify if user is currently banned
    isBanned(userId: string): Promise<boolean>;

    // Count registrations per hour for the last N hours (oldest-first array)
    countByHour(since: Date, hours: number): Promise<number[]>;

    // Count registrations per day for the last N days (oldest-first array)
    countByDay(since: Date, days: number): Promise<number[]>;

    // Count all registrations per day since the very first user (lifetime view)
    countAllByDay(): Promise<number[]>;
}
