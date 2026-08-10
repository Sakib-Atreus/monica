import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Equivalent of Monica's `auth:sanctum` middleware on `routes/api.php`. */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}
