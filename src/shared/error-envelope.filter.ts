import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus
} from "@nestjs/common";
import { Request, Response } from "express";
import { REQUEST_ID_HEADER } from "./constants";

@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const requestId = (request.headers[REQUEST_ID_HEADER] as string) ?? "n/a";

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const message =
        typeof payload === "string"
          ? payload
          : (payload as { message?: string | string[] }).message ?? "Request failed";
      const code =
        typeof payload === "object" && payload !== null && "code" in payload
          ? String((payload as Record<string, unknown>).code)
          : "HTTP_ERROR";

      response.status(status).json({
        error: {
          code,
          message,
          request_id: requestId
        }
      });
      return;
    }

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        request_id: requestId
      }
    });
  }
}

