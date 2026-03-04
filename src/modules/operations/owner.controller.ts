import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { CurrentUser } from "@/shared/current-user.decorator";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { OpsPasswordPolicyGuard } from "@/shared/ops-password-policy.guard";
import { Roles } from "@/shared/role.decorator";
import { RolesGuard } from "@/shared/roles.guard";
import { OperationsService } from "./operations.service";
import {
  AssignMerchantDto,
  AssignMachineDto,
  CreateMachineCommandDto,
  CreateMachineDto,
  ListMachineConnectivityQueryDto,
  ListMachineLocationsQueryDto,
  ListMachinesQueryDto,
  UpdateMachineDto
} from "./dto/machine.dto";
import {
  CreateMerchantDto,
  CreateSalesUserDto,
  TopupMerchantDto,
  UpdateMerchantDto,
  UpdateSalesUserDto
} from "./dto/user-merchant.dto";
import { CreateRewardDto, UpdateRewardDto } from "./dto/reward.dto";
import {
  CreateWrapperBatchDto,
  ListWrapperBatchesQueryDto,
  ListWrapperCodesQueryDto
} from "./dto/wrapper-batch.dto";

@ApiTags("operations-owner")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OpsPasswordPolicyGuard, RolesGuard)
@Controller("ops")
export class OwnerController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get("machines")
  @Roles(Role.owner)
  @ApiOperation({ summary: "Owner list machine fleet" })
  listMachines(@Query() query: ListMachinesQueryDto) {
    return this.operationsService.listMachines(
      query.status,
      query.connection_state,
      query.cursor,
      query.limit ?? 20
    );
  }

  @Get("machines/:machineId")
  @Roles(Role.owner, Role.sales)
  @ApiOperation({ summary: "Owner or assigned sales get machine detail" })
  getMachine(@Param("machineId") machineId: string, @CurrentUser() user: { sub: string; role: Role }) {
    return this.operationsService.getMachine(machineId, user);
  }

  @Post("machines")
  @Roles(Role.owner)
  createMachine(@Body() body: CreateMachineDto) {
    return this.operationsService.createMachine(body);
  }

  @Patch("machines/:machineId")
  @Roles(Role.owner)
  updateMachine(@Param("machineId") machineId: string, @Body() body: UpdateMachineDto) {
    return this.operationsService.updateMachine(machineId, body);
  }

  @Post("machines/:machineId/assignments")
  @Roles(Role.owner)
  assignMachine(
    @Param("machineId") machineId: string,
    @Body() body: AssignMachineDto,
    @CurrentUser() user: { sub: string }
  ) {
    return this.operationsService.assignMachine(machineId, body.sales_user_id, user.sub);
  }

  @Delete("machines/:machineId/assignments/:salesUserId")
  @Roles(Role.owner)
  unassignMachine(
    @Param("machineId") machineId: string,
    @Param("salesUserId") salesUserId: string
  ) {
    return this.operationsService.unassignMachine(machineId, salesUserId);
  }

  @Post("machines/:machineId/merchant-assignment")
  @Roles(Role.owner)
  assignMerchantToMachine(
    @Param("machineId") machineId: string,
    @Body() body: AssignMerchantDto,
    @CurrentUser() user: { sub: string }
  ) {
    return this.operationsService.assignMerchantToMachine(machineId, body.merchant_id, user.sub);
  }

  @Delete("machines/:machineId/merchant-assignment")
  @Roles(Role.owner)
  unassignMerchantFromMachine(@Param("machineId") machineId: string) {
    return this.operationsService.unassignMerchantFromMachine(machineId);
  }

  @Get("users/sales")
  @Roles(Role.owner)
  listSalesUsers() {
    return this.operationsService.listSalesUsers();
  }

  @Post("users/sales")
  @Roles(Role.owner)
  createSalesUser(@Body() body: CreateSalesUserDto) {
    return this.operationsService.createSalesUser(body);
  }

  @Patch("users/sales/:userId")
  @Roles(Role.owner)
  updateSalesUser(@Param("userId") userId: string, @Body() body: UpdateSalesUserDto) {
    return this.operationsService.updateSalesUser(userId, body);
  }

  @Get("merchants")
  @Roles(Role.owner)
  listMerchants() {
    return this.operationsService.listMerchants();
  }

  @Post("merchants")
  @Roles(Role.owner)
  createMerchant(@Body() body: CreateMerchantDto, @CurrentUser() user: { sub: string }) {
    return this.operationsService.createMerchant(body, user.sub);
  }

  @Patch("merchants/:merchantId")
  @Roles(Role.owner)
  updateMerchant(@Param("merchantId") merchantId: string, @Body() body: UpdateMerchantDto) {
    return this.operationsService.updateMerchant(merchantId, body);
  }

  @Post("merchants/:merchantId/topups")
  @Roles(Role.owner)
  topupMerchant(
    @Param("merchantId") merchantId: string,
    @Body() body: TopupMerchantDto,
    @CurrentUser() user: { sub: string }
  ) {
    return this.operationsService.topupMerchant(merchantId, body, user.sub);
  }

  @Get("rewards")
  @Roles(Role.owner)
  listRewards() {
    return this.operationsService.listRewards();
  }

  @Get("wrapper-batches")
  @Roles(Role.owner)
  @ApiOperation({ summary: "List wrapper code batches" })
  listWrapperBatches(@Query() query: ListWrapperBatchesQueryDto) {
    return this.operationsService.listWrapperBatches(query.cursor, query.limit ?? 20);
  }

  @Get("wrapper-batches/:batchId/codes")
  @Roles(Role.owner)
  @ApiOperation({ summary: "List wrapper codes by batch" })
  listWrapperBatchCodes(
    @Param("batchId") batchId: string,
    @Query() query: ListWrapperCodesQueryDto
  ) {
    return this.operationsService.listWrapperBatchCodes(batchId, query.cursor, query.limit ?? 100);
  }

  @Post("wrapper-batches")
  @Roles(Role.owner)
  @ApiOperation({ summary: "Create wrapper batch and insert code hashes" })
  createWrapperBatch(
    @CurrentUser() user: { sub: string },
    @Body() body: CreateWrapperBatchDto
  ) {
    return this.operationsService.createWrapperBatch(user.sub, body);
  }

  @Post("rewards")
  @Roles(Role.owner)
  createReward(@CurrentUser() user: { sub: string }, @Body() body: CreateRewardDto) {
    return this.operationsService.createReward(user.sub, body);
  }

  @Patch("rewards/:rewardId")
  @Roles(Role.owner)
  updateReward(
    @Param("rewardId") rewardId: string,
    @CurrentUser() user: { sub: string },
    @Body() body: UpdateRewardDto
  ) {
    return this.operationsService.updateReward(rewardId, user.sub, body);
  }

  @Get("audit/transactions")
  @Roles(Role.owner)
  listAuditTransactions(
    @Query("type") type?: string,
    @Query("cursor") cursor?: string,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number
  ) {
    return this.operationsService.listAuditTransactions(type, cursor, limit ?? 20);
  }

  @Get("audit/machine-events")
  @Roles(Role.owner)
  listMachineEvents(
    @Query("machineId") machineId?: string,
    @Query("cursor") cursor?: string,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number
  ) {
    const cursorValue = cursor ? BigInt(cursor) : undefined;
    return this.operationsService.listMachineEvents(machineId, cursorValue, limit ?? 20);
  }

  @Get("machines/:machineId/connectivity")
  @Roles(Role.owner, Role.sales)
  @ApiOperation({ summary: "Machine connectivity timeline" })
  listMachineConnectivity(
    @Param("machineId") machineId: string,
    @CurrentUser() user: { sub: string; role: Role },
    @Query() query: ListMachineConnectivityQueryDto
  ) {
    const cursorValue = query.cursor ? BigInt(query.cursor) : undefined;
    return this.operationsService.listMachineConnectivity(
      machineId,
      user,
      cursorValue,
      query.limit ?? 50
    );
  }

  @Get("machines/:machineId/locations")
  @Roles(Role.owner, Role.sales)
  @ApiOperation({ summary: "Machine location history (Google Maps URL only)" })
  listMachineLocations(
    @Param("machineId") machineId: string,
    @CurrentUser() user: { sub: string; role: Role },
    @Query() query: ListMachineLocationsQueryDto
  ) {
    return this.operationsService.listMachineLocations(machineId, user, query.from, query.to, query.limit ?? 100);
  }

  @Post("machines/:machineId/commands")
  @Roles(Role.owner)
  queueMachineCommand(
    @Param("machineId") machineId: string,
    @CurrentUser() user: { sub: string },
    @Body() body: CreateMachineCommandDto
  ) {
    return this.operationsService.queueMachineCommand(machineId, user.sub, body);
  }

  @Get("machines/:machineId/commands/:commandId")
  @Roles(Role.owner, Role.sales)
  @ApiOperation({ summary: "Get machine command status" })
  getMachineCommand(
    @Param("machineId") machineId: string,
    @Param("commandId") commandId: string,
    @CurrentUser() user: { sub: string; role: Role }
  ) {
    return this.operationsService.getMachineCommand(machineId, commandId, user);
  }
}
