import { ApiProperty } from "@nestjs/swagger";
import {
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength
} from "class-validator";

const EGYPT_MOBILE_E164_REGEX = /^\+20(10|11|12|15)\d{8}$/;

export class CreateSalesUserDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty()
  @Matches(EGYPT_MOBILE_E164_REGEX)
  phone_e164!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  display_name!: string;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(200)
  temp_password!: string;
}

export class UpdateSalesUserDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @Matches(EGYPT_MOBILE_E164_REGEX)
  phone_e164?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  display_name?: string;

  @ApiProperty({ required: false, enum: ["active", "disabled"] })
  @IsOptional()
  @IsString()
  status?: "active" | "disabled";
}

export class CreateMerchantDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty()
  @Matches(EGYPT_MOBILE_E164_REGEX)
  phone_e164!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  display_name!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  branch_name!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  branch_code!: string;

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(240)
  address_text!: string;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(200)
  temp_password!: string;

  @ApiProperty()
  @IsString()
  @MinLength(36)
  @MaxLength(36)
  machine_id!: string;
}

export class UpdateMerchantDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @Matches(EGYPT_MOBILE_E164_REGEX)
  phone_e164?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  display_name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  branch_name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(240)
  address_text?: string;

  @ApiProperty({ required: false, enum: ["active", "disabled"] })
  @IsOptional()
  @IsString()
  status?: "active" | "disabled";
}

export class TopupMerchantDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  amount_minor!: number;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  reason!: string;

  @ApiProperty()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  idempotency_key!: string;
}
