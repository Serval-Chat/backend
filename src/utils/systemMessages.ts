export const SYSTEM_MESSAGE_TYPES = [
    'member_join',
    'member_leave',
    'friend_accepted',
    'message_pinned',
] as const;

export type SystemMessageType = (typeof SYSTEM_MESSAGE_TYPES)[number];

// Frontend phrase list lengths; lists are append-only so variants stay valid.
export const SYSTEM_MESSAGE_VARIANT_COUNTS: Record<SystemMessageType, number> =
    {
        member_join: 8,
        member_leave: 4,
        friend_accepted: 4,
        message_pinned: 4,
    };

export const pickSystemMessageVariant = (type: SystemMessageType): number =>
    Math.floor(Math.random() * SYSTEM_MESSAGE_VARIANT_COUNTS[type]);

// Only system messages store `type`.
export const isSystemMessage = (message: { type?: string | null }): boolean =>
    message.type !== undefined && message.type !== null;
