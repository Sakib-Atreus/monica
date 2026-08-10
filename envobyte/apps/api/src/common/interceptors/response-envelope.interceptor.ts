import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { RAW_RESPONSE_KEY } from '../decorators/raw-response.decorator';

/**
 * Wraps every successful response in `{ "data": ... }`.
 *
 * This reproduces the envelope Monica gets from Laravel API Resources
 * (`VaultResource::collection(...)`), which the assignment asks us to follow.
 * Controllers return plain serialised objects and stay unaware of the envelope.
 */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isRaw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isRaw) {
      return next.handle();
    }

    return next.handle().pipe(
      map((payload) => {
        if (payload instanceof StreamableFile || payload === undefined) {
          return payload;
        }

        return { data: payload };
      }),
    );
  }
}
