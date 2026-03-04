import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { env } from "@/config/env";
import { ERROR_CODES } from "./constants";

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Missing bearer token"
      });
    }
    const token = authHeader.slice("Bearer ".length).trim();
    try {
      const payload = this.jwtService.verify(token, {
        secret: env.JWT_ACCESS_SECRET
      });
      request.user = payload;
      return true;
    } catch {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Invalid access token"
      });
    }
  }
}

