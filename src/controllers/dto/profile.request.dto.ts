import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsNumber,
    IsString,
    IsOptional,
    IsArray,
    ValidateNested,
    IsInt,
    IsPositive,
    Min,
    Max,
    MaxLength,
    MinLength,
    ArrayMaxSize,
    IsIn,
    IsTimeZone,
    ValidateIf,
    Matches,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
    IsColor,
    IsIntensity,
    IsUsername,
    IsBio,
    IsIsoDate,
    IsEmoji,
    IsFilename,
    IsConnectionId,
} from '@/validation/schemas/common';
import { VALID_USERNAME_FONTS } from '@/validation/schemas/profile';
import { sanitizeDisplayName } from '@/utils/textSanitize';
import { COUNTRY_CODES } from '@/constants/countries';

export class UsernameGradientDTO {
    @ApiProperty()
    @IsBoolean()
    public enabled!: boolean;

    @ApiProperty()
    @IsArray()
    @ArrayMaxSize(20)
    @IsColor({ each: true })
    public colors!: string[];

    @ApiProperty()
    @IsNumber()
    @Min(0)
    @Max(360)
    public angle!: number;
}

export class UsernameGlowDTO {
    @ApiProperty()
    @IsBoolean()
    public enabled!: boolean;

    @ApiProperty()
    @IsColor()
    public color!: string;

    @ApiProperty()
    @IsIntensity()
    public intensity!: number;
}

export class UpdateStatusRequestDTO {
    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(120)
    public text?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsEmoji()
    public emoji?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsIsoDate()
    public expiresAt?: string | null;

    @ApiPropertyOptional()
    @IsOptional()
    @IsInt()
    @IsPositive()
    public expiresInMinutes?: number;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public clear?: boolean;
}

export class BulkStatusRequestDTO {
    @ApiProperty()
    @IsArray()
    @IsString({ each: true })
    @ArrayMaxSize(200)
    public usernames!: string[];
}

export class UpdateStyleRequestDTO {
    @ApiPropertyOptional({ enum: VALID_USERNAME_FONTS })
    @IsOptional()
    @IsIn(VALID_USERNAME_FONTS)
    public usernameFont?: string;

    @ApiPropertyOptional({ type: UsernameGradientDTO })
    @IsOptional()
    @ValidateNested()
    @Type(() => UsernameGradientDTO)
    public usernameGradient?: UsernameGradientDTO;

    @ApiPropertyOptional({ type: UsernameGlowDTO })
    @IsOptional()
    @ValidateNested()
    @Type(() => UsernameGlowDTO)
    public usernameGlow?: UsernameGlowDTO;
}

export class ChangeUsernameRequestDTO {
    @ApiProperty()
    @IsUsername()
    public newUsername!: string;
}

export class UpdateLanguageRequestDTO {
    @ApiProperty()
    @IsString()
    @MinLength(2)
    @MaxLength(10)
    public language!: string;
}

export class UpdateBioRequestDTO {
    @ApiProperty()
    @IsBio()
    public bio!: string;
}

export class UpdatePronounsRequestDTO {
    @ApiProperty()
    @IsString()
    @MaxLength(60)
    @IsOptional()
    public pronouns!: string;
}

export class UpdateTimezoneRequestDTO {
    @ApiProperty({
        type: String,
        nullable: true,
        description: 'IANA timezone to share, or null to stop sharing',
        example: 'Europe/Warsaw',
    })
    @ValidateIf((_, value) => value !== null)
    @IsString()
    @MaxLength(64)
    @IsTimeZone()
    public timezone!: string | null;
}

export class UpdateLocationRequestDTO {
    @ApiProperty({
        type: String,
        nullable: true,
        description:
            'ISO 3166-1 alpha-2 country code to share, or null to stop sharing',
        example: 'PL',
    })
    @ValidateIf((_, value) => value !== null)
    @IsIn(COUNTRY_CODES, {
        message: 'country must be an ISO 3166-1 alpha-2 code',
    })
    public country!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description:
            'City to share; requires a country. Empty or null clears it',
        example: 'Kraków',
    })
    @IsOptional()
    @Transform(({ value }) => {
        if (typeof value !== 'string') return value;
        const city = sanitizeDisplayName(value);
        return city === '' ? null : city;
    })
    @IsString()
    @MaxLength(64)
    @Matches(/^[^\p{Cc}]*$/u, {
        message: 'city must not contain control characters',
    })
    public city?: string | null;
}

export class UpdateDisplayNameRequestDTO {
    @ApiProperty()
    @IsString()
    @Transform(({ value }) =>
        typeof value === 'string' ? sanitizeDisplayName(value) : value,
    )
    @MinLength(1)
    @MaxLength(32)
    @IsOptional()
    public displayName!: string;
}

export class AssignBadgesRequestDTO {
    @ApiProperty()
    @IsArray()
    @IsString({ each: true })
    public badgeIds!: string[];
}

export class FilenameParamDTO {
    @ApiProperty()
    @IsFilename()
    public filename!: string;
}

export class CreateWebsiteConnectionRequestDTO {
    @ApiProperty()
    @IsString()
    @MinLength(1)
    @MaxLength(253)
    public website!: string;
}

export class ConnectionParamDTO {
    @ApiProperty()
    @IsConnectionId()
    public connectionId!: string;
}

export class UpdateAppearanceRequestDTO {
    @ApiPropertyOptional({ nullable: true })
    @IsOptional()
    @IsColor()
    public profilePrimaryColor?: string | null;

    @ApiPropertyOptional({ nullable: true })
    @IsOptional()
    @IsColor()
    public profileAccentColor?: string | null;
}

export class UpdatePrivacySettingsRequestDTO {
    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public privateProfile?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public hideDisplayName?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public hidePronouns?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public hideConnections?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public hideBio?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    public hideStatus?: boolean;
}
