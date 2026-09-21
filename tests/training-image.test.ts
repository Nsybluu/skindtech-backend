import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import sharp from 'sharp';

import { sanitizeTrainingImage } from '../src/services/training-image.service.js';

describe('training image sanitization', () => {
  it('applies orientation and strips EXIF metadata', async () => {
    const source = await sharp({
      create: { width: 20, height: 10, channels: 3, background: '#808080' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const sourceMetadata = await sharp(source).metadata();
    assert.ok(sourceMetadata.exif);

    const sanitized = await sanitizeTrainingImage(source, 'image/jpeg');
    const metadata = await sharp(sanitized.bytes).metadata();
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.orientation, undefined);
    assert.equal(sanitized.width, 10);
    assert.equal(sanitized.height, 20);
  });
});
