import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { MulterError } from 'multer';

/**
 * Single error shape for the whole API:
 *
 *   { "message": "...", "errors": { "field": ["..."] } | undefined }
 *
 * Validation failures keep their per-field detail so a client can point at the
 * offending input, matching what Laravel's validator produces in Monica.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    // Multer signals an oversized or malformed upload with its own error type,
    // which would otherwise surface as an opaque 500.
    if (exception instanceof MulterError) {
      const message =
        exception.code === 'LIMIT_FILE_SIZE'
          ? 'The uploaded file is larger than the allowed limit'
          : `Upload rejected: ${exception.message}`;

      response.status(HttpStatus.UNPROCESSABLE_ENTITY).json({
        message,
        errors: { file: [message] },
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();

      response.status(status).json(
        typeof body === 'string'
          ? { message: body }
          : {
              message: (body as Record<string, unknown>).message ?? 'Error',
              ...(typeof body === 'object' ? body : {}),
            },
      );
      return;
    }

    this.logger.error(
      exception instanceof Error ? exception.message : 'Unknown error',
      exception instanceof Error ? exception.stack : undefined,
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      message: 'Internal server error',
    });
  }
}
