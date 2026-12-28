// Uploaded pictures. Each one is decoded and saved again in our own sizes, so a file
// that only pretends to be a picture never reaches the disk, and hidden data such as
// the place a photo was taken is dropped.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { DB } from './db.js';

export interface Picture { file: string; width: number; height: number }

export const MAX_PICTURES = 6;
export const MAX_PICTURE_MB = 8;
const ENDINGS = ['.webp', '-small.webp', '-share.jpg', '-emblem.webp'] as const; // full size, for cards, for link previews, emblem of a group
const NAME = /^([\w-]{22})(\.webp|-small\.webp|-share\.jpg|-emblem\.webp)$/;

export class BadPicture extends Error {}

export class PictureStore {
  readonly dir: string;
  constructor(dataDir: string) {
    this.dir = join(dataDir, 'pictures');
    mkdirSync(this.dir, { recursive: true });
  }

  async save(data: Buffer): Promise<Picture> {
    const file = randomBytes(16).toString('base64url');
    try {
      const image = sharp(data, { limitInputPixels: 50_000_000 });
      const { format } = await image.metadata();
      if (!format || !['jpeg', 'png', 'webp', 'gif'].includes(format)) throw new BadPicture();
      image.rotate(); // follow the direction the camera noted
      const full = await image.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(this.path(file, '.webp'));
      if (full.width < 200 || full.height < 150) throw new BadPicture('The picture is too small. Use at least 200 by 150 pixels.');
      await image.clone().resize({ width: 640, withoutEnlargement: true }).webp({ quality: 78 }).toFile(this.path(file, '-small.webp'));
      await image.clone().resize({ width: 1200, height: 630, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#0c0f24' }).jpeg({ quality: 82 }).toFile(this.path(file, '-share.jpg'));
      return { file, width: full.width, height: full.height };
    } catch (e) {
      this.remove([file]);
      if (e instanceof BadPicture && e.message) throw e;
      throw new BadPicture('This file could not be read. Use a JPG, PNG, WebP or GIF picture.');
    }
  }

  /** Saves the emblem of a group as a small square. */
  async saveEmblem(data: Buffer): Promise<string> {
    const file = randomBytes(16).toString('base64url');
    try {
      const image = sharp(data, { limitInputPixels: 50_000_000 });
      const { format, width = 0, height = 0 } = await image.metadata();
      if (!format || !['jpeg', 'png', 'webp', 'gif'].includes(format)) throw new BadPicture();
      if (width < 64 || height < 64) throw new BadPicture('The emblem is too small. Use at least 64 by 64 pixels.');
      await image.rotate().resize({ width: 192, height: 192, fit: 'cover' }).webp({ quality: 85 }).toFile(this.path(file, '-emblem.webp'));
      return file;
    } catch (e) {
      this.remove([file]);
      if (e instanceof BadPicture && e.message) throw e;
      throw new BadPicture('This file could not be read. Use a JPG, PNG, WebP or GIF picture.');
    }
  }

  /** Splits a requested name into the stored file and its full path, or null if it is not one of ours. */
  parse(name: string): { file: string; path: string } | null {
    const match = NAME.exec(name);
    return match ? { file: match[1]!, path: join(this.dir, name) } : null;
  }

  remove(files: string[]): void {
    for (const file of files) for (const ending of ENDINGS) rmSync(this.path(file, ending), { force: true });
  }

  /** Deletes old drafts, and files that no game, draft or group uses any more. */
  cleanUp(db: DB, now = Date.now()): void {
    db.prepare('DELETE FROM drafts WHERE expires_at <= ?').run(new Date(now).toISOString());
    const used = new Set(db.prepare(`SELECT file FROM screenshots
      UNION SELECT emblem FROM group_requests WHERE emblem IS NOT NULL
      UNION SELECT emblem FROM social_groups WHERE emblem IS NOT NULL
      UNION SELECT json_extract(p.value, '$.file') FROM drafts, json_each(drafts.pictures) p`).pluck().all() as string[]);
    for (const name of readdirSync(this.dir)) {
      const file = this.parse(name)?.file;
      // Leave fresh files alone: they may belong to a form that is being handled right now.
      if (file && !used.has(file) && now - statSync(join(this.dir, name)).mtimeMs > 3_600_000) rmSync(join(this.dir, name));
    }
  }

  private path(file: string, ending: string): string { return join(this.dir, file + ending); }
}
