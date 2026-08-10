import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/**
 * Interactive API documentation at /api/docs, with the raw OpenAPI schema at
 * /api/docs-json.
 *
 * Monica documents its own API the same way — `VaultController` carries
 * `Knuckles\Scribe\Attributes` annotations that generate browsable docs — so
 * this follows the existing project's convention rather than inventing one.
 */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Envobyte — Background Contact Import')
    .setDescription(
      [
        'Background CSV contact import for the Envobyte assignment.',
        '',
        'Sign in with `POST /api/auth/login` (demo@envobyte.test / password),',
        'then click **Authorize** and paste the returned `access_token`.',
        '',
        'Uploading a CSV returns immediately: the file is stored, an import',
        'record is created and a queued job does the work. Poll',
        '`GET /api/import/{id}` to watch progress.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'bearer',
    )
    .addTag('Auth', 'Obtain and inspect an access token')
    .addTag('Imports', 'Start an import and track its progress')
    .addTag('Contacts', 'The contact-creation flow the import reuses')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: {
      // Keeps the token across page reloads while exploring.
      persistAuthorization: true,
    },
  });
}
