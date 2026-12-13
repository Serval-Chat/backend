import { ApiProperty } from '@nestjs/swagger';

export class DesktopAuthorizeResponseDTO {
    @ApiProperty()
    public code!: string;
}

export class DesktopTokenResponseDTO {
    @ApiProperty()
    public token!: string;

    @ApiProperty()
    public username!: string;
}
