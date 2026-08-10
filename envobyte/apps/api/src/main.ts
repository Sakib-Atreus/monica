import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { appConfig } from './config/configuration';
import { setupSwagger } from './swagger';

async function bootstrap(): Promise<void> {
  const config = appConfig();
  const app = await NestFactory.create(AppModule, { bufferLogs: false });

  app.enableCors({ origin: true, credentials: true });
  configureApp(app);

  // Mounted in every environment here because this is an assignment intended
  // to be explored. A production deployment would gate it behind an
  // environment flag or an authenticated route.
  setupSwagger(app);

  await app.listen(config.port);

  // The queue worker runs in this same process, which keeps `pnpm dev` to one
  // command. Scaling out is a matter of running additional instances with the
  // HTTP listener disabled — nothing in the job depends on being co-located.
  Logger.log(
    `API listening on http://localhost:${config.port}/api (worker attached)`,
    'Bootstrap',
  );
  Logger.log(
    `API docs at http://localhost:${config.port}/api/docs`,
    'Bootstrap',
  );
}

void bootstrap();
