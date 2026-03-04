import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class RefreshDto {
  @ApiProperty()
  @IsString()
  refresh_token!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  device_id!: string;
}

