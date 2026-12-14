import {
    resolveSerializedCustomStatus,
    type SerializedCustomStatus,
} from '@/utils/status';
import {
    type AdminPermissions,
    DEFAULT_PERMISSIONS,
} from '@/permissions/AdminPermissions';
import type { PresenceStatus } from '@/types/presence';

export interface Badge {
    id: string;
    name: string;
    description: string;
    icon: string;
    iconImage?: string;
    color: string;
    createdAt: Date;
}

export const toPublicBadge = (badge: Badge): Badge => ({
    id: badge.id,
    name: badge.name,
    description: badge.description,
    icon: badge.icon,
    iconImage: badge.iconImage,
    color: badge.color,
    createdAt: badge.createdAt,
});

export interface ServerFolder {
    id: string;
    name: string;
    color: string;
    serverIds: string[];
}

export interface ServerSettings {
    order: (string | ServerFolder)[];
}

export interface UserConnection {
    id: string;
    type: 'Website';
    value: string;
    status?: 'pending' | 'verified';
    recordType?: 'TXT' | 'HTTPS';
    recordName?: string;
    recordValue?: string;
    filePath?: string;
    fileUrl?: string;
    fileContent?: string;
    expiresAt?: Date;
}

export interface DBUser {
    _id: { toString(): string };
    id?: string;
    snowflakeId: string;
    username: string;
    login: string;
    displayName?: string | null;
    profilePicture?: string | null;
    isBot?: boolean;
    botVerified?: boolean;
    usernameFont?: string;
    usernameGradient?: { enabled: boolean; colors: string[]; angle: number };
    usernameGlow?: { enabled: boolean; color: string; intensity: number };
    customStatus?: {
        text: string;
        emoji?: string;
        expiresAt: Date | null;
        updatedAt: Date;
    } | null;
    presenceStatus?: PresenceStatus;
    createdAt: Date;
    bio?: string;
    pronouns?: string;
    badges?: string[] | Badge[];
    decorationId?: string;
    deletedAt?: Date | null;
    anonymizedUsername?: string | null;
    banner?: string | null;
    bannerColor?: string | null;
    profilePrimaryColor?: string | null;
    profileAccentColor?: string | null;
    settings?: {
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
    };
    totpEnabled?: boolean;
    passwordless?: boolean;
    serverSettings?: ServerSettings;
    permissions?: AdminPermissions;
    connections?: UserConnection[];
    privacySettings?: {
        privateProfile?: boolean;
        hideDisplayName?: boolean;
        hidePronouns?: boolean;
        hideConnections?: boolean;
        hideBio?: boolean;
        hideStatus?: boolean;
    };
}

export interface MappedUser {
    id: string;
    username: string;
    login?: string;
    displayName: string | null;
    profilePicture: string | null;
    isBot: boolean;
    botVerified: boolean;
    usernameFont: string;
    usernameGradient: { enabled: boolean; colors: string[]; angle: number };
    usernameGlow: { enabled: boolean; color: string; intensity: number };
    customStatus: SerializedCustomStatus | null;
    presenceStatus: PresenceStatus;
    createdAt: Date;
    bio: string;
    pronouns: string;
    badges: Badge[];
    decorationId?: string;
    deletedAt: Date | null;
    anonymizedUsername: string | null;
    banner: string | null;
    bannerColor?: string | null;
    profilePrimaryColor?: string | null;
    profileAccentColor?: string | null;
    permissions?: AdminPermissions;
    settings?: DBUser['settings'];
    totpEnabled?: boolean;
    passwordless: boolean;
    serverSettings?: ServerSettings;
    connections?: UserConnection[];
}

export interface MapUserOptions {
    includePermissions?: boolean;
    includeTotp?: boolean;
    includeSettings?: boolean;
    includeLogin?: boolean;
}

export function mapUser(user: DBUser, options?: MapUserOptions): MappedUser;
export function mapUser(
    user: unknown,
    options?: MapUserOptions,
): MappedUser | null;
export function mapUser(
    user: DBUser | unknown,
    options: MapUserOptions = {},
): MappedUser | null {
    if (user === undefined || user === null || typeof user !== 'object')
        return null;
    const u = user as DBUser;

    const profilePictureUrl = u.deletedAt
        ? '/images/deleted-cat.jpg'
        : u.profilePicture !== undefined && u.profilePicture !== ''
          ? `/api/v1/profile/picture/${u.profilePicture}`
          : null;

    const populatedBadges: Badge[] = Array.isArray(u.badges)
        ? u.badges.filter((b): b is Badge => typeof b === 'object' && 'id' in b)
        : [];

    return {
        id: u.snowflakeId,
        username: u.username,
        displayName: u.displayName ?? null,
        profilePicture: profilePictureUrl,
        isBot: u.isBot ?? false,
        botVerified: u.botVerified ?? false,
        usernameFont: u.usernameFont ?? 'default',
        usernameGradient: u.usernameGradient ?? {
            enabled: false,
            colors: ['#ffffff', '#ffffff'],
            angle: 90,
        },
        usernameGlow: u.usernameGlow ?? {
            enabled: false,
            color: '#ffffff',
            intensity: 5,
        },
        customStatus: resolveSerializedCustomStatus(u.customStatus),
        presenceStatus: u.presenceStatus ?? 'online',
        createdAt: u.createdAt,
        bio: u.bio ?? '',
        pronouns: u.pronouns ?? '',
        badges: populatedBadges,
        decorationId: u.decorationId,
        deletedAt: u.deletedAt ?? null,
        anonymizedUsername: u.anonymizedUsername ?? null,
        banner:
            u.banner !== undefined && u.banner !== ''
                ? `/api/v1/profile/banner/${u.banner}`
                : null,
        bannerColor: u.bannerColor ?? null,
        profilePrimaryColor: u.profilePrimaryColor ?? null,
        profileAccentColor: u.profileAccentColor ?? null,
        passwordless: u.passwordless ?? false,
        ...(options.includePermissions === true && {
            permissions: u.permissions ?? DEFAULT_PERMISSIONS,
        }),
        ...(options.includeSettings === true && {
            settings: u.settings,
        }),
        ...(options.includeTotp === true && {
            totpEnabled: u.totpEnabled ?? false,
        }),
        ...(options.includeLogin === true && {
            login: u.login,
        }),
        connections: u.connections,
    };
}
