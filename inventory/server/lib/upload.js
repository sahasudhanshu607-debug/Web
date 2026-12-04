'use strict';

const multer = require('multer');
const config = require('../config');
const { HttpError } = require('./validate');

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.MAX_PHOTO_BYTES,
    files: config.MAX_PHOTOS_PER_PRODUCT,
    fields: 30,
  },
  fileFilter(_req, file, cb) {
    if (!ALLOWED.has(file.mimetype)) {
      cb(new HttpError(400, `"${file.originalname}" is not a supported image. Use JPG, PNG, WEBP, GIF or AVIF.`));
      return;
    }
    cb(null, true);
  },
});

const photoUpload = upload.array('photos', config.MAX_PHOTOS_PER_PRODUCT);

function handleUpload(req, res, next) {
  photoUpload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message =
        error.code === 'LIMIT_FILE_SIZE'
          ? `Each photo must be smaller than ${Math.round(config.MAX_PHOTO_BYTES / 1024 / 1024)} MB.`
          : error.code === 'LIMIT_FILE_COUNT'
            ? `You can upload up to ${config.MAX_PHOTOS_PER_PRODUCT} photos at a time.`
            : `Upload failed: ${error.message}`;
      return res.status(400).json({ error: message, code: 'upload_error' });
    }
    const status = error.status || 400;
    return res.status(status).json({ error: error.message, code: error.code || 'upload_error' });
  });
}

module.exports = { handleUpload };
