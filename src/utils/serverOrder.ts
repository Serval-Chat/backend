import type {
    IServer,
    IServerRepository,
} from '@/di/interfaces/IServerRepository';
import type { IServerMemberRepository } from '@/di/interfaces/IServerMemberRepository';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { WsServer } from '@/ws/server';

/** The user's servers, in the order clients show servers they never placed. */
export const findUserServers = async (
    serverMemberRepo: IServerMemberRepository,
    serverRepo: IServerRepository,
    userId: string,
): Promise<IServer[]> => {
    const memberships = await serverMemberRepo.findByUserId(userId);
    return await serverRepo.findByIds(memberships.map((m) => m.serverId));
};

export const moveJoinedServerToTop = async (
    deps: {
        userRepo: IUserRepository;
        serverMemberRepo: IServerMemberRepository;
        serverRepo: IServerRepository;
        wsServer: WsServer;
    },
    userId: string,
    serverId: string,
): Promise<void> => {
    const user = await deps.userRepo.findById(userId);
    if (user === null) return;

    const seedServerIds =
        (user.serverSettings?.order.length ?? 0) > 0
            ? []
            : (
                  await findUserServers(
                      deps.serverMemberRepo,
                      deps.serverRepo,
                      userId,
                  )
              ).map((s) => s.id);

    const order = await deps.userRepo.moveServerToTopOfOrder(
        userId,
        serverId,
        seedServerIds,
    );
    if (order === null) return;

    deps.wsServer.broadcastToUser(userId, {
        type: 'user_updated',
        payload: { userId, serverSettings: { order } },
    });
};
