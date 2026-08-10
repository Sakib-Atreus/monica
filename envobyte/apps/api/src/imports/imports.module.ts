import { BullModule } from '@nestjs/bullmq';
import { Module, UnprocessableEntityException } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { diskStorage } from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { extname } from 'node:path';

import { appConfig } from '../config/configuration';
import { ContactsModule } from '../contacts/contacts.module';
import { UsersModule } from '../users/users.module';
import { Vault } from '../vaults/entities/vault.entity';
import { ImportError } from './entities/import-error.entity';
import { ImportJob } from './entities/import-job.entity';
import { IMPORT_QUEUE } from './import.constants';
import { ImportErrorsExporter } from './import-errors.exporter';
import { ImportProcessor } from './import.processor';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { ImportStorageService } from './storage/import-storage.service';

/**
 * Browsers are inconsistent about the mimetype they attach to a .csv file, so
 * the extension is authoritative and the mimetype only has to be plausible.
 * Rejecting on mimetype alone turns away legitimate uploads from Excel and
 * from clients that send application/octet-stream.
 */
const ALLOWED_MIME_TYPES = new Set([
  'text/csv',
  'text/plain',
  'application/csv',
  'application/vnd.ms-excel',
  'application/octet-stream',
]);

@Module({
  imports: [
    TypeOrmModule.forFeature([ImportJob, ImportError, Vault]),
    ContactsModule,
    UsersModule,
    BullModule.registerQueue({ name: IMPORT_QUEUE }),
    MulterModule.registerAsync({
      useFactory: () => {
        const config = appConfig();
        mkdirSync(config.imports.storagePath, { recursive: true });

        return {
          storage: diskStorage({
            destination: config.imports.storagePath,
            // Never trust the client's filename on disk. The original is kept
            // in the `filename` column for display only.
            filename: (_req, _file, callback) =>
              callback(null, `${randomUUID()}.csv`),
          }),
          limits: { fileSize: config.imports.maxFileSizeBytes, files: 1 },
          // Runs before anything is written, so a rejected upload never
          // touches the disk.
          fileFilter: (_req, file, callback) => {
            const hasCsvExtension =
              extname(file.originalname).toLowerCase() === '.csv';

            if (!hasCsvExtension || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
              callback(
                new UnprocessableEntityException({
                  message: 'Only CSV files can be imported',
                  errors: {
                    file: [
                      `"${file.originalname}" is not a CSV file (received mimetype ${file.mimetype})`,
                    ],
                  },
                }),
                false,
              );
              return;
            }

            callback(null, true);
          },
        };
      },
    }),
  ],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    ImportProcessor,
    ImportStorageService,
    ImportErrorsExporter,
  ],
  exports: [ImportsService, ImportStorageService],
})
export class ImportsModule {}
