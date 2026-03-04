import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { CurrentUser } from "@/shared/current-user.decorator";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { OpsPasswordPolicyGuard } from "@/shared/ops-password-policy.guard";
import { Roles } from "@/shared/role.decorator";
import { RolesGuard } from "@/shared/roles.guard";
import { OperationsService } from "./operations.service";
import { CreateRefillLogDto, CreateServiceLogDto } from "./dto/sales-log.dto";

@ApiTags("operations-sales")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OpsPasswordPolicyGuard, RolesGuard)
@Roles(Role.sales)
@Controller("ops/sales")
export class SalesController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get("machines")
  @ApiOperation({ summary: "Sales list assigned machines" })
  listAssignedMachines(@CurrentUser() user: { sub: string }) {
    return this.operationsService.listSalesMachines(user.sub);
  }

  @Get("machines/:machineId")
  @ApiOperation({ summary: "Sales get assigned machine detail" })
  getAssignedMachine(@Param("machineId") machineId: string, @CurrentUser() user: { sub: string }) {
    return this.operationsService.getSalesMachine(machineId, user.sub);
  }

  @Post("machines/:machineId/service-logs")
  @ApiOperation({ summary: "Sales log service operation" })
  createServiceLog(
    @Param("machineId") machineId: string,
    @CurrentUser() user: { sub: string },
    @Body() body: CreateServiceLogDto
  ) {
    return this.operationsService.createSalesServiceLog(machineId, user.sub, body.note);
  }

  @Post("machines/:machineId/refill-logs")
  @ApiOperation({ summary: "Sales log refill operation and update stock" })
  createRefillLog(
    @Param("machineId") machineId: string,
    @CurrentUser() user: { sub: string },
    @Body() body: CreateRefillLogDto
  ) {
    return this.operationsService.createSalesRefillLog(machineId, user.sub, body);
  }
}
