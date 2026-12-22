-- Part of the face a spot is on. NULL when the photo did not show a whole face, and for every
-- scan made before this migration. Left and right are the sides of the PHOTO.
ALTER TABLE scan_detections
  ADD COLUMN region text,
  ADD CONSTRAINT scan_detections_region_valid
    CHECK (region IN ('forehead', 'nose', 'left_cheek', 'right_cheek', 'mouth_chin'));
