import { Algorithm, hash, verify } from "@node-rs/argon2";
import { BadRequestException } from "@nestjs/common";
import { env } from "@/config/env";
import { ERROR_CODES } from "./constants";

const HASH_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32
} as const;

export const hashPassword = (plainText: string): Promise<string> =>
  hash(plainText, HASH_OPTIONS);

export const verifyPassword = (hashed: string, plainText: string): Promise<boolean> =>
  verify(hashed, plainText, HASH_OPTIONS);

export const validateStrongPassword = (plainText: string): void => {
  if (plainText.length < env.OPS_PASSWORD_MIN_LENGTH) {
    throw new BadRequestException({
      code: ERROR_CODES.authWeakPassword,
      message: `Password must be at least ${env.OPS_PASSWORD_MIN_LENGTH} characters`
    });
  }

  const hasUpper = /[A-Z]/.test(plainText);
  const hasLower = /[a-z]/.test(plainText);
  const hasDigit = /\d/.test(plainText);
  const hasSymbol = /[^A-Za-z0-9]/.test(plainText);

  if (!hasUpper || !hasLower || !hasDigit || !hasSymbol) {
    throw new BadRequestException({
      code: ERROR_CODES.authWeakPassword,
      message: "Password must include upper, lower, number, and symbol"
    });
  }
};
