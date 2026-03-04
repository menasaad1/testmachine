import { ApiProperty } from "@nestjs/swagger";
import { AppScope } from "@prisma/client";
import { IsEmail, IsEnum, IsString, MaxLength, MinLength } from "class-validator";

export class LoginDto {
  @ApiProperty({ example: "owner@example.com" })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: "Temp#Pass123" })
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  password!: string;

  @ApiProperty({ example: "ios-owner-001" })
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  device_id!: string;

  @ApiProperty({ enum: AppScope, example: AppScope.ops })
  @IsEnum(AppScope)
  app_scope!: AppScope;
}
