import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { RolesGuard } from "@/shared/roles.guard";
import { Roles } from "@/shared/role.decorator";
import { CurrentUser } from "@/shared/current-user.decorator";
import { Role } from "@prisma/client";
import { CustomerService } from "./customer.service";
import { RedeemWrapperDto } from "./dto/redeem-wrapper.dto";
import { SpinWheelDto } from "./dto/spin-wheel.dto";
import { CreateRedeemTokenDto } from "./dto/create-redeem-token.dto";

@ApiTags("customer")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.customer)
@Controller("customer")
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Get("wallet")
  @ApiOperation({ summary: "Get customer points/plays wallet" })
  getWallet(@CurrentUser() user: { sub: string }) {
    return this.customerService.getWallet(user.sub);
  }

  @Post("wrapper-codes/redeem")
  @ApiOperation({ summary: "Redeem one-time wrapper code and add +3 plays" })
  redeemWrapper(@CurrentUser() user: { sub: string }, @Body() body: RedeemWrapperDto) {
    return this.customerService.redeemWrapperCode(user.sub, body);
  }

  @Post("wheel/spins")
  @ApiOperation({ summary: "Spin wheel (server-authoritative result)" })
  spinWheel(@CurrentUser() user: { sub: string }, @Body() body: SpinWheelDto) {
    return this.customerService.spinWheel(user.sub, body);
  }

  @Get("rewards")
  @ApiOperation({ summary: "Browse active rewards catalog" })
  listRewards(
    @Query("cursor") cursor?: string,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number
  ) {
    return this.customerService.listRewards(cursor, limit ?? 20);
  }

  @Post("rewards/:rewardId/redeem-tokens")
  @ApiOperation({ summary: "Create one-time redeem token with 15m TTL" })
  createRedeemToken(
    @CurrentUser() user: { sub: string },
    @Param("rewardId") rewardId: string,
    @Body() body: CreateRedeemTokenDto
  ) {
    return this.customerService.createRedeemToken(user.sub, rewardId, body.idempotency_key);
  }

  @Get("redeem-tokens/:tokenId")
  @ApiOperation({ summary: "Get redeem token status for current customer" })
  getRedeemToken(@CurrentUser() user: { sub: string }, @Param("tokenId") tokenId: string) {
    return this.customerService.getRedeemToken(user.sub, tokenId);
  }

  @Get("minigames/unlocked")
  @ApiOperation({ summary: "List unlocked mini games" })
  listMinigames(@CurrentUser() user: { sub: string }) {
    return this.customerService.listUnlockedMinigames(user.sub);
  }

  @Get("events/ws-token")
  @ApiOperation({ summary: "Issue customer websocket token" })
  wsToken(@CurrentUser() user: { sub: string }) {
    return this.customerService.issueWsToken(user.sub);
  }
}

