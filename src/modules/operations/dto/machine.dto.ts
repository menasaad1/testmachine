import { ApiProperty } from "@nestjs/swagger";
import { ConnectionState, MachineStatus } from "@prisma/client";
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  Max
} from "class-validator";

export class ListMachinesQueryDto {
  @ApiProperty({ required: false, enum: MachineStatus })
  @IsOptional()
  @IsEnum(MachineStatus)
  status?: MachineStatus;

  @ApiProperty({ required: false, enum: ConnectionState })
  @IsOptional()
  @IsEnum(ConnectionState)
  connection_state?: ConnectionState;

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

export class CreateMachineDto {
  @ApiProperty()
  @IsString()
  @MaxLength(128)
  machine_code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  mqtt_client_id!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  capacity!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  firmware_version?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  hardware_model?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  board_variant?: string;

  @ApiProperty({ required: false, default: 300 })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(3600)
  heartbeat_interval_sec?: number;
}

export class UpdateMachineDto {
  @ApiProperty({ required: false, enum: MachineStatus })
  @IsOptional()
  @IsEnum(MachineStatus)
  status?: MachineStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  stock_current?: number;

  @ApiProperty({ required: false, enum: ConnectionState })
  @IsOptional()
  @IsEnum(ConnectionState)
  connection_state?: ConnectionState;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(3600)
  heartbeat_interval_sec?: number;
}

export class AssignMachineDto {
  @ApiProperty()
  @IsString()
  sales_user_id!: string;
}

export class AssignMerchantDto {
  @ApiProperty()
  @IsString()
  merchant_id!: string;
}

export class CreateMachineCommandDto {
  @ApiProperty({ example: "PING" })
  @IsString()
  @MaxLength(32)
  cmd_type!: string;

  @ApiProperty({ example: { stock_current: 120 } })
  @IsObject()
  params!: Record<string, unknown>;

  @ApiProperty({ default: 300 })
  @IsInt()
  @Min(1)
  expires_in_sec!: number;
}

export class ListMachineConnectivityQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiProperty({ required: false, default: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

export class ListMachineLocationsQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiProperty({ required: false, default: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}
