import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface StoredObject {
  driver: 'local';
  key: string;
  sizeBytes: number;
  checksumSha256: string;
}

/**
 * Files live on disk under STORAGE_DIR, one directory per organization, named by a random
 * id so the path never carries the original filename. The database keeps the metadata and
 * the checksum. This is the local driver; an object-storage driver replaces it behind the
 * same three methods without touching the ticket code.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly root: string;

  constructor(config: ConfigService) {
    this.root = resolve(config.get<string>('STORAGE_DIR') ?? join(process.cwd(), 'storage'));
    this.logger.log(`File storage root: ${this.root}`);
  }

  async put(organizationId: string, body: Buffer, extension: string): Promise<StoredObject> {
    const key = `${organizationId}/${randomUUID()}${extension}`;
    const target = join(this.root, key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
    return {
      driver: 'local',
      key,
      sizeBytes: body.byteLength,
      checksumSha256: createHash('sha256').update(body).digest('hex')
    };
  }

  async get(key: string): Promise<Buffer> {
    return readFile(join(this.root, key));
  }
}
