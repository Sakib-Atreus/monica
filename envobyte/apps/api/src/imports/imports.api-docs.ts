import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';

/**
 * OpenAPI metadata for the import endpoints, composed into one decorator each.
 *
 * Kept out of the controller on purpose: a multipart schema plus response
 * examples runs to sixty-odd lines, and inlining it buries the twenty lines of
 * actual routing underneath documentation. The controller should read as a list
 * of routes.
 */

export const ApiCreateImportDocs = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Upload a CSV and start a background import',
      description:
        'Stores the file, creates a pending import record and dispatches a ' +
        'queued job. No rows are parsed during this request, so the response ' +
        'time is independent of file size.',
    }),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description: 'CSV file, max 10 MB.',
          },
          vault_id: {
            type: 'string',
            format: 'uuid',
            description:
              'Optional. Defaults to the account’s first vault when omitted.',
          },
          force: {
            type: 'string',
            enum: ['true', 'false'],
            description:
              'Optional. Set to "true" to bypass duplicate detection.',
          },
        },
      },
    }),
    ApiResponse({
      status: 201,
      description: 'Import queued.',
      schema: {
        example: {
          data: {
            id: 1,
            filename: 'contacts.csv',
            total_rows: 0,
            processed_rows: 0,
            failed_rows: 0,
            status: 'pending',
            created_at: '2026-06-03T12:00:00Z',
          },
        },
      },
    }),
    ApiResponse({ status: 422, description: 'Missing or non-CSV upload.' }),
    ApiResponse({
      status: 409,
      description:
        'An import of an identical file already exists. Retry with force=true.',
    }),
  );

export const ApiImportProgressDocs = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Status and progress of an import',
      description:
        'Progress is derived entirely from the import record. Imported ' +
        'contacts are never counted, so the figures stay stable even if ' +
        'contacts are later deleted.',
    }),
    ApiResponse({
      status: 200,
      schema: {
        example: {
          data: {
            id: 1,
            filename: 'contacts.csv',
            total_rows: 500,
            processed_rows: 320,
            failed_rows: 2,
            status: 'processing',
            progress_pct: 64,
            started_at: '2026-06-03T12:00:05Z',
            completed_at: null,
          },
        },
      },
    }),
    ApiResponse({
      status: 404,
      description:
        'No such import for this account. Returned instead of 403 so the ' +
        'endpoint cannot be used to probe for ids in other accounts.',
    }),
  );

export const ApiImportErrorsDocs = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Rejected rows, paginated',
      description:
        'One entry per offending column, with its 1-based row number.',
    }),
  );

export const ApiImportErrorsCsvDocs = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Download rejected rows as CSV',
      description:
        'Streams the rejected rows with their reasons, ready to fix and ' +
        're-upload. Batched, so a large rejection list does not load into ' +
        'memory.',
    }),
    ApiResponse({ status: 200, description: 'text/csv attachment.' }),
  );
