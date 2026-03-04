import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, MaxLength, Min } from "class-validator";

export class CreateServiceLogDto {
  @ApiProperty()
  @IsString()
  @MaxLength(300)
  note!: string;
}

export class CreateRefillLogDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  stock_after!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

