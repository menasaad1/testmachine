import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { CurrentUser } from "@/shared/current-user.decorator";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { OpsPasswordPolicyGuard } from "@/shared/ops-password-policy.guard";
import { Roles } from "@/shared/role.decorator";
import { RolesGuard } from "@/shared/roles.guard";
import { OperationsService } from "./operations.service";
import {
  MerchantConfirmRedeemDto,
  MerchantPreviewRedeemDto
} from "./dto/merchant-redemption.dto";

@ApiTags("operations-merchant")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OpsPasswordPolicyGuard, RolesGuard)
@Roles(Role.merchant)
@Controller("ops/merchant")
export class MerchantController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get("me/balance")
  @ApiOperation({ summary: "Merchant balance (MVP no history screen)" })
  getBalance(@CurrentUser() user: { sub: string }) {
    return this.operationsService.getMerchantBalance(user.sub);
  }

  @Post("redemptions/preview")
  @ApiOperation({ summary: "Preview redeem token before confirm" })
  preview(@CurrentUser() user: { sub: string }, @Body() body: MerchantPreviewRedeemDto) {
    return this.operationsService.previewMerchantRedemption(user.sub, body.redeem_token);
  }

  @Post("redemptions/confirm")
  @ApiOperation({ summary: "Confirm redeem token and perform atomic debit transaction" })
  confirm(
    @CurrentUser() user: { sub: string; role: Role },
    @Body() body: MerchantConfirmRedeemDto
  ) {
    return this.operationsService.confirmMerchantRedemption(user, body);
  }
}
