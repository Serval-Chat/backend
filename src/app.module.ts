import { Module, MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { trace } from '@opentelemetry/api';
import { MONGO_URI } from '@/config/env';
import { LOKI_HOST, LOG_LEVEL, PROJECT_LEVEL } from '@/config/env';
import { DatabaseModule } from './modules/database/database.module';
import { RepositoryModule } from './modules/repository/repository.module';
import { InfrastructureModule } from './modules/infrastructure/infrastructure.module';
import { ServicesModule } from './modules/services/services.module';
import { AuthModule, AuthGuard } from './modules/auth/auth.module';
import { AuthController } from './controllers/AuthController';
import { PasskeyController } from './controllers/PasskeyController';
import { PasswordlessController } from './controllers/PasswordlessController';
import { DesktopAuthController } from './controllers/DesktopAuthController';
import { AdminPasswordlessController } from './controllers/AdminPasswordlessController';
import { SessionController } from './controllers/SessionController';
import { BlockController } from './controllers/BlockController';
import { AdminController } from './controllers/AdminController';
import { AdminBadgeController } from './controllers/AdminBadgeController';
import { BadgeIconController } from './controllers/BadgeIconController';
import { AdminInviteController } from './controllers/AdminInviteController';
import { UserPingController } from './controllers/UserPingController';
import { ExportController } from './controllers/ExportController';
import { UserWarningController } from './controllers/UserWarningController';
import { ApiErrorFilter } from './filters/ApiErrorFilter';
import { EmojiController } from './controllers/EmojiController';
import { FileController } from './controllers/FileController';
import { FileCompatibilityController } from './controllers/FileCompatibilityController';
import { NotificationSoundController } from './controllers/NotificationSoundController';

import { FriendshipController } from './controllers/FriendshipController';
import { ProfileController } from './controllers/ProfileController';
import { ReactionController } from './controllers/ReactionController';
import { ServerChannelController } from './controllers/ServerChannelController';
import { ServerController } from './controllers/ServerController';
import { ServerMemberController } from './controllers/ServerMemberController';
import { ServerInviteController } from './controllers/ServerInviteController';
import { VanityLinkController } from './controllers/VanityLinkController';
import { ServerRoleController } from './controllers/ServerRoleController';
import { ServerEmojiController } from './controllers/ServerEmojiController';
import { ServerStickerController } from './controllers/ServerStickerController';
import { StickerController } from './controllers/StickerController';
import { ServerMessageController } from './controllers/ServerMessageController';
import { ServerMessageSearchController } from './controllers/ServerMessageSearchController';
import { UserMessageSearchController } from './controllers/UserMessageSearchController';
import { ServerPublicController } from './controllers/ServerPublicController';
import { ServerDiscoveryController } from './controllers/ServerDiscoveryController';
import { SystemController } from './controllers/SystemController';
import { UserMessageController } from './controllers/UserMessageController';
import { UserChannelController } from './controllers/UserChannelController';
import { ChannelMessageController } from './controllers/ChannelMessageController';
import { SettingsController } from './controllers/SettingsController';
import { PushController } from './controllers/PushController';
import { KlipyController } from './controllers/KlipyController';
import { GifTagController } from './controllers/GifTagController';
import { ServerAuditLogController } from './controllers/ServerAuditLogController';
import { BotController } from './controllers/BotController';
import { WebhookController } from './controllers/WebhookController';
import { EmbedController } from './controllers/EmbedController';
import { InteractionController } from './controllers/InteractionController';
import { ApplicationController } from './controllers/ApplicationController';
import { DecorationController } from './controllers/DecorationController';
import { InternalWcagController } from './controllers/InternalWcagController';
import { ReportController } from './controllers/ReportController';
import { loginBackoff } from '@/middleware/loginBackoff';
import {
    botTokenLimiter,
    embedProxyLimiter,
    discoverySearchLimiter,
    discoverySettingsLimiter,
    gifTagBulkLimiter,
    gifTagCreateLimiter,
    gifTagSearchLimiter,
    loginLimiter,
    messageSearchLimiter,
    passwordResetLimiter,
    passkeyRegisterLimiter,
    passkeyManageLimiter,
    passkeyLoginOptionsLimiter,
    passkeyLoginVerifyLimiter,
    desktopAuthorizeLimiter,
    desktopTokenLimiter,
    passwordlessEnableLimiter,
    passwordlessRecoveryRegenerateLimiter,
    passwordlessRecoverLimiter,
    adminPasswordlessResetLimiter,
    registrationLimiter,
    sensitiveOperationLimiter,
    sessionManagementLimiter,
    twoFactorVerifyLimiter,
    passwordResetConfirmLimiter,
    websiteConnectionCreateLimiter,
    websiteConnectionRemoveLimiter,
    websiteConnectionVerifyLimiter,
    webhookExecutionLimiter,
    reportSubmitLimiter,
} from './middleware/rateLimiting';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
        }),
        MongooseModule.forRootAsync({
            useFactory: () => ({
                uri:
                    process.env.MONGO_URI !== undefined &&
                    process.env.MONGO_URI !== ''
                        ? process.env.MONGO_URI
                        : MONGO_URI,
            }),
        }),

        LoggerModule.forRoot({
            pinoHttp: {
                autoLogging: false,
                level: LOG_LEVEL,
                customProps: () => {
                    const span = trace.getActiveSpan();
                    const ctx = span?.spanContext();
                    return ctx
                        ? { trace_id: ctx.traceId, span_id: ctx.spanId }
                        : {};
                },
                transport:
                    PROJECT_LEVEL !== 'release'
                        ? { target: 'pino-pretty' }
                        : {
                              targets: [
                                  {
                                      target: 'pino-pretty',
                                      options: { colorize: false },
                                      level: LOG_LEVEL,
                                  },
                                  {
                                      target: 'pino-loki',
                                      options: {
                                          host: LOKI_HOST,
                                          labels: {
                                              app: 'serval-backend',
                                              env: 'production',
                                          },
                                          batching: true,
                                          interval: 5,
                                          silenceErrors: true,
                                      },
                                      level: 'info',
                                  },
                              ],
                          },
            },
        }),

        DatabaseModule,
        RepositoryModule,
        InfrastructureModule,
        ServicesModule,
        AuthModule,
    ],
    controllers: [
        AuthController,
        PasskeyController,
        PasswordlessController,
        DesktopAuthController,
        AdminPasswordlessController,
        SessionController,
        BlockController,
        AdminController,
        AdminBadgeController,
        BadgeIconController,
        AdminInviteController,
        UserPingController,
        UserWarningController,
        ReportController,
        EmojiController,
        FileController,
        FileCompatibilityController,
        NotificationSoundController,

        FriendshipController,
        ProfileController,
        ReactionController,
        ServerChannelController,
        ServerController,
        ServerMemberController,
        ServerInviteController,
        VanityLinkController,
        ServerRoleController,
        ServerEmojiController,
        ServerStickerController,
        StickerController,
        ServerMessageSearchController,
        ServerMessageController,
        ServerPublicController,
        ServerDiscoveryController,
        SystemController,
        UserMessageSearchController,
        UserMessageController,
        UserChannelController,
        ChannelMessageController,
        SettingsController,
        PushController,
        ExportController,
        KlipyController,
        GifTagController,
        ServerAuditLogController,
        BotController,
        WebhookController,
        EmbedController,
        InteractionController,
        ApplicationController,
        DecorationController,
        ...(PROJECT_LEVEL === 'release' ? [] : [InternalWcagController]),
    ],
    providers: [
        {
            provide: APP_FILTER,
            useClass: ApiErrorFilter,
        },
        {
            provide: APP_GUARD,
            useClass: AuthGuard,
        },
    ],
})
export class AppModule {
    public configure(consumer: MiddlewareConsumer) {
        consumer.apply(reportSubmitLimiter).forRoutes({
            path: 'api/v1/reports',
            method: RequestMethod.POST,
        });
        consumer.apply(loginLimiter, loginBackoff).forRoutes({
            path: 'api/v1/auth/login',
            method: RequestMethod.POST,
        });

        consumer.apply(registrationLimiter).forRoutes({
            path: 'api/v1/auth/register',
            method: RequestMethod.POST,
        });

        consumer.apply(passwordResetLimiter).forRoutes({
            path: 'api/v1/auth/password/reset',
            method: RequestMethod.POST,
        });

        consumer.apply(passwordResetConfirmLimiter).forRoutes({
            path: 'api/v1/auth/password/reset/confirm',
            method: RequestMethod.POST,
        });

        consumer.apply(botTokenLimiter).forRoutes(
            {
                path: 'api/v1/bots/:clientId/reset-token',
                method: RequestMethod.POST,
            },
            {
                path: 'api/v1/bots',
                method: RequestMethod.POST,
            },
        );

        consumer.apply(webhookExecutionLimiter).forRoutes({
            path: 'api/v1/webhooks/:token',
            method: RequestMethod.POST,
        });

        consumer.apply(messageSearchLimiter).forRoutes(
            {
                path: 'api/v1/messages/search',
                method: RequestMethod.GET,
            },
            {
                path: 'api/v1/servers/:serverId/channels/:channelId/messages/search',
                method: RequestMethod.GET,
            },
        );

        consumer
            .apply(embedProxyLimiter)
            .forRoutes(
                { path: 'api/v1/embed/proxy', method: RequestMethod.GET },
                { path: 'api/v1/embed/proxy-image', method: RequestMethod.GET },
            );

        consumer.apply(discoverySearchLimiter).forRoutes({
            path: 'api/v1/discovery/servers',
            method: RequestMethod.GET,
        });

        consumer.apply(discoverySettingsLimiter).forRoutes({
            path: 'api/v1/servers/:serverId',
            method: RequestMethod.PATCH,
        });

        consumer.apply(gifTagCreateLimiter).forRoutes({
            path: 'api/v1/gif-tags',
            method: RequestMethod.POST,
        });

        consumer.apply(gifTagBulkLimiter).forRoutes(
            {
                path: 'api/v1/gif-tags/gifs/:klipyId',
                method: RequestMethod.POST,
            },
            {
                path: 'api/v1/gif-tags/gifs/:klipyId',
                method: RequestMethod.DELETE,
            },
        );

        consumer.apply(gifTagSearchLimiter).forRoutes({
            path: 'api/v1/gif-tags/search',
            method: RequestMethod.GET,
        });

        consumer.apply(websiteConnectionCreateLimiter).forRoutes({
            path: 'api/v1/profile/connections/website',
            method: RequestMethod.POST,
        });

        consumer.apply(websiteConnectionVerifyLimiter).forRoutes({
            path: 'api/v1/profile/connections/:connectionId/verify',
            method: RequestMethod.POST,
        });

        consumer.apply(websiteConnectionRemoveLimiter).forRoutes({
            path: 'api/v1/profile/connections/:connectionId',
            method: RequestMethod.DELETE,
        });

        consumer.apply(sensitiveOperationLimiter).forRoutes(
            {
                path: 'api/v1/auth/login',
                method: RequestMethod.PATCH,
            },
            {
                path: 'api/v1/auth/password',
                method: RequestMethod.PATCH,
            },
            {
                path: 'api/v1/auth/2fa/backup-codes/regenerate',
                method: RequestMethod.POST,
            },
            {
                path: 'api/v1/auth/2fa/disable',
                method: RequestMethod.POST,
            },
        );

        consumer.apply(twoFactorVerifyLimiter).forRoutes({
            path: 'api/v1/auth/2fa/verify',
            method: RequestMethod.POST,
        });

        consumer.apply(sessionManagementLimiter).forRoutes(
            {
                path: 'api/v1/auth/sessions',
                method: RequestMethod.GET,
            },
            {
                path: 'api/v1/auth/sessions/others',
                method: RequestMethod.DELETE,
            },
            {
                path: 'api/v1/auth/sessions/:sessionId',
                method: RequestMethod.DELETE,
            },
        );

        consumer.apply(passkeyRegisterLimiter).forRoutes(
            {
                path: 'api/v1/auth/passkey/register/options',
                method: RequestMethod.POST,
            },
            {
                path: 'api/v1/auth/passkey/register/verify',
                method: RequestMethod.POST,
            },
        );

        consumer.apply(passkeyManageLimiter).forRoutes(
            {
                path: 'api/v1/auth/passkey',
                method: RequestMethod.GET,
            },
            {
                path: 'api/v1/auth/passkey/:credentialId',
                method: RequestMethod.PATCH,
            },
            {
                path: 'api/v1/auth/passkey/:credentialId',
                method: RequestMethod.DELETE,
            },
        );

        consumer.apply(passkeyLoginOptionsLimiter).forRoutes({
            path: 'api/v1/auth/passkey/login/options',
            method: RequestMethod.POST,
        });

        consumer.apply(desktopAuthorizeLimiter).forRoutes({
            path: 'api/v1/auth/desktop/authorize',
            method: RequestMethod.POST,
        });

        consumer.apply(desktopTokenLimiter).forRoutes({
            path: 'api/v1/auth/desktop/token',
            method: RequestMethod.POST,
        });

        consumer.apply(passkeyLoginVerifyLimiter).forRoutes({
            path: 'api/v1/auth/passkey/login/verify',
            method: RequestMethod.POST,
        });

        consumer.apply(passwordlessEnableLimiter).forRoutes({
            path: 'api/v1/auth/passwordless/enable',
            method: RequestMethod.POST,
        });

        consumer.apply(passwordlessRecoveryRegenerateLimiter).forRoutes(
            {
                path: 'api/v1/auth/passwordless/recovery-keys/regenerate/options',
                method: RequestMethod.POST,
            },
            {
                path: 'api/v1/auth/passwordless/recovery-keys/regenerate/verify',
                method: RequestMethod.POST,
            },
        );

        consumer.apply(passwordlessRecoverLimiter, loginBackoff).forRoutes({
            path: 'api/v1/auth/passwordless/recover',
            method: RequestMethod.POST,
        });

        consumer.apply(adminPasswordlessResetLimiter).forRoutes({
            path: 'api/v1/admin/passwordless/users/:userId/reset',
            method: RequestMethod.POST,
        });
    }
}
