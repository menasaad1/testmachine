import { HttpException, HttpStatus } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { ERROR_CODES } from "./constants";

const SERIALIZATION_MESSAGES = [
  "could not serialize access",
  "deadlock detected",
  "write conflict or a deadlock",
  "transaction already closed",
  "transaction api error"
];

export type SerializableRetryOptions = {
  maxAttempts?: number;
  baseDelayMs?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function isPrismaKnownError(
  error: unknown,
  code: string
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

export function isUniqueConstraintErrorOn(
  error: unknown,
  fieldNames: string[]
): error is Prisma.PrismaClientKnownRequestError {
  if (!isPrismaKnownError(error, "P2002")) {
    return false;
  }

  const target = (error.meta as { target?: unknown } | undefined)?.target;
  if (!Array.isArray(target)) {
    return false;
  }

  const values = target.map((item) => String(item).toLowerCase());
  return fieldNames.every((field) => values.includes(field.toLowerCase()));
}

function isRetryableSerializationError(error: unknown): boolean {
  if (isPrismaKnownError(error, "P2034")) {
    return true;
  }
  if (isPrismaKnownError(error, "P2028")) {
    const normalized = error.message.toLowerCase();
    return SERIALIZATION_MESSAGES.some((message) => normalized.includes(message));
  }

  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    const normalized = error.message.toLowerCase();
    return SERIALIZATION_MESSAGES.some((message) => normalized.includes(message));
  }

  return false;
}

export async function withSerializableRetry<T>(
  run: () => Promise<T>,
  options?: SerializableRetryOptions
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 20;
  const baseDelayMs = options?.baseDelayMs ?? 10;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isRetryableSerializationError(error)) {
        throw error;
      }

      if (attempt >= maxAttempts) {
        throw new HttpException(
          {
            code: ERROR_CODES.concurrencyRetryExhausted,
            message: "Concurrent write conflict, please retry"
          },
          HttpStatus.CONFLICT
        );
      }

      const jitter = Math.floor(Math.random() * baseDelayMs);
      await sleep(baseDelayMs * attempt + jitter);
    }
  }

  throw new HttpException(
    {
      code: ERROR_CODES.concurrencyRetryExhausted,
      message: "Concurrent write conflict, please retry"
    },
    HttpStatus.CONFLICT
  );
}
