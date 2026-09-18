import type { ErrorRequestHandler } from 'express';
import multer from 'multer';

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof multer.MulterError) {
    const statusCode = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    response.status(statusCode).json({ status: 'failed', error: { code: error.code } });
    return;
  }

  console.error('Unhandled backend error:', error);
  response.status(500).json({ status: 'failed', error: { code: 'INTERNAL_ERROR' } });
};
