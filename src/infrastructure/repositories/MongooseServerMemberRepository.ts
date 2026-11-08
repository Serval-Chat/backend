import {
    IServerMemberRepository,
    IServerMember,
    ServerMemberFilterOptions,
} from '@/di/interfaces/IServerMemberRepository';
import { mapUser, type MappedUser } from '@/utils/user';
import { ErrorMessages } from '@/constants/errorMessages';
import { ServerMember } from '@/models/Server';
import { User } from '@/models/User';
import { injectable } from 'inversify';
import type { PipelineStage } from 'mongoose';
import { normalizeRegexSearch } from '@/utils/regex';

const SENSITIVE_USER_FIELDS = [
    'permissions',
    'password',
    'settings',
    'language',
    'login',
    'deletedReason',
] as const;

const SENSITIVE_USER_FIELDS_SELECT = SENSITIVE_USER_FIELDS.map(
    (field) => `-${field}`,
).join(' ');

const SENSITIVE_USER_FIELDS_PROJECTION: Record<string, 0> = Object.fromEntries(
    SENSITIVE_USER_FIELDS.map((field) => [field, 0]),
);

// Mongoose Server Member repository
//
// Implements IServerMemberRepository using Mongoose ServerMember model
@injectable()
export class MongooseServerMemberRepository implements IServerMemberRepository {
    private serverMemberModel = ServerMember;
    private userModel = User;
    public constructor() {}

    public async findByServerAndUser(
        serverId: string,
        userId: string,
    ): Promise<IServerMember | null> {
        return await this.serverMemberModel
            .findOne({ serverId, userId })
            .lean();
    }

    public async findByServerId(serverId: string): Promise<IServerMember[]> {
        return await this.serverMemberModel.find({ serverId }).lean();
    }

    public async create(data: {
        serverId: string;
        userId: string;
        roles: string[];
        onboardingRequired?: boolean;
        joinedVia?: { method: 'invite' | 'vanity'; code: string };
    }): Promise<IServerMember> {
        const member = new this.serverMemberModel(data);
        return (await member.save()).toObject();
    }

    public async updateRoles(
        serverId: string,
        userId: string,
        roles: string[],
    ): Promise<IServerMember | null> {
        return await this.serverMemberModel
            .findOneAndUpdate(
                { serverId, userId },
                { roles },
                { returnDocument: 'after' },
            )
            .lean();
    }

    public async update(
        serverId: string,
        userId: string,
        data: Partial<IServerMember>,
    ): Promise<IServerMember | null> {
        return await this.serverMemberModel
            .findOneAndUpdate({ serverId, userId }, data, {
                returnDocument: 'after',
            })
            .lean();
    }

    public async setTimeout(
        serverId: string,
        userId: string,
        until: Date | null,
    ): Promise<IServerMember | null> {
        return await this.serverMemberModel
            .findOneAndUpdate(
                { serverId, userId },
                { communicationDisabledUntil: until },
                { returnDocument: 'after' },
            )
            .lean();
    }

    // Remove a member from a server
    //
    // Operation for leaving or kicking a member
    public async remove(serverId: string, userId: string): Promise<boolean> {
        const result = await this.serverMemberModel.deleteOne({
            serverId,
            userId,
        });
        return result.deletedCount > 0;
    }

    public async isMember(serverId: string, userId: string): Promise<boolean> {
        const member = await this.serverMemberModel.findOne({
            serverId,
            userId,
        });
        return !!member;
    }

    public async findAllByUserId(userId: string): Promise<IServerMember[]> {
        return await this.serverMemberModel.find({ userId }).lean();
    }

    public async findByUserId(userId: string): Promise<IServerMember[]> {
        return await this.findAllByUserId(userId);
    }

    public async findServerIdsByUserId(userId: string): Promise<string[]> {
        const members = await this.serverMemberModel
            .find({ userId })
            .select('serverId')
            .lean();
        return members.map((m) => m.serverId);
    }

    public async findUserIdsInServerIds(
        serverIds: string[],
    ): Promise<string[]> {
        if (serverIds.length === 0) return [];
        const userIds = await this.serverMemberModel
            .find({ serverId: { $in: serverIds } })
            .distinct('userId');
        return userIds;
    }

    public async countByServerId(serverId: string): Promise<number> {
        return await this.serverMemberModel.countDocuments({ serverId });
    }

    public async countByUserId(userId: string): Promise<number> {
        return await this.serverMemberModel.countDocuments({ userId });
    }

    public async findBotUserIds(serverId: string): Promise<string[]> {
        const members = await this.serverMemberModel
            .find({ serverId })
            .populate<{
                userIdUser: { isBot?: boolean; snowflakeId: string } | null;
            }>('userIdUser', 'isBot snowflakeId')
            .lean();
        return members
            .filter((m) => m.userIdUser?.isBot === true)
            .map((m) => m.userIdUser?.snowflakeId)
            .filter((id): id is string => id !== undefined);
    }

    public async setNickname(
        serverId: string,
        userId: string,
        nickname: string | null,
    ): Promise<IServerMember | null> {
        return await this.serverMemberModel
            .findOneAndUpdate(
                { serverId, userId },
                nickname === null
                    ? { $unset: { nickname: 1 } }
                    : { $set: { nickname } },
                { returnDocument: 'after' },
            )
            .lean();
    }

    public async countServersByUserIds(
        userIds: string[],
    ): Promise<Map<string, number>> {
        const counts = await this.serverMemberModel.aggregate<{
            _id: string;
            count: number;
        }>([
            { $match: { userId: { $in: userIds } } },
            { $group: { _id: '$userId', count: { $sum: 1 } } },
        ]);
        return new Map(counts.map((c) => [c._id, c.count]));
    }

    // Delete a member record by its ID
    //
    // Low-level cleanup operation
    public async deleteById(id: string): Promise<boolean> {
        const result = await this.serverMemberModel.deleteOne({
            snowflakeId: id,
        });
        return result.deletedCount > 0;
    }

    public async deleteByServerId(serverId: string): Promise<void> {
        await this.serverMemberModel.deleteMany({ serverId });
    }

    public async removeRoleFromAllMembers(
        serverId: string,
        roleId: string,
    ): Promise<void> {
        await this.serverMemberModel.updateMany(
            { serverId },
            { $pull: { roles: roleId } },
        );
    }

    public async removeRoleFromMember(
        memberId: string,
        roleId: string,
    ): Promise<IServerMember | null> {
        return await this.serverMemberModel
            .findOneAndUpdate(
                { snowflakeId: memberId },
                { $pull: { roles: roleId } },
                { returnDocument: 'after' },
            )
            .lean();
    }

    public async deleteAllForUser(
        userId: string,
    ): Promise<{ deletedCount: number }> {
        const result = await this.serverMemberModel.deleteMany({ userId });
        return { deletedCount: result.deletedCount };
    }

    // Find all members of a server with user info populated
    //
    // Performs manual population by fetching users in a separate query
    public async findByServerIdWithUserInfo(
        serverId: string,
    ): Promise<(IServerMember & { user: MappedUser | null })[]> {
        const members = await this.serverMemberModel.find({ serverId }).lean();
        const userIds = members.map((m) => m.userId);
        const users = await this.userModel
            .find({ snowflakeId: { $in: userIds } })
            .select(SENSITIVE_USER_FIELDS_SELECT)
            .lean();

        return members.map((m) => {
            const user = users.find((u) => u.snowflakeId === m.userId);
            return { ...m, user: user ? mapUser(user) : null };
        });
    }

    public async searchMembers(
        serverId: string,
        query: string,
    ): Promise<(IServerMember & { user: MappedUser | null })[]> {
        const safeQuery = normalizeRegexSearch(query);
        if (safeQuery === '') return [];

        const users = await this.userModel
            .find({
                $or: [
                    { username: { $regex: safeQuery, $options: 'i' } },
                    { displayName: { $regex: safeQuery, $options: 'i' } },
                ],
            })
            .select(SENSITIVE_USER_FIELDS_PROJECTION)
            .lean();

        const userBySnowflake = new Map(users.map((u) => [u.snowflakeId, u]));

        const userIds = users.map((u) => u.snowflakeId);
        const members = await this.serverMemberModel
            .find({ serverId, userId: { $in: userIds } })
            .lean();

        return members.map((m) => {
            const user = userBySnowflake.get(m.userId);
            return { ...m, user: user ? mapUser(user) : null };
        });
    }

    // Filtered/paginated member listing for the admin Members tab
    //
    // Combines role filtering, username/displayName search, sort, and
    // pagination in a single aggregation round trip since username-based
    // search/sort requires joining against the User collection.
    public async findByServerIdFiltered(
        serverId: string,
        filters: ServerMemberFilterOptions,
    ): Promise<{
        members: (IServerMember & { user: MappedUser | null })[];
        total: number;
    }> {
        const {
            roleId,
            search,
            sortBy = 'joinedAt',
            sortDir = 'desc',
        } = filters;

        const matchFilter: Record<string, unknown> = { serverId };
        if (roleId !== undefined && roleId !== '') matchFilter.roles = roleId;

        const matchStage: PipelineStage.Match = { $match: matchFilter };
        const lookupStage: PipelineStage.Lookup = {
            $lookup: {
                from: this.userModel.collection.name,
                let: { uid: '$userId' },
                pipeline: [
                    { $match: { $expr: { $eq: ['$snowflakeId', '$$uid'] } } },
                    { $project: SENSITIVE_USER_FIELDS_PROJECTION },
                ],
                as: 'user',
            },
        };
        const unwindStage: PipelineStage.Unwind = {
            $unwind: { path: '$user', preserveNullAndEmptyArrays: true },
        };

        const pipeline: PipelineStage[] = [
            matchStage,
            lookupStage,
            unwindStage,
        ];

        const safeSearch =
            search !== undefined && search !== ''
                ? normalizeRegexSearch(search)
                : '';
        if (safeSearch !== '') {
            const searchStage: PipelineStage.Match = {
                $match: {
                    $or: [
                        {
                            'user.username': {
                                $regex: safeSearch,
                                $options: 'i',
                            },
                        },
                        {
                            'user.displayName': {
                                $regex: safeSearch,
                                $options: 'i',
                            },
                        },
                    ],
                },
            };
            pipeline.push(searchStage);
        }

        const sortField = sortBy === 'username' ? 'user.username' : 'joinedAt';
        const sortDirection = sortDir === 'asc' ? 1 : -1;

        const facetStage: PipelineStage.Facet = {
            $facet: {
                data: [
                    { $sort: { [sortField]: sortDirection } },
                    { $skip: filters.offset },
                    { $limit: filters.limit },
                ],
                count: [{ $count: 'total' }],
            },
        };
        pipeline.push(facetStage);

        const [result] = await this.serverMemberModel.aggregate<{
            data: (IServerMember & { user?: Record<string, unknown> })[];
            count: { total: number }[];
        }>(pipeline);
        const data = result?.data ?? [];
        const total = result?.count?.[0]?.total ?? 0;

        const members = data.map((m) => {
            const { user, ...member } = m;
            return {
                ...member,
                user: user ? mapUser(user) : null,
            };
        });

        return { members, total };
    }

    public async addRole(
        serverId: string,
        userId: string,
        roleId: string,
    ): Promise<IServerMember> {
        const member = await this.serverMemberModel
            .findOneAndUpdate(
                { serverId, userId },
                { $addToSet: { roles: roleId } },
                { returnDocument: 'after' },
            )
            .lean();
        if (!member) throw new Error(ErrorMessages.MEMBER.NOT_FOUND);
        return member;
    }

    public async removeRole(
        serverId: string,
        userId: string,
        roleId: string,
    ): Promise<IServerMember> {
        const member = await this.serverMemberModel
            .findOneAndUpdate(
                { serverId, userId },
                { $pull: { roles: roleId } },
                { returnDocument: 'after' },
            )
            .lean();
        if (!member) throw new Error(ErrorMessages.MEMBER.NOT_FOUND);
        return member;
    }

    public async removeRoleFromAll(
        serverId: string,
        roleId: string,
    ): Promise<void> {
        await this.removeRoleFromAllMembers(serverId, roleId);
    }
}
