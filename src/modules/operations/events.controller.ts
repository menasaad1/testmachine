import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { CurrentUser } from "@/shared/current-user.decorator";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { OpsPasswordPolicyGuard } from "@/shared/ops-password-policy.guard";
import { Roles } from "@/shared/role.decorator";
import { RolesGuard } from "@/shared/roles.guard";
import { OperationsService } from "./operations.service";

@ApiTags("operations-events")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OpsPasswordPolicyGuard, RolesGuard)
@Roles(Role.owner, Role.sales, Role.merchant)
@Controller("ops/events")
export class EventsController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get("ws-token")
  @ApiOperation({ summary: "Issue websocket token for operations app roles" })
  wsToken(@CurrentUser() user: { sub: string; role: Role }) {
    return this.operationsService.issueOpsWsToken(user.sub, user.role);
  }
}
