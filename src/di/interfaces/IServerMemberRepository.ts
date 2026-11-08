import type { Types } from 'mongoose';
import { type MappedUser } from '@/utils/user';

// Server Member interface
//
// Represents a user's membership in a server, including their roles
export interface IServerMember {
    _id: Types.ObjectId;
    snowflakeId: string;
    serverId: string;
    userId: string;
    // List of role IDs assigned to the member
    roles: string[];
    // Timestamp of when the user joined the server
    joinedAt?: Date;
    communicationDisabledUntil?: Date;
    nickname?: string;
    onboardingRequired?: boolean;
    rulesAcceptedAt?: Date | null;
    onboardingCompletedAt?: Date | null;
    hiddenChannelIds?: string[];
    hiddenCategoryIds?: string[];
    joinedVia?: { method: 'invite' | 'vanity'; code: string };
}

// Filters accepted by findByServerIdFiltered
export interface ServerMemberFilterOptions {
    roleId?: string;
    search?: string;
    sortBy?: 'joinedAt' | 'username';
    sortDir?: 'asc' | 'desc';
    limit: number;
    offset: number;
}

// Server Member Repository Interface
//
// Encapsulates server member operations
export interface IServerMemberRepository {
    // Find member by server and user ID
    findByServerAndUser(
        serverId: string,
        userId: string,
    ): Promise<IServerMember | null>;

    // Find all members of a server
    findByServerId(serverId: string): Promise<IServerMember[]>;

    // Create a new server member
    create(data: {
        serverId: string;
        userId: string;
        roles: string[];
        onboardingRequired?: boolean;
        joinedVia?: { method: 'invite' | 'vanity'; code: string };
    }): Promise<IServerMember>;

    // Update member roles
    updateRoles(
        serverId: string,
        userId: string,
        roles: string[],
    ): Promise<IServerMember | null>;

    update(
        serverId: string,
        userId: string,
        data: Partial<IServerMember>,
    ): Promise<IServerMember | null>;

    // Timeout (wow really?)
    setTimeout(
        serverId: string,
        userId: string,
        until: Date | null,
    ): Promise<IServerMember | null>;

    // Remove member from server
    remove(serverId: string, userId: string): Promise<boolean>;

    // Check if user is member of server
    isMember(serverId: string, userId: string): Promise<boolean>;

    // Find all server memberships for a user
    findAllByUserId(userId: string): Promise<IServerMember[]>;

    // Find server memberships for a user (alias for findAllByUserId)
    findByUserId(userId: string): Promise<IServerMember[]>;

    // Find all server IDs for a user
    findServerIdsByUserId(userId: string): Promise<string[]>;

    // Find all user IDs that are members of any of the given servers
    findUserIdsInServerIds(serverIds: string[]): Promise<string[]>;

    // Count members by server ID
    countByServerId(serverId: string): Promise<number>;

    countServersByUserIds(userIds: string[]): Promise<Map<string, number>>;

    countByUserId(userId: string): Promise<number>;

    findBotUserIds(serverId: string): Promise<string[]>;

    setNickname(
        serverId: string,
        userId: string,
        nickname: string | null,
    ): Promise<IServerMember | null>;

    // Delete server member by ID
    deleteById(memberId: string): Promise<boolean>;

    // Delete member by server ID (cleanup)
    deleteByServerId(serverId: string): Promise<void>;

    // Remove a role from all members in a server
    removeRoleFromAllMembers(serverId: string, roleId: string): Promise<void>;

    // Remove a role from a specific member
    removeRoleFromMember(
        memberId: string,
        roleId: string,
    ): Promise<IServerMember | null>;

    // Delete all server memberships for a user (for hard delete)
    deleteAllForUser(userId: string): Promise<{ deletedCount: number }>;

    // Find all members of a server with user info populated
    findByServerIdWithUserInfo(
        serverId: string,
    ): Promise<(IServerMember & { user: MappedUser | null })[]>;

    // Search for members in a server
    searchMembers(
        serverId: string,
        query: string,
    ): Promise<(IServerMember & { user: MappedUser | null })[]>;

    // Filtered/paginated member listing for the admin Members tab
    findByServerIdFiltered(
        serverId: string,
        filters: ServerMemberFilterOptions,
    ): Promise<{
        members: (IServerMember & { user: MappedUser | null })[];
        total: number;
    }>;

    // Add a role to a member
    addRole(
        serverId: string,
        userId: string,
        roleId: string,
    ): Promise<IServerMember>;

    // Remove a role from a member
    removeRole(
        serverId: string,
        userId: string,
        roleId: string,
    ): Promise<IServerMember>;

    // Remove a role from all members in a server (cleanup)
    removeRoleFromAll(serverId: string, roleId: string): Promise<void>;
}
