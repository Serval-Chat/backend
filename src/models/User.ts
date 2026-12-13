import { mongooseIdPlugin } from '@/utils/mongooseId';
import { snowflakeIdPlugin } from '@/utils/snowflake';
import type { Document, Types } from 'mongoose';
import { Schema, model } from 'mongoose';
import bcrypt from 'bcrypt';
import type { AdminPermissions } from '@/permissions/AdminPermissions';
import { PRESENCE_STATUSES, type PresenceStatus } from '@/types/presence';
import { MAX_FREQUENTLY_USED_EMOJIS } from '@/constants/frequentlyUsedEmoji';

export enum MessageAlignment {
    LEFT = 'left',
    RIGHT = 'right',
}

export enum SessionDuration {
    ONE_DAY = '1d',
    SEVEN_DAYS = '7d',
    THIRTY_DAYS = '30d',
    NINETY_DAYS = '90d',
}

export const SESSION_DURATION_DAYS: Record<SessionDuration, number> = {
    [SessionDuration.ONE_DAY]: 1,
    [SessionDuration.SEVEN_DAYS]: 7,
    [SessionDuration.THIRTY_DAYS]: 30,
    [SessionDuration.NINETY_DAYS]: 90,
};

export function sessionDurationFor(user: {
    settings?: { sessionDuration?: string };
}): string {
    return user.settings?.sessionDuration ?? SessionDuration.THIRTY_DAYS;
}

// User interface
//
// Represents a registered user in the system
// Includes profile settings, permissions, and security fields
export interface IUser extends Document {
    snowflakeId: string;
    _id: Types.ObjectId;
    login: string;
    username: string;
    password?: string;
    passwordless?: boolean;
    recoveryKeys?: string[];
    isBot?: boolean;
    botVerified: boolean;
    profilePicture?: string;
    usernameFont?: string; // Stored as a string but typed by Mongoose enum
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
    language?: string;
    customStatus?: {
        text: string;
        emoji?: string;
        expiresAt: Date | null;
        updatedAt: Date;
    } | null;
    presenceStatus?: PresenceStatus;
    createdAt: Date;
    permissions?: AdminPermissions;
    deletedAt?: Date;
    deletedReason?: string;
    anonymizedUsername?: string;
    displayName?: string;
    bio?: string;
    pronouns?: string;
    timezone?: string | null;
    country?: string | null;
    city?: string | null;
    badges?: string[]; // Array of badge IDs
    decorationId?: string;
    totpSecret?: string | null;
    totpEnabled?: boolean;
    totpVerifiedAt?: Date | null;
    backupCodes?: string[];
    totpVerifyFailures?: number;
    totpLockedUntil?: Date | null;
    failedLoginAttempts?: number;
    loginLockedUntil?: Date | null;
    notificationPreferences?: {
        mention: boolean;
        friend_request: boolean;
        custom: boolean;
    };
    settings?: {
        muteNotifications?: boolean;
        useDiscordStyleMessages?: boolean;
        ownMessagesAlign?: MessageAlignment;
        otherMessagesAlign?: MessageAlignment;
        showYouLabel?: boolean;
        ownMessageColor?: string;
        otherMessageColor?: string;
        disableCustomUsernameFonts?: boolean;
        disableCustomUsernameColors?: boolean;
        disableCustomUsernameGlow?: boolean;
        limitedAnimations?: boolean;
        showUsersPronouns?: boolean;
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
        sessionDuration?: SessionDuration;
    };
    banner?: string;
    bannerColor?: string;
    profilePrimaryColor?: string;
    profileAccentColor?: string;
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
    frequentlyUsedEmojis?: {
        emoji: string;
        emojiType: 'unicode' | 'custom';
        emojiId?: string;
        count: number;
        lastUsedAt: Date;
    }[];
    comparePassword(candidate: string): Promise<boolean>;
}

export const VALID_FONTS = [
    'default',
    'Audiowide',
    'Bebas Neue',
    'Betania Patmos',
    'Google Sans Code',
    'Noto Sans',
    'Pacifico',
    'Playpen Sans Deva',
    'Rampart One',
    'Roboto',
    'Workbench',
];

const schema = new Schema<IUser>(
    {
        login: { type: String, required: true, unique: true },
        username: { type: String, required: true, unique: true },
        displayName: { type: String, maxlength: 32, trim: true },
        password: { type: String, required: false, select: false },
        passwordless: { type: Boolean, default: false },
        recoveryKeys: { type: [String], default: [], select: false },
        isBot: { type: Boolean, default: false },
        botVerified: { type: Boolean, default: false },
        profilePicture: { type: String, required: false },
        usernameFont: {
            type: String,
            enum: VALID_FONTS,
            required: false,
            default: 'default',
        },
        usernameGradient: {
            enabled: { type: Boolean, default: false },
            colors: { type: [String], default: ['#ffffff', '#ffffff'] },
            angle: { type: Number, default: 90 },
        },
        usernameGlow: {
            enabled: { type: Boolean, default: false },
            color: { type: String, default: '#ffffff' },
            intensity: { type: Number, default: 5 },
        },
        language: { type: String, required: false, default: 'en' },
        customStatus: {
            type: new Schema(
                {
                    text: { type: String, maxlength: 120 },
                    emoji: { type: String, maxlength: 64 },
                    expiresAt: { type: Date, default: null },
                    updatedAt: { type: Date, default: Date.now },
                },
                { _id: false },
            ),
            default: null,
        },
        presenceStatus: {
            type: String,
            enum: PRESENCE_STATUSES,
            default: 'online',
        },
        createdAt: { type: Date, default: Date.now },
        permissions: {
            adminAccess: { type: Boolean, default: false },
            viewUsers: { type: Boolean, default: false },
            manageUsers: { type: Boolean, default: false },
            manageBadges: { type: Boolean, default: false },
            banUsers: { type: Boolean, default: false },
            viewBans: { type: Boolean, default: false },
            warnUsers: { type: Boolean, default: false },
            viewLogs: { type: Boolean, default: false },
            viewReports: { type: Boolean, default: false },
            manageServer: { type: Boolean, default: false },
            manageInvites: { type: Boolean, default: false },
            manageBots: { type: Boolean, default: false },
        },
        deletedAt: { type: Date },
        deletedReason: { type: String },
        anonymizedUsername: { type: String },
        bio: { type: String, maxlength: 500, trim: true },
        pronouns: { type: String, maxlength: 60, trim: true },
        timezone: { type: String, maxlength: 64, default: null },
        country: { type: String, maxlength: 2, default: null },
        city: { type: String, maxlength: 64, trim: true, default: null },
        badges: { type: [String], default: [] },
        decorationId: { type: String, required: false },
        totpSecret: { type: String, default: null, select: false },
        totpEnabled: { type: Boolean, default: false },
        totpVerifiedAt: { type: Date, default: null },
        backupCodes: { type: [String], default: [], select: false },
        totpVerifyFailures: { type: Number, default: 0 },
        totpLockedUntil: { type: Date, default: null },
        failedLoginAttempts: { type: Number, default: 0 },
        loginLockedUntil: { type: Date, default: null },
        settings: {
            muteNotifications: { type: Boolean, default: false },
            useDiscordStyleMessages: { type: Boolean, default: false },
            ownMessagesAlign: {
                type: String,
                enum: Object.values(MessageAlignment),
                default: MessageAlignment.RIGHT,
            },
            otherMessagesAlign: {
                type: String,
                enum: Object.values(MessageAlignment),
                default: MessageAlignment.LEFT,
            },
            showYouLabel: { type: Boolean, default: true },
            ownMessageColor: { type: String, default: '#5865f2' },
            otherMessageColor: { type: String, default: '#5865f2' },
            disableCustomUsernameFonts: { type: Boolean, default: false },
            disableCustomUsernameColors: { type: Boolean, default: false },
            disableCustomUsernameGlow: { type: Boolean, default: false },
            limitedAnimations: { type: Boolean, default: false },
            showUsersPronouns: { type: Boolean, default: false },
            customFontUrl: { type: String, default: '' },
            customFontFamily: { type: String, default: '' },
            notificationSounds: {
                type: [
                    new Schema(
                        {
                            id: { type: String, required: true },
                            name: { type: String, required: true },
                            url: { type: String, required: true },
                            enabled: { type: Boolean, default: true },
                            volume: {
                                type: Number,
                                default: 1,
                                min: 0,
                                max: 1,
                            },
                            normalizationGain: {
                                type: Number,
                                default: 1,
                                min: 0.25,
                                max: 4,
                            },
                        },
                        { _id: false },
                    ),
                ],
                default: [],
            },
            notificationVolume: {
                type: Number,
                default: 1,
                min: 0,
                max: 1,
            },
            useDefaultSounds: { type: Boolean, default: true },
            use24HourTime: { type: Boolean, default: false },
            keybinds: { type: Schema.Types.Mixed, default: {} },
            sessionDuration: {
                type: String,
                enum: Object.values(SessionDuration),
                default: SessionDuration.THIRTY_DAYS,
            },
        },
        notificationPreferences: {
            type: {
                mention: { type: Boolean, default: true },
                friend_request: { type: Boolean, default: true },
                custom: { type: Boolean, default: true },
            },
            default: () => ({
                mention: true,
                friend_request: true,
                custom: true,
            }),
        },
        banner: { type: String, required: false },
        bannerColor: { type: String, required: false },
        profilePrimaryColor: { type: String, required: false },
        profileAccentColor: { type: String, required: false },
        serverSettings: {
            order: {
                type: [Schema.Types.Mixed],
                default: [],
            },
        },
        privacySettings: {
            privateProfile: { type: Boolean, default: false },
            hideDisplayName: { type: Boolean, default: false },
            hidePronouns: { type: Boolean, default: false },
            hideConnections: { type: Boolean, default: false },
            hideBio: { type: Boolean, default: false },
            hideStatus: { type: Boolean, default: false },
        },
        frequentlyUsedEmojis: {
            type: [
                new Schema(
                    {
                        emoji: { type: String, required: true, maxlength: 100 },
                        emojiType: {
                            type: String,
                            enum: ['unicode', 'custom'],
                            required: true,
                        },
                        emojiId: { type: String, required: false },
                        count: { type: Number, required: true, min: 1 },
                        lastUsedAt: { type: Date, required: true },
                    },
                    { _id: false },
                ),
            ],
            default: [],
            validate: {
                validator: (arr: unknown[]): boolean =>
                    arr.length <= MAX_FREQUENTLY_USED_EMOJIS,
                message: `frequentlyUsedEmojis cannot exceed ${MAX_FREQUENTLY_USED_EMOJIS} entries`,
            },
        },
    },
    {
        toJSON: { virtuals: true },
        toObject: { virtuals: true },
    },
);

// Virtual getter for deleted status based on deletedAt
schema.virtual('deleted').get(function () {
    return !!this.deletedAt;
});

// Virtual getter for display username
//
// Returns the anonymized username if the user is soft-deleted,
// Otherwise returns the real username
schema.virtual('displayUsername').get(function () {
    return this.deletedAt !== undefined &&
        this.anonymizedUsername !== undefined &&
        this.anonymizedUsername !== ''
        ? this.anonymizedUsername
        : this.username;
});

schema.post('init', function (doc) {
    if (
        typeof doc.usernameFont === 'string' &&
        !VALID_FONTS.includes(doc.usernameFont)
    ) {
        doc.usernameFont = 'default';
    }
});

schema.pre('validate', function () {
    if (
        typeof this.usernameFont === 'string' &&
        !VALID_FONTS.includes(this.usernameFont)
    ) {
        this.usernameFont = 'default';
    }
});

schema.pre('save', async function () {
    if (!this.isModified('password') || this.password === undefined) return;
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

schema.methods.comparePassword = function (candidate: string) {
    if (this.password === undefined) return Promise.resolve(false);
    return bcrypt.compare(candidate, this.password);
};

schema.plugin(mongooseIdPlugin);

schema.plugin(snowflakeIdPlugin);

// User model
export const User = model<IUser>('User', schema);
