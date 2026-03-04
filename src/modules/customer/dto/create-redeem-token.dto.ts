import { ApiProperty } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";

export class CreateRedeemTokenDto {
  @ApiProperty({ example: "idem-redeem-001" })
  @IsString()
  @MinLength(6)
  idempotency_key!: string;
}

