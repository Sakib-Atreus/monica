import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';

/**
 * Owns everything to do with the uploaded file on disk.
 *
 * The storage directory sits outside any static-serving root and is
 * gitignored, satisfying "store the file in a non-public location". Multer
 * creates the directory and chooses the on-disk name (see imports.module.ts);
 * this service covers what happens to the file afterwards.
 */
@Injectable()
export class ImportStorageService {
  private readonly logger = new Logger(ImportStorageService.name);

  async exists(path: string): Promise<boolean> {
    try {
      await access(path, constants.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Streams the file to compute its sha256 — never loads it into memory, so it
   * costs the same for a 10 MB upload as for a 10 KB one.
   */
  hash(path: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = createReadStream(path);

      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(hash.digest('hex')));
    });
  }

  /** Best-effort cleanup; a leftover file is not worth failing a request over. */
  async remove(path: string): Promise<void> {
    try {
      await unlink(path);
    } catch (error) {
      this.logger.warn(
        `Could not remove ${path}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}
