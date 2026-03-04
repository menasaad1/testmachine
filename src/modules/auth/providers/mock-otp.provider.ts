import { Injectable, Logger } from "@nestjs/common";
import { OtpProvider } from "./otp-provider";

@Injectable()
export class MockOtpProvider implements OtpProvider {
  private readonly logger = new Logger(MockOtpProvider.name);

  async sendOtp(phoneE164: string, code: string): Promise<void> {
    this.logger.warn(`MOCK_OTP phone=${phoneE164} code=${code}`);
  }
}
