import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class OtpVerifyDto {
  @ApiProperty()
  @IsString()
  challenge_id!: string;

  @ApiProperty({ example: "123456" })
  @Matches(/^\d{6}$/)
  otp_code!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  device_id!: string;
}

