import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import {
    ApiOkResponse,
    ApiOperation,
    ApiProduces,
    ApiResponse,
    ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '@/modules/auth/public.decorator';
import { iconsDir, isIconFilename } from '@/utils/iconUpload';

@ApiTags('Badges')
@Controller('api/v1/badges')
export class BadgeIconController {
    @Get('icon/:filename')
    @Public()
    @ApiOperation({ summary: 'Get a custom badge icon' })
    @ApiProduces('image/webp')
    @ApiOkResponse({ type: String, description: 'Badge icon image' })
    @ApiResponse({ status: 404, description: 'Icon not found' })
    public getBadgeIcon(
        @Param('filename') filename: string,
        @Res() res: Response,
    ): void {
        if (!isIconFilename(filename)) {
            throw new NotFoundException('Icon not found');
        }

        res.sendFile(
            filename,
            {
                root: iconsDir('badge-icons'),
                headers: {
                    'Content-Type': 'image/webp',
                    'Cache-Control': 'public, max-age=31536000, immutable',
                },
            },
            (err) => {
                if (err && !res.headersSent) {
                    res.status(404).send({ error: 'Icon not found' });
                }
            },
        );
    }
}
