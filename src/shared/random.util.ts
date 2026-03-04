import { randomBytes, randomInt } from "crypto";

export const generateOtpCode = (): string =>
  String(randomInt(0, 1_000_000)).padStart(6, "0");

export const generateNumericCode = (length: number): string => {
  let output = "";
  for (let index = 0; index < length; index += 1) {
    output += String(randomInt(0, 10));
  }
  return output;
};

export const generateHexToken = (bytes = 32): string =>
  randomBytes(bytes).toString("hex");
