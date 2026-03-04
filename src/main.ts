import { BadRequestException, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ValidationError } from "class-validator";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { env } from "./config/env";
import { ERROR_CODES } from "./shared/constants";
import { ErrorEnvelopeFilter } from "./shared/error-envelope.filter";
import { RequestIdInterceptor } from "./shared/request-id.interceptor";

function parseCorsRules(raw: string): Array<string | RegExp> {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .map((item) => (item.includes("*") ? wildcardToRegExp(item) : item));
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  const regex = `^${escaped.replaceAll("*", ".*")}$`;
  return new RegExp(regex);
}

function isAllowedOrigin(origin: string, rules: Array<string | RegExp>): boolean {
  return rules.some((rule) => {
    if (typeof rule === "string") {
      return origin === rule;
    }
    return rule.test(origin);
  });
}

function collectValidationMessages(errors: ValidationError[]): string[] {
  const messages: string[] = [];
  const walk = (entries: ValidationError[]) => {
    for (const entry of entries) {
      if (entry.constraints) {
        messages.push(...Object.values(entry.constraints));
      }
      if (entry.children && entry.children.length > 0) {
        walk(entry.children);
      }
    }
  };
  walk(errors);
  return messages.length > 0 ? messages : ["Validation failed"];
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      exceptionFactory: (errors: ValidationError[]) =>
        new BadRequestException({
          code: ERROR_CODES.validation,
          message: collectValidationMessages(errors)
        })
    })
  );
  app.useGlobalFilters(new ErrorEnvelopeFilter());
  app.useGlobalInterceptors(new RequestIdInterceptor());
  app.use(helmet());

  const corsRules = parseCorsRules(env.CORS_ALLOWED_ORIGINS);
  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (isAllowedOrigin(origin, corsRules)) {
        callback(null, true);
        return;
      }
      callback(new Error(`CORS origin is not allowed: ${origin}`), false);
    },
    credentials: true
  });

  if (env.NODE_ENV !== "production") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Smart Biscuit API")
      .setDescription("Smart Biscuit Platform public and operations APIs")
      .setVersion("1.0.0")
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("api/docs", app, document);
  }

  await app.listen(env.PORT);
}

void bootstrap();
