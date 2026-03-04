import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { Request } from "express";
import { env } from "@/config/env";
import { ERROR_CODES } from "./constants";

@Injectable()
export class InternalKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const headerValue = request.headers["x-internal-key"];
    const key = Array.isArray(headerValue) ? headerValue[0] : headerValue;

    if (!key || key !== env.INTERNAL_API_KEY) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Internal key is invalid"
      });
    }

    return true;
  }
}
