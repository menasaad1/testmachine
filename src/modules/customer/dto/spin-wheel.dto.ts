import { ApiProperty } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";

export class SpinWheelDto {
  @ApiProperty({ example: "client-spin-uuid-123" })
  @IsString()
  @MinLength(8)
  client_spin_id!: string;
}

