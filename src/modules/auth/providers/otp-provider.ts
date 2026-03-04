export interface OtpProvider {
  sendOtp(phoneE164: string, code: string): Promise<void>;
}

export const OTP_PROVIDER_TOKEN = Symbol("OTP_PROVIDER_TOKEN");
