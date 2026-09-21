ALTER TABLE scans
  ADD COLUMN image_width integer,
  ADD COLUMN image_height integer,
  ADD CONSTRAINT scans_image_dimensions_valid
    CHECK (
      (image_width IS NULL AND image_height IS NULL)
      OR (image_width > 0 AND image_height > 0)
    );
