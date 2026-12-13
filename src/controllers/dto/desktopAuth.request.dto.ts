import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class DesktopAuthorizeRequestDTO {
    @ApiProperty({ description: 'base64url(sha256(verifier)), 43 characters' })
    @IsString()
    @Matches(/^[A-Za-z0-9_-]{43}$/)
    public challenge!: string;
}

export class DesktopTokenRequestDTO {
    @ApiProperty()
    @IsString()
    @Matches(/^[a-f0-9]{64}$/)
    public code!: string;

    @ApiProperty({ description: 'RFC 7636 code verifier' })
    @IsString()
    @Matches(/^[A-Za-z0-9._~-]{43,128}$/)
    public verifier!: string;
}
