import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from "class-validator";

export class CursorQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiProperty({ required: false, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

export class IdempotencyDto {
  @ApiProperty({ example: "idem-001" })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  idempotency_key!: string;
}

