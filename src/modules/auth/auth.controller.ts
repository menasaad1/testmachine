import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthService } from "./auth.service";
import { LoginDto } from "./dto/login.dto";
import { OtpRequestDto } from "./dto/otp-request.dto";
import { OtpVerifyDto } from "./dto/otp-verify.dto";
import { PasswordChangeDto } from "./dto/password-change.dto";
import { PasswordForgotDto } from "./dto/password-forgot.dto";
import { PasswordResetDto } from "./dto/password-reset.dto";
import { RefreshDto } from "./dto/refresh.dto";
import { LogoutDto } from "./dto/logout.dto";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { CurrentUser } from "@/shared/current-user.decorator";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  @ApiOperation({ summary: "Email/password login (operations app)" })
  login(
    @Body() body: LoginDto
  ): Promise<{
    access_token: string;
    refresh_token: string;
    must_change_password: boolean;
    user: { id: string; role: string; phone: string; email: string | null };
  }> {
    return this.authService.login(body);
  }

  @Post("otp/request")
  @ApiOperation({ summary: "Request OTP challenge" })
  requestOtp(
    @Body() body: OtpRequestDto
  ): Promise<{ challenge_id: string; expires_in_sec: number; debug_otp?: string }> {
    return this.authService.requestOtp(body);
  }

  @Post("otp/verify")
  @ApiOperation({ summary: "Verify OTP and issue token pair" })
  verifyOtp(
    @Body() body: OtpVerifyDto
  ): Promise<{
    access_token: string;
    refresh_token: string;
    user: { id: string; role: string; phone: string };
  }> {
    return this.authService.verifyOtp(body);
  }

  @Post("refresh")
  @ApiOperation({ summary: "Rotate refresh token" })
  refresh(
    @Body() body: RefreshDto
  ): Promise<{ access_token: string; refresh_token: string }> {
    return this.authService.refresh(body);
  }

  @Post("logout")
  @ApiOperation({ summary: "Revoke refresh token" })
  logout(@Body() body: LogoutDto): Promise<{ success: true }> {
    return this.authService.logout(body);
  }

  @Post("password/forgot")
  @ApiOperation({ summary: "Request password reset by email (operations app)" })
  forgotPassword(@Body() body: PasswordForgotDto): Promise<{ success: true }> {
    return this.authService.forgotPassword(body);
  }

  @Post("password/reset")
  @ApiOperation({ summary: "Reset password with token (operations app)" })
  resetPassword(
    @Body() body: PasswordResetDto
  ): Promise<{ success: true }> {
    return this.authService.resetPassword(body);
  }

  @Post("password/change")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Change current password" })
  changePassword(
    @CurrentUser() user: { sub: string },
    @Body() body: PasswordChangeDto
  ): Promise<{ success: true }> {
    return this.authService.changePassword(user.sub, body);
  }

  @Get("ws-token")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Issue short-lived websocket token for authenticated user" })
  wsToken(
    @CurrentUser() user: { sub: string; role: "owner" | "sales" | "merchant" | "customer" }
  ): { ws_token: string; expires_in_sec: number } {
    return {
      ws_token: this.authService.generateShortWsToken(user.sub, user.role),
      expires_in_sec: 120
    };
  }
}
