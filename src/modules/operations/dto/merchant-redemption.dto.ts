import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class MerchantPreviewRedeemDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  redeem_token!: string;
}

export class MerchantConfirmRedeemDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  redeem_token!: string;

  @ApiProperty()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  idempotency_key!: string;
}

