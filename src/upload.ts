// Receives uploaded pictures in memory. They only reach the disk through PictureStore.
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import { MAX_PICTURE_MB } from './pictures.js';

/** Reads the uploaded files. A file that is too big becomes a message on the form (res.locals.uploadError) instead of an error page. */
export function readUpload(field: string, max: number): RequestHandler {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PICTURE_MB * 1024 * 1024, files: max, fieldSize: 64 * 1024 } }).array(field, max);
  return (req: Request, res: Response, next: NextFunction): void => {
    upload(req, res, (e: unknown) => {
      if (e instanceof multer.MulterError) {
        res.locals.uploadError = e.code === 'LIMIT_FILE_SIZE' ? `A picture can be ${MAX_PICTURE_MB} MB at most.` : `You can add ${max === 1 ? 'one picture' : `${max} pictures`} at most.`;
        req.resume();
        return next();
      }
      return next(e);
    });
  };
}

export const uploadedFiles = (req: Request): Express.Multer.File[] => (Array.isArray(req.files) ? req.files : []);
