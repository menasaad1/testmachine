import { ApiProperty } from "@nestjs/swagger";
import { AppScope } from "@prisma/client";
import { IsEmail, IsEnum } from "class-validator";

export class PasswordForgotDto {
  @ApiProperty({ example: "sales@example.com" })
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: AppScope, example: AppScope.ops })
  @IsEnum(AppScope)
  app_scope!: AppScope;
}
