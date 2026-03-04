import { Injectable } from "@nestjs/common";
import { env } from "@/config/env";
import { OtpProvider } from "./otp-provider";

@Injectable()
export class TwilioOtpProvider implements OtpProvider {
  async sendOtp(phoneE164: string, code: string): Promise<void> {
    const accountSid = env.TWILIO_ACCOUNT_SID ?? "";
    const authToken = env.TWILIO_AUTH_TOKEN ?? "";
    const from = env.TWILIO_FROM ?? "";
    const messagingServiceSid = env.TWILIO_MESSAGING_SERVICE_SID ?? "";

    if (!accountSid || !authToken) {
      throw new Error("Twilio OTP provider is not configured.");
    }
    if (!from && !messagingServiceSid) {
      throw new Error("Twilio sender is not configured.");
    }

    const body = new URLSearchParams({
      To: phoneE164,
      Body: `Smart Biscuit OTP: ${code}`
    });

    if (messagingServiceSid) {
      body.set("MessagingServiceSid", messagingServiceSid);
    } else {
      body.set("From", from);
    }

    const credentials = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body
      }
    );

    if (!response.ok) {
      const responseText = await response.text();
      throw new Error(`Twilio request failed with status ${response.status}: ${responseText}`);
    }
  }
}
