import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, MinLength } from "class-validator";

export class RedeemWrapperDto {
  @ApiProperty({ example: "WRAP-QR-CODE-ABC123" })
  @IsString()
  @MinLength(3)
  qr_code!: string;

  @ApiProperty({ required: false, example: "A1B2C3D4" })
  @IsOptional()
  @IsString()
  @MinLength(3)
  fallback_code?: string;
}

