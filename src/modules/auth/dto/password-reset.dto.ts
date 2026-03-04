import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class PasswordResetDto {
  @ApiProperty()
  @IsString()
  @MinLength(12)
  @MaxLength(256)
  reset_token!: string;

  @ApiProperty({ example: "New#Pass1234" })
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  new_password!: string;

  @ApiProperty({ example: "ios-sales-001" })
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  device_id!: string;
}
