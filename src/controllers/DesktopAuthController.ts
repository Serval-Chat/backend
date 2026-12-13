import crypto from 'crypto';
import {
    Body,
    Controller,
    HttpCode,
    HttpStatus,
    Inject,
    Post,
    Req,
    Res,
    UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { TYPES } from '@/di/types';
import type { IRedisService } from '@/di/interfaces/IRedisService';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import type { IBanRepository } from '@/di/interfaces/IBanRepository';
import { AuthGuard } from '@/modules/auth/auth.module';
import { Public } from '@/modules/auth/public.decorator';
import { NoBot } from '@/modules/auth/bot.decorator';
import { CurrentUser } from '@/modules/auth/current-user.decorator';
import { createSession } from '@/utils/sessionAuth';
import { extractClientIp } from '@/utils/ip';
import { sessionDurationFor } from '@/models/User';
import { ErrorMessages } from '@/constants/errorMessages';
import { findActiveBanInfo } from '@/utils/activeBan';
import {
    DesktopAuthorizeRequestDTO,
    DesktopTokenRequestDTO,
} from './dto/desktopAuth.request.dto';
import {
    DesktopAuthorizeResponseDTO,
    DesktopTokenResponseDTO,
} from './dto/desktopAuth.response.dto';

const CODE_TTL_SECONDS = 60;
const INVALID_CODE = 'Invalid or expired code';

interface PendingDesktopAuth {
    userId: string;
    challenge: string;
}

const sha256 = (value: string): Buffer =>
    crypto.createHash('sha256').update(value).digest();

const codeKey = (code: string): string =>
    `desktop-auth:${sha256(code).toString('hex')}`;

@ApiTags('Desktop auth')
@Controller('api/v1/auth/desktop')
export class DesktopAuthController {
    public constructor(
        @Inject(TYPES.RedisService) private redisService: IRedisService,
        @Inject(TYPES.UserRepository) private userRepo: IUserRepository,
        @Inject(TYPES.BanRepository) private banRepo: IBanRepository,
    ) {}

    @Post('authorize')
    @UseGuards(AuthGuard)
    @ApiSecurity('jwt')
    @NoBot()
    @HttpCode(HttpStatus.OK)
    @ApiResponse({ status: 200, type: DesktopAuthorizeResponseDTO })
    public async authorize(
        @CurrentUser('id') userId: string,
        @Body() body: DesktopAuthorizeRequestDTO,
    ): Promise<DesktopAuthorizeResponseDTO> {
        const code = crypto.randomBytes(32).toString('hex');
        const pending: PendingDesktopAuth = {
            userId,
            challenge: body.challenge,
        };
        await this.redisService
            .getClient()
            .set(
                codeKey(code),
                JSON.stringify(pending),
                'EX',
                CODE_TTL_SECONDS,
            );
        return { code };
    }

    @Post('token')
    @Public()
    @NoBot()
    @HttpCode(HttpStatus.OK)
    @ApiResponse({ status: 200, type: DesktopTokenResponseDTO })
    @ApiResponse({ status: 400, description: INVALID_CODE })
    @ApiResponse({ status: 403, description: 'Account banned' })
    public async token(
        @Body() body: DesktopTokenRequestDTO,
        @Req() req: Request,
        @Res() res: Response,
    ): Promise<void> {
        // GETDEL makes the code single-use even under concurrent exchanges.
        const raw = await this.redisService
            .getClient()
            .getdel(codeKey(body.code));
        const pending =
            raw !== null ? (JSON.parse(raw) as PendingDesktopAuth) : null;
        if (pending === null || !this.verifierMatches(pending, body.verifier)) {
            res.status(HttpStatus.BAD_REQUEST).json({ error: INVALID_CODE });
            return;
        }

        const user = await this.userRepo.findById(pending.userId);
        if (user === null || user.deletedAt !== undefined) {
            res.status(HttpStatus.BAD_REQUEST).json({ error: INVALID_CODE });
            return;
        }

        const activeBan = await findActiveBanInfo(
            this.banRepo,
            user.snowflakeId,
        );
        if (activeBan) {
            res.status(HttpStatus.FORBIDDEN).json({
                error: ErrorMessages.AUTH.ACCOUNT_BANNED,
                ban: activeBan,
            });
            return;
        }

        const { token } = await createSession(
            user.snowflakeId,
            req.headers['user-agent'] ?? 'unknown',
            extractClientIp(req),
            sessionDurationFor(user),
        );

        res.status(HttpStatus.OK).json({ token, username: user.username });
    }

    private verifierMatches(
        pending: PendingDesktopAuth,
        verifier: string,
    ): boolean {
        const expected = Buffer.from(pending.challenge);
        const actual = Buffer.from(sha256(verifier).toString('base64url'));
        return (
            expected.length === actual.length &&
            crypto.timingSafeEqual(expected, actual)
        );
    }
}
