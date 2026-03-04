import { ApiProperty } from "@nestjs/swagger";
import { AppScope } from "@prisma/client";
import { IsEnum, IsOptional, IsString, Matches, MaxLength } from "class-validator";

export class OtpRequestDto {
  @ApiProperty({ example: "+201001234567" })
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone_e164!: string;

  @ApiProperty({ enum: AppScope, example: AppScope.customer })
  @IsEnum(AppScope)
  app_scope!: AppScope;

  @ApiProperty({ example: "ios-abc-123" })
  @IsString()
  @MaxLength(128)
  device_id!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  request_ip?: string;
}

