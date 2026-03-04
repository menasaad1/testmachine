import { BadRequestException, CanActivate, ExecutionContext, INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Role } from "@prisma/client";
import request from "supertest";
import { OwnerController } from "@/modules/operations/owner.controller";
import { OperationsService } from "@/modules/operations/operations.service";
import { ERROR_CODES } from "@/shared/constants";
import { ErrorEnvelopeFilter } from "@/shared/error-envelope.filter";
import { JwtAuthGuard } from "@/shared/jwt-auth.guard";
import { OpsPasswordPolicyGuard } from "@/shared/ops-password-policy.guard";
import { RolesGuard } from "@/shared/roles.guard";

class MockOpsJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    request.user = {
      sub: "owner-test-id",
      role: Role.owner
    };
    return true;
  }
}

class AllowGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

describe("topup merchant validation", () => {
  let app: INestApplication;
  const operationsServiceMock = {
    topupMerchant: jest.fn()
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OwnerController],
      providers: [
        {
          provide: OperationsService,
          useValue: operationsServiceMock
        },
        {
          provide: JwtAuthGuard,
          useClass: MockOpsJwtGuard
        },
        {
          provide: OpsPasswordPolicyGuard,
          useClass: AllowGuard
        },
        {
          provide: RolesGuard,
          useClass: AllowGuard
        }
      ]
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
        exceptionFactory: (errors) =>
          new BadRequestException({
            code: ERROR_CODES.validation,
            message: errors.flatMap((error) =>
              error.constraints ? Object.values(error.constraints) : []
            )
          })
      })
    );
    app.useGlobalFilters(new ErrorEnvelopeFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    operationsServiceMock.topupMerchant.mockReset();
  });

  it("rejects amount_minor <= 0 with validation error", async () => {
    const response = await request(app.getHttpServer())
      .post("/api/v1/ops/merchants/merchant-1/topups")
      .send({
        amount_minor: 0,
        reason: "invalid amount",
        idempotency_key: "topup-validation-1"
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(ERROR_CODES.validation);
    expect(operationsServiceMock.topupMerchant).not.toHaveBeenCalled();
  });
});
