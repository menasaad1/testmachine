import { Module } from "@nestjs/common";
import { env } from "@/config/env";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { MockOtpProvider } from "./providers/mock-otp.provider";
import { OtpProvider, OTP_PROVIDER_TOKEN } from "./providers/otp-provider";
import { TokenCleanupService } from "./token-cleanup.service";
import { TwilioOtpProvider } from "./providers/twilio-otp.provider";

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenCleanupService,
    {
      provide: OTP_PROVIDER_TOKEN,
      useFactory: (): OtpProvider => {
        if (env.OTP_PROVIDER === "twilio") {
          return new TwilioOtpProvider();
        }
        return new MockOtpProvider();
      }
    }
  ],
  exports: [AuthService]
})
export class AuthModule {}
