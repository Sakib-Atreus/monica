import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';

/**
 * Applied by both `main.ts` and the test bootstrap, so the suite exercises the
 * same pipes, filters and envelope the running server uses. A test that passes
 * against a differently-configured app proves very little.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      // 422 rather than 400: the request was well-formed, its contents were not.
      // Matches what Laravel returns in Monica for a failed FormRequest.
      errorHttpStatusCode: 422,
    }),
  );

  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor(app.get(Reflector)));
  app.useGlobalFilters(new AllExceptionsFilter());

  return app;
}
