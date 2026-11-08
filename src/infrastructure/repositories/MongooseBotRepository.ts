import { injectable } from 'inversify';
import type { QueryFilter } from 'mongoose';
import { Bot, type BotPermissions, type IBot } from '@/models/Bot';
import type {
    BotUserView,
    BotVerificationChanges,
    BotWithUser,
    IBotRepository,
} from '@/di/interfaces/IBotRepository';

const BOT_USER_FIELDS: Record<BotUserView, string> = {
    public: 'username displayName bio profilePicture banner bannerColor usernameGradient isBot botVerified',
    owner: 'username displayName bio profilePicture banner bannerColor isBot botVerified createdAt',
};

@injectable()
export class MongooseBotRepository implements IBotRepository {
    public async findByUserId(userId: string): Promise<IBot | null> {
        return await Bot.findOne({ userId }).lean();
    }

    public async findByClientId(clientId: string): Promise<IBot | null> {
        return await Bot.findOne({ clientId }).lean();
    }

    public async findByUserIds(userIds: string[]): Promise<IBot[]> {
        return await Bot.find({ userId: { $in: userIds } }).lean();
    }

    public async findByClientIdWithUser(
        clientId: string,
        view: BotUserView,
    ): Promise<BotWithUser | null> {
        return await Bot.findOne({ clientId })
            .populate('userIdUser', BOT_USER_FIELDS[view])
            .lean<BotWithUser>();
    }

    public async findByOwnerWithUser(ownerId: string): Promise<BotWithUser[]> {
        return await Bot.find({ ownerId })
            .populate('userIdUser', BOT_USER_FIELDS.owner)
            .sort({ createdAt: -1 })
            .lean<BotWithUser[]>();
    }

    public async countByOwner(ownerId: string): Promise<number> {
        return await Bot.countDocuments({ ownerId });
    }

    public async create(data: {
        clientId: string;
        botTokenHash: string;
        userId: string;
        ownerId: string;
        botPermissions: BotPermissions;
    }): Promise<IBot> {
        return await Bot.create(data);
    }

    public async updatePermissions(
        clientId: string,
        changes: BotPermissions,
    ): Promise<void> {
        const update: Record<string, boolean> = {};
        for (const [key, value] of Object.entries(changes)) {
            update[`botPermissions.${key}`] = value;
        }
        if (Object.keys(update).length === 0) return;
        await Bot.updateOne({ clientId }, { $set: update });
    }

    public async updateTokenHash(
        clientId: string,
        botTokenHash: string,
    ): Promise<void> {
        await Bot.updateOne({ clientId }, { botTokenHash });
    }

    public async delete(clientId: string): Promise<void> {
        await Bot.deleteOne({ clientId });
    }

    public async listForAdmin(options: {
        userIds?: string[];
        limit: number;
        offset: number;
    }): Promise<BotWithUser[]> {
        return await this.listWithUsers(
            options.userIds === undefined
                ? {}
                : { userId: { $in: options.userIds } },
            options,
        );
    }

    public async listAwaitingReview(options: {
        limit: number;
        offset: number;
    }): Promise<BotWithUser[]> {
        return await this.listWithUsers(
            { verificationRequested: true },
            options,
        );
    }

    public async countAwaitingReview(): Promise<number> {
        return await Bot.countDocuments({ verificationRequested: true });
    }

    public async updateVerification(
        clientId: string,
        changes: BotVerificationChanges,
    ): Promise<void> {
        await Bot.updateOne({ clientId }, changes);
    }

    private async listWithUsers(
        filter: QueryFilter<IBot>,
        options: { limit: number; offset: number },
    ): Promise<BotWithUser[]> {
        return await Bot.find(filter)
            .populate('userIdUser', 'username displayName profilePicture')
            .sort({ createdAt: -1 })
            .skip(options.offset)
            .limit(options.limit)
            .lean<BotWithUser[]>();
    }
}
