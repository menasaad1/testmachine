import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class PasswordChangeDto {
  @ApiProperty({ example: "Temp#Pass123" })
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  current_password!: string;

  @ApiProperty({ example: "New#Pass1234" })
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  new_password!: string;
}
