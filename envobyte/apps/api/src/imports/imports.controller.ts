import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RawResponse } from '../common/decorators/raw-response.decorator';
import { User } from '../users/entities/user.entity';
import { CreateImportDto } from './dto/create-import.dto';
import { ImportErrorsExporter } from './import-errors.exporter';
import {
  ApiCreateImportDocs,
  ApiImportErrorsCsvDocs,
  ApiImportErrorsDocs,
  ApiImportProgressDocs,
} from './imports.api-docs';
import { ImportsService } from './imports.service';
import {
  serializeCreatedImport,
  serializeImportError,
  serializeImportProgress,
} from './serializers/import-job.serializer';

/**
 * Thin by design, in Monica's style: build a payload, call a service, return a
 * serialised resource. No CSV is read here — the request finishes long before
 * the first row is parsed.
 */
@ApiTags('Imports')
@ApiBearerAuth('bearer')
@Controller('import')
@UseGuards(JwtAuthGuard)
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly exporter: ImportErrorsExporter,
  ) {}

  @Post()
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file'))
  @ApiCreateImportDocs()
  async store(
    @CurrentUser() user: User,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: CreateImportDto,
  ) {
    if (!file) {
      throw new UnprocessableEntityException({
        message: 'A CSV file is required',
        errors: {
          file: ['A CSV file must be uploaded in the "file" field'],
        },
      });
    }

    const record = await this.imports.createFromUpload(user, file, {
      vaultId: dto.vault_id,
      force: dto.force === 'true',
    });

    return serializeCreatedImport(record);
  }

  @Get(':id')
  @ApiImportProgressDocs()
  async show(
    @CurrentUser() user: User,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const record = await this.imports.findForUser(user, id);
    return serializeImportProgress(record);
  }

  @Get(':id/errors')
  @ApiImportErrorsDocs()
  async errors(
    @CurrentUser() user: User,
    @Param('id', ParseIntPipe) id: number,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    const { items, total } = await this.imports.listErrors(
      user,
      id,
      Math.min(limit, 200),
      offset,
    );

    return { total, items: items.map(serializeImportError) };
  }

  /**
   * Rejected rows as a CSV the user can fix and re-upload (bonus feature).
   *
   * Streamed in batches rather than materialised, so an import that rejected
   * 100k rows downloads without a memory spike.
   */
  @Get(':id/errors.csv')
  @RawResponse()
  @ApiImportErrorsCsvDocs()
  async downloadErrors(
    @CurrentUser() user: User,
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const record = await this.imports.findForUser(user, id);

    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="import-${record.id}-rejected-rows.csv"`,
    );

    return new StreamableFile(this.exporter.stream(record.id));
  }
}
