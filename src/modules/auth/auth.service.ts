import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { AppScope, Role, User } from "@prisma/client";
import { createTransport, Transporter } from "nodemailer";
import { v4 as uuidv4 } from "uuid";
import { env } from "@/config/env";
import { PrismaService } from "@/infra/prisma/prisma.service";
import { RedisService } from "@/infra/redis/redis.service";
import { ERROR_CODES } from "@/shared/constants";
import { sha256 } from "@/shared/hash.util";
import { hashPassword, validateStrongPassword, verifyPassword } from "@/shared/password.util";
import { generateHexToken, generateNumericCode, generateOtpCode } from "@/shared/random.util";
import { OtpProvider, OTP_PROVIDER_TOKEN } from "./providers/otp-provider";

type TokenPair = { access_token: string; refresh_token: string };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly mailer: Transporter;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwtService: JwtService,
    @Inject(OTP_PROVIDER_TOKEN) private readonly otpProvider: OtpProvider
  ) {
    this.mailer = createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...(env.SMTP_USER || env.SMTP_PASS
        ? {
            auth: {
              user: env.SMTP_USER,
              pass: env.SMTP_PASS
            }
          }
        : {})
    });
  }

  async login(input: {
    email: string;
    password: string;
    device_id: string;
    app_scope: AppScope;
  }): Promise<{
    access_token: string;
    refresh_token: string;
    must_change_password: boolean;
    user: { id: string; role: Role; phone: string; email: string | null };
  }> {
    if (input.app_scope !== AppScope.ops) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "Email/password login is only available for operations app"
      });
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    await this.assertLoginNotLocked(normalizedEmail);

    const user = await this.prisma.user.findFirst({
      where: { email: normalizedEmail }
    });

    if (!user || !user.passwordHash) {
      await this.registerLoginFailure(normalizedEmail);
      throw new UnauthorizedException({
        code: ERROR_CODES.authInvalidCredentials,
        message: "Invalid email or password"
      });
    }

    if (user.role !== Role.owner && user.role !== Role.sales && user.role !== Role.merchant) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is not allowed in operations app"
      });
    }

    if (user.status !== "active") {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is disabled"
      });
    }

    const passwordOk = await verifyPassword(user.passwordHash, input.password);
    if (!passwordOk) {
      await this.registerLoginFailure(normalizedEmail);
      throw new UnauthorizedException({
        code: ERROR_CODES.authInvalidCredentials,
        message: "Invalid email or password"
      });
    }

    await this.clearLoginFailures(normalizedEmail);

    const tokenPair = await this.issueTokenPair(user, AppScope.ops, input.device_id);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() }
    });

    return {
      ...tokenPair,
      must_change_password: user.mustChangePassword,
      user: {
        id: user.id,
        role: user.role,
        phone: user.phoneE164,
        email: user.email
      }
    };
  }

  async requestOtp(input: {
    phone_e164: string;
    app_scope: AppScope;
    device_id: string;
    request_ip?: string;
  }): Promise<{ challenge_id: string; expires_in_sec: number; debug_otp?: string }> {
    if (input.app_scope === AppScope.ops) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "Operations app uses email/password login"
      });
    }
    this.assertCustomerScopeEnabled(input.app_scope);

    await this.enforceOtpRequestRateLimit(input.phone_e164, input.request_ip);

    const code = generateOtpCode();
    const otpHash = sha256(code);
    const expiresAt = new Date(Date.now() + env.OTP_CODE_TTL_SEC * 1000);

    const challenge = await this.prisma.otpChallenge.create({
      data: {
        phoneE164: input.phone_e164,
        appScope: input.app_scope,
        otpHash,
        expiresAt,
        requestIp: input.request_ip ?? null
      }
    });

    try {
      await this.otpProvider.sendOtp(input.phone_e164, code);
    } catch (error) {
      this.logger.error(
        `OTP send failed phone=${input.phone_e164} challenge=${challenge.id}: ${(error as Error).message}`
      );
      throw new HttpException(
        {
          code: ERROR_CODES.authOtpProviderUnavailable,
          message: "OTP provider unavailable"
        },
        HttpStatus.SERVICE_UNAVAILABLE
      );
    }

    const response: { challenge_id: string; expires_in_sec: number; debug_otp?: string } = {
      challenge_id: challenge.id,
      expires_in_sec: env.OTP_CODE_TTL_SEC
    };
    if (this.canEmitDebugOtp()) {
      response.debug_otp = code;
    }
    return response;
  }

  async verifyOtp(input: {
    challenge_id: string;
    otp_code: string;
    device_id: string;
  }): Promise<{
    access_token: string;
    refresh_token: string;
    user: { id: string; role: Role; phone: string };
  }> {
    const challenge = await this.prisma.otpChallenge.findUnique({
      where: { id: input.challenge_id }
    });
    if (!challenge) {
      throw new UnauthorizedException({
        code: ERROR_CODES.authInvalidOtp,
        message: "Invalid OTP challenge"
      });
    }
    this.assertCustomerScopeEnabled(challenge.appScope);

    if (challenge.consumedAt) {
      throw new UnauthorizedException({
        code: ERROR_CODES.authInvalidOtp,
        message: "Challenge already used"
      });
    }

    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException({
        code: ERROR_CODES.authChallengeExpired,
        message: "Challenge expired"
      });
    }

    if (challenge.attemptCount >= env.OTP_MAX_ATTEMPTS) {
      throw new HttpException(
        {
          code: ERROR_CODES.authRateLimit,
          message: "Too many OTP attempts"
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const submittedHash = sha256(input.otp_code);
    if (submittedHash !== challenge.otpHash) {
      await this.prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: {
          attemptCount: {
            increment: 1
          }
        }
      });
      throw new UnauthorizedException({
        code: ERROR_CODES.authInvalidOtp,
        message: "Invalid OTP code"
      });
    }

    await this.prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: {
        consumedAt: new Date()
      }
    });

    const user = await this.resolveOrCreateUser(challenge.phoneE164, challenge.appScope);
    const tokenPair = await this.issueTokenPair(user, challenge.appScope, input.device_id);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() }
    });

    return {
      ...tokenPair,
      user: {
        id: user.id,
        role: user.role,
        phone: user.phoneE164
      }
    };
  }

  async refresh(input: {
    refresh_token: string;
    device_id: string;
  }): Promise<{ access_token: string; refresh_token: string }> {
    let payload: {
      sub: string;
      role: Role;
      phone: string;
      email?: string | null;
      app_scope: AppScope;
      jti: string;
      type: "refresh";
    };
    try {
      payload = this.jwtService.verify(input.refresh_token, {
        secret: env.JWT_REFRESH_SECRET
      });
    } catch {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Invalid refresh token"
      });
    }

    if (payload.type !== "refresh") {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Invalid token type"
      });
    }
    this.assertCustomerScopeEnabled(payload.app_scope);

    const hashedRefresh = sha256(input.refresh_token);
    const tokenRecord = await this.prisma.refreshToken.findFirst({
      where: {
        userId: payload.sub,
        tokenHash: hashedRefresh,
        deviceId: input.device_id,
        revokedAt: null,
        expiresAt: { gt: new Date() }
      }
    });

    if (!tokenRecord) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Refresh token revoked or expired"
      });
    }

    await this.prisma.refreshToken.update({
      where: { id: tokenRecord.id },
      data: { revokedAt: new Date() }
    });

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub }
    });
    if (!user) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "User not found"
      });
    }

    return this.issueTokenPair(user, payload.app_scope, input.device_id, tokenRecord.id);
  }

  async logout(input: { refresh_token: string }): Promise<{ success: true }> {
    const hashedRefresh = sha256(input.refresh_token);
    await this.prisma.refreshToken.updateMany({
      where: {
        tokenHash: hashedRefresh,
        revokedAt: null
      },
      data: {
        revokedAt: new Date()
      }
    });
    return { success: true };
  }

  async changePassword(
    userId: string,
    input: { current_password: string; new_password: string }
  ): Promise<{ success: true }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId }
    });
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Invalid access token"
      });
    }

    const validCurrent = await verifyPassword(user.passwordHash, input.current_password);
    if (!validCurrent) {
      throw new UnauthorizedException({
        code: ERROR_CODES.authInvalidCredentials,
        message: "Current password is incorrect"
      });
    }

    validateStrongPassword(input.new_password);
    if (input.new_password === input.current_password) {
      throw new BadRequestException({
        code: ERROR_CODES.authWeakPassword,
        message: "New password must be different from current password"
      });
    }

    const nextHash = await hashPassword(input.new_password);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: nextHash,
          mustChangePassword: false,
          passwordChangedAt: new Date()
        }
      });

      await tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null
        },
        data: {
          revokedAt: new Date()
        }
      });
    });
    await this.invalidateOpsPolicyCache(userId);

    return { success: true };
  }

  async forgotPassword(input: { email: string; app_scope: AppScope }): Promise<{ success: true }> {
    if (input.app_scope !== AppScope.ops) {
      return { success: true };
    }

    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email }
    });

    if (
      user &&
      user.status === "active" &&
      (user.role === Role.owner || user.role === Role.sales || user.role === Role.merchant)
    ) {
      const rawToken = generateHexToken(32);
      const tokenHash = sha256(rawToken);
      const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_TOKEN_TTL_SEC * 1000);

      await this.prisma.passwordResetToken.create({
        data: {
          id: uuidv4(),
          userId: user.id,
          tokenHash,
          expiresAt
        }
      });

      await this.sendResetEmail(user.email!, rawToken);
    }

    return { success: true };
  }

  async resetPassword(input: {
    reset_token: string;
    new_password: string;
    device_id: string;
  }): Promise<{ success: true }> {
    validateStrongPassword(input.new_password);

    const tokenHash = sha256(input.reset_token);
    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true }
    });

    if (!resetToken || resetToken.usedAt) {
      throw new BadRequestException({
        code: ERROR_CODES.authResetTokenInvalid,
        message: "Reset token is invalid"
      });
    }

    if (resetToken.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({
        code: ERROR_CODES.authResetTokenExpired,
        message: "Reset token is expired"
      });
    }

    const user = resetToken.user;
    if (user.status !== "active") {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is disabled"
      });
    }
    if (user.role !== Role.owner && user.role !== Role.sales && user.role !== Role.merchant) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is not allowed in operations app"
      });
    }

    const nextHash = await hashPassword(input.new_password);
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.update({
        where: { id: resetToken.id },
        data: { usedAt: new Date() }
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: nextHash,
          mustChangePassword: false,
          passwordChangedAt: new Date()
        }
      });
      await tx.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null
        },
        data: {
          revokedAt: new Date()
        }
      });
    });
    await this.invalidateOpsPolicyCache(user.id);

    return { success: true };
  }

  private async resolveOrCreateUser(phone: string, appScope: AppScope): Promise<User> {
    const existing = await this.prisma.user.findUnique({
      where: { phoneE164: phone }
    });

    if (appScope === AppScope.customer) {
      if (existing) {
        return existing;
      }
      return this.prisma.user.create({
        data: {
          phoneE164: phone,
          role: Role.customer,
          status: "active"
        }
      });
    }

    if (!existing) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "Operations user must be provisioned by owner first"
      });
    }

    if (
      existing.role !== Role.owner &&
      existing.role !== Role.sales &&
      existing.role !== Role.merchant
    ) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is not allowed in operations app"
      });
    }

    if (existing.status !== "active") {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is disabled"
      });
    }

    return existing;
  }

  private async issueTokenPair(
    user: User,
    appScope: AppScope,
    deviceId: string,
    rotatedFrom?: string
  ): Promise<TokenPair> {
    this.assertCustomerScopeEnabled(appScope);
    const jti = uuidv4();
    const payload = {
      sub: user.id,
      role: user.role,
      phone: user.phoneE164,
      email: user.email,
      app_scope: appScope,
      jti
    };
    const accessToken = this.jwtService.sign(payload, {
      secret: env.JWT_ACCESS_SECRET,
      expiresIn: env.JWT_ACCESS_EXPIRES_SEC
    });

    const refreshToken = this.jwtService.sign(
      {
        ...payload,
        type: "refresh" as const
      },
      {
        secret: env.JWT_REFRESH_SECRET,
        expiresIn: env.JWT_REFRESH_EXPIRES_SEC
      }
    );

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(refreshToken),
        deviceId,
        expiresAt: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_SEC * 1000),
        rotatedFrom: rotatedFrom ?? null
      }
    });

    return {
      access_token: accessToken,
      refresh_token: refreshToken
    };
  }

  private async enforceOtpRequestRateLimit(phone: string, ip?: string): Promise<void> {
    const now = Date.now();
    const phoneKey15m = `otp:req:phone:15m:${phone}`;
    const phoneKeyDay = `otp:req:phone:1d:${phone}`;
    const ipKey = ip ? `otp:req:ip:1h:${ip}` : null;

    const pipe = this.redis.client.multi();
    pipe.incr(phoneKey15m);
    pipe.expire(phoneKey15m, 15 * 60);
    pipe.incr(phoneKeyDay);
    pipe.expire(phoneKeyDay, 24 * 60 * 60);
    if (ipKey) {
      pipe.incr(ipKey);
      pipe.expire(ipKey, 60 * 60);
    }
    const result = await pipe.exec();
    if (!result) {
      throw new BadRequestException("Rate limit store unavailable");
    }

    const count15m = Number(result[0][1]);
    const countDay = Number(result[2][1]);
    const ipCount = ipKey ? Number(result[4][1]) : 0;

    if (count15m > 5 || countDay > 20 || (ipKey && ipCount > 60)) {
      this.logger.warn(`OTP rate limited phone=${phone} ip=${ip ?? "n/a"} at=${now}`);
      throw new HttpException(
        {
          code: ERROR_CODES.authRateLimit,
          message: "OTP request rate limit exceeded"
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  generateShortWsToken(userId: string, role: Role): string {
    this.assertCustomerRoleEnabled(role);
    const nonce = generateNumericCode(8);
    return this.jwtService.sign(
      {
        sub: userId,
        role,
        nonce,
        type: "ws"
      },
      {
        secret: env.JWT_ACCESS_SECRET,
        expiresIn: 120
      }
    );
  }

  private async assertLoginNotLocked(email: string): Promise<void> {
    const lockKey = this.loginLockKey(email);
    const ttl = await this.redis.client.ttl(lockKey);
    if (ttl > 0) {
      throw new HttpException(
        {
          code: ERROR_CODES.authAccountLocked,
          message: "Too many failed login attempts. Try again later."
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private async registerLoginFailure(email: string): Promise<void> {
    const failKey = this.loginFailKey(email);
    const lockKey = this.loginLockKey(email);

    const pipe = this.redis.client.multi();
    pipe.incr(failKey);
    pipe.expire(failKey, env.AUTH_LOGIN_FAIL_WINDOW_SEC);
    const result = await pipe.exec();
    const attempts = Number(result?.[0]?.[1] ?? 0);

    if (attempts >= env.AUTH_LOGIN_MAX_FAILS) {
      await this.redis.client.set(lockKey, "1", "EX", env.AUTH_LOGIN_LOCK_SEC);
    }
  }

  private async clearLoginFailures(email: string): Promise<void> {
    await this.redis.client.del(this.loginFailKey(email), this.loginLockKey(email));
  }

  private loginFailKey(email: string): string {
    return `auth:login:fail:${email}`;
  }

  private loginLockKey(email: string): string {
    return `auth:login:lock:${email}`;
  }

  private async sendResetEmail(email: string, resetToken: string): Promise<void> {
    const link = `${env.OPS_PASSWORD_RESET_URL_BASE}?token=${encodeURIComponent(resetToken)}`;
    const subject = "Reset your Smart Biscuit Operations password";
    const text =
      "You requested a password reset for your Smart Biscuit Operations account.\n\n" +
      `Reset link: ${link}\n\n` +
      `This link expires in ${env.PASSWORD_RESET_TOKEN_TTL_SEC / 60} minutes.\n` +
      "If you did not request this change, ignore this email.";

    try {
      await this.mailer.sendMail({
        from: env.SMTP_FROM,
        to: email,
        subject,
        text
      });
    } catch (error) {
      this.logger.error(
        `Failed to send reset email to ${email}: ${(error as Error).message}`
      );
    }
  }

  private assertCustomerScopeEnabled(appScope: AppScope): void {
    if (!env.TRIAL_DISABLE_CUSTOMER_APP || appScope !== AppScope.customer) {
      return;
    }
    throw new ForbiddenException({
      code: ERROR_CODES.authForbiddenRole,
      message: "Customer app is disabled for trial rollout"
    });
  }

  private assertCustomerRoleEnabled(role: Role): void {
    if (!env.TRIAL_DISABLE_CUSTOMER_APP || role !== Role.customer) {
      return;
    }
    throw new ForbiddenException({
      code: ERROR_CODES.authForbiddenRole,
      message: "Customer app is disabled for trial rollout"
    });
  }

  private canEmitDebugOtp(): boolean {
    return (
      env.NODE_ENV !== "production" &&
      env.OTP_PROVIDER === "mock" &&
      env.ALLOW_DEBUG_OTP
    );
  }

  private async invalidateOpsPolicyCache(userId: string): Promise<void> {
    await this.redis.client.del(`ops:policy:${userId}`);
  }
}
