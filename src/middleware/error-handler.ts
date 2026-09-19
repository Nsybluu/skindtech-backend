import type { ErrorRequestHandler } from 'express';
import multer from 'multer';

import { AppError } from '../errors/app-error.js';

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      status: 'failed',
      error: {
        code: error.code,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    });
    return;
  }

  if (error instanceof multer.MulterError) {
    const statusCode = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    response.status(statusCode).json({ status: 'failed', error: { code: error.code } });
    return;
  }

  if (error instanceof SyntaxError && 'body' in error) {
    response.status(400).json({ status: 'failed', error: { code: 'INVALID_JSON' } });
    return;
  }

  console.error('Unhandled backend error:', error);
  response.status(500).json({ status: 'failed', error: { code: 'INTERNAL_ERROR' } });
};
