import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class DeleteWalletDto {
  @ApiProperty({ description: 'Why this wallet is being closed — audited' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
