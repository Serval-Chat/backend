import {
    Controller,
    Get,
    Post,
    Put,
    Delete,
    Body,
    Param as Path,
    UseGuards,
    Inject,
    NotFoundException,
    ConflictException,
    BadRequestException,
    HttpCode,
    UseInterceptors,
    UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import fs from 'fs';
import {
    ApiTags,
    ApiOperation,
    ApiResponse,
    ApiOkResponse,
    ApiBearerAuth,
    ApiBody,
    ApiConsumes,
} from '@nestjs/swagger';
import { TYPES } from '@/di/types';
import type { IUserRepository } from '@/di/interfaces/IUserRepository';
import { AuthGuard } from '@/modules/auth/auth.module';
import { Permissions } from '@/modules/auth/permissions.decorator';
import { NoBot } from '@/modules/auth/bot.decorator';
import {
    CreateBadgeRequestDTO,
    UpdateBadgeRequestDTO,
    BadgeResponseDTO,
    AdminSimpleMessageResponseDTO,
    BadgeUserActionResponseDTO,
} from './dto/admin-badges.dto';
import type { IBadgeRepository } from '@/di/interfaces/IBadgeRepository';
import { imageFileFilter, imageUploadLimits, storage } from '@/config/multer';
import {
    InvalidIconUploadError,
    iconsDir,
    removeIconFile,
    saveIconUpload,
} from '@/utils/iconUpload';
import { ImagePresets } from '@/utils/imageProcessing';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@NoBot()
@Controller('api/v1/admin')
export class AdminBadgeController {
    public constructor(
        @Inject(TYPES.UserRepository)
        private userRepo: IUserRepository,
        @Inject(TYPES.BadgeRepository)
        private badgeRepo: IBadgeRepository,
    ) {}

    @Get('badges')
    @Permissions('manageBadges')
    @ApiOperation({ summary: 'Retrieve all available badges' })
    @ApiResponse({ status: 200, type: [BadgeResponseDTO] })
    public async getBadges(): Promise<BadgeResponseDTO[]> {
        return await this.badgeRepo.findAll();
    }

    @Post('badges')
    @Permissions('manageBadges')
    @ApiOperation({ summary: 'Create a new badge' })
    @ApiResponse({ status: 201, type: BadgeResponseDTO })
    @ApiResponse({ status: 409, description: 'Badge ID already exists' })
    public async createBadge(
        @Body() data: CreateBadgeRequestDTO,
    ): Promise<BadgeResponseDTO> {
        const existingBadge = await this.badgeRepo.findByIdOrSnowflake(data.id);
        if (existingBadge) {
            throw new ConflictException('Badge ID already exists');
        }

        return await this.badgeRepo.create({
            ...data,
            color: data.color ?? '#3b82f6',
        });
    }

    @Put('badges/:badgeId')
    @Permissions('manageBadges')
    @ApiOperation({ summary: 'Update a badge' })
    @ApiResponse({ status: 200, type: BadgeResponseDTO })
    @ApiResponse({ status: 404, description: 'Badge not found' })
    public async updateBadge(
        @Path('badgeId') badgeId: string,
        @Body() data: UpdateBadgeRequestDTO,
    ): Promise<BadgeResponseDTO> {
        const badge = await this.badgeRepo.update(badgeId, data);
        if (!badge) {
            throw new NotFoundException('Badge not found');
        }
        return badge;
    }

    @Post('badges/:badgeId/icon')
    @Permissions('manageBadges')
    @HttpCode(200)
    @UseInterceptors(
        FileInterceptor('icon', {
            storage,
            fileFilter: imageFileFilter,
            limits: imageUploadLimits,
        }),
    )
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: { icon: { type: 'string', format: 'binary' } },
        },
    })
    @ApiOperation({
        summary:
            'Upload a custom badge icon (PNG/JPEG/GIF/WebP, max 1MB; stored as 128x128 WebP)',
    })
    @ApiResponse({ status: 200, type: BadgeResponseDTO })
    @ApiResponse({ status: 400, description: 'Missing or invalid image' })
    @ApiResponse({ status: 404, description: 'Badge not found' })
    public async uploadBadgeIcon(
        @Path('badgeId') badgeId: string,
        @UploadedFile() icon: Express.Multer.File | undefined,
    ): Promise<BadgeResponseDTO> {
        if (icon === undefined) {
            throw new BadRequestException('No file uploaded');
        }

        const badge = await this.badgeRepo.findByIdOrSnowflake(badgeId);
        if (!badge) {
            await fs.promises.rm(icon.path, { force: true });
            throw new NotFoundException('Badge not found');
        }

        let filename: string;
        try {
            filename = await saveIconUpload(
                icon,
                iconsDir('badge-icons'),
                ImagePresets.badgeIcon(),
            );
        } catch (err) {
            if (err instanceof InvalidIconUploadError) {
                throw new BadRequestException(err.message);
            }
            throw err;
        }

        const updated = await this.badgeRepo.update(badgeId, {
            iconImage: filename,
        });
        if (!updated) {
            await removeIconFile(iconsDir('badge-icons'), filename);
            throw new NotFoundException('Badge not found');
        }
        await removeIconFile(iconsDir('badge-icons'), badge.iconImage);
        return updated;
    }

    @Delete('badges/:badgeId/icon')
    @Permissions('manageBadges')
    @HttpCode(200)
    @ApiOperation({ summary: 'Remove a custom badge icon' })
    @ApiResponse({ status: 200, type: BadgeResponseDTO })
    @ApiResponse({ status: 404, description: 'Badge not found' })
    public async deleteBadgeIcon(
        @Path('badgeId') badgeId: string,
    ): Promise<BadgeResponseDTO> {
        const badge = await this.badgeRepo.findByIdOrSnowflake(badgeId);
        if (!badge) {
            throw new NotFoundException('Badge not found');
        }

        const updated = await this.badgeRepo.update(badgeId, {
            iconImage: null,
        });
        if (!updated) {
            throw new NotFoundException('Badge not found');
        }
        await removeIconFile(iconsDir('badge-icons'), badge.iconImage);
        return updated;
    }

    @Delete('badges/:badgeId')
    @Permissions('manageBadges')
    @HttpCode(200)
    @ApiOperation({ summary: 'Delete a badge' })
    @ApiOkResponse({
        type: AdminSimpleMessageResponseDTO,
        description: 'Badge deleted successfully',
    })
    @ApiResponse({ status: 404, description: 'Badge not found' })
    public async deleteBadge(
        @Path('badgeId') badgeId: string,
    ): Promise<{ message: string }> {
        const badge = await this.badgeRepo.findByIdOrSnowflake(badgeId);
        if (!badge) {
            throw new NotFoundException('Badge not found');
        }

        await this.badgeRepo.deleteByIdOrSnowflake(badgeId);
        await removeIconFile(iconsDir('badge-icons'), badge.iconImage);
        await this.userRepo.removeBadgeFromAllUsers(badge.id);
        if (
            typeof badge.snowflakeId === 'string' &&
            badge.snowflakeId.length > 0
        ) {
            await this.userRepo.removeBadgeFromAllUsers(badge.snowflakeId);
        }

        return { message: 'Badge deleted successfully' };
    }

    @Get('users/:userId/badges')
    @Permissions('manageBadges')
    @ApiOperation({ summary: "Get user's badges" })
    @ApiResponse({ status: 200, type: [BadgeResponseDTO] })
    @ApiResponse({ status: 404, description: 'User not found' })
    public async getUserBadges(
        @Path('userId') userId: string,
    ): Promise<BadgeResponseDTO[]> {
        const user = await this.userRepo.findById(userId);
        if (!user) {
            throw new NotFoundException('User not found');
        }

        const badgeIds = user.badges || [];
        return await this.badgeRepo.findByIdsOrSnowflakes(badgeIds);
    }

    @Post('users/:userId/badges')
    @Permissions('manageBadges')
    @ApiOperation({ summary: 'Add badge to user' })
    @ApiOkResponse({
        type: BadgeUserActionResponseDTO,
        description: 'Badge added successfully',
    })
    @ApiResponse({ status: 404, description: 'User or Badge not found' })
    @ApiResponse({ status: 409, description: 'User already has this badge' })
    public async addBadgeToUser(
        @Path('userId') userId: string,
        @Body('badgeId') badgeId: string,
    ): Promise<{ message: string; badges: string[] }> {
        const user = await this.userRepo.findById(userId);
        if (!user) {
            throw new NotFoundException('User not found');
        }

        const badge = await this.badgeRepo.findByIdOrSnowflake(badgeId);
        if (!badge) {
            throw new NotFoundException('Badge not found');
        }

        const badges = user.badges || [];
        const snowflakeId = badge.snowflakeId;
        const hasSnowflake =
            typeof snowflakeId === 'string' && snowflakeId.length > 0;

        if (
            badges.includes(badge.id) ||
            (hasSnowflake && badges.includes(snowflakeId))
        ) {
            throw new ConflictException('User already has this badge');
        }

        badges.push(hasSnowflake ? snowflakeId : badge.id);
        await this.userRepo.update(user.snowflakeId, { badges });

        return { message: 'Badge added successfully', badges };
    }

    @Delete('users/:userId/badges/:badgeId')
    @Permissions('manageBadges')
    @ApiOperation({ summary: 'Remove badge from user' })
    @ApiOkResponse({
        type: BadgeUserActionResponseDTO,
        description: 'Badge removed successfully',
    })
    @ApiResponse({
        status: 404,
        description: 'User not found or badge not assigned',
    })
    public async removeBadgeFromUser(
        @Path('userId') userId: string,
        @Path('badgeId') badgeId: string,
    ): Promise<{ message: string; badges: string[] }> {
        const user = await this.userRepo.findById(userId);
        if (!user) {
            throw new NotFoundException('User not found');
        }

        const badge = await this.badgeRepo.findByIdOrSnowflake(badgeId);
        const snowflakeId =
            typeof badge?.snowflakeId === 'string'
                ? badge.snowflakeId
                : badgeId;
        const targetId = badge !== null ? badge.id : badgeId;

        const badges = user.badges || [];
        let index = badges.indexOf(snowflakeId);
        if (index === -1) index = badges.indexOf(targetId);

        if (index === -1) {
            throw new NotFoundException('User does not have this badge');
        }

        badges.splice(index, 1);
        await this.userRepo.update(user.snowflakeId, { badges });

        return { message: 'Badge removed successfully', badges };
    }
}
