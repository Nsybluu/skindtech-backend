ALTER TABLE user_consents
  ADD COLUMN source varchar(30) NOT NULL DEFAULT 'system';

UPDATE user_consents
SET policy_version = 'v1'
WHERE policy_version IS NULL;

ALTER TABLE user_consents
  ALTER COLUMN policy_version SET DEFAULT 'v1',
  ALTER COLUMN policy_version SET NOT NULL,
  ADD CONSTRAINT user_consents_type_not_blank
    CHECK (btrim(consent_type) <> ''),
  ADD CONSTRAINT user_consents_policy_version_not_blank
    CHECK (btrim(policy_version) <> ''),
  ADD CONSTRAINT user_consents_source_not_blank
    CHECK (btrim(source) <> '');

CREATE INDEX idx_user_consents_latest
  ON user_consents (user_id, consent_type, created_at DESC, id DESC);

ALTER TABLE scans
  ADD CONSTRAINT scans_status_valid
    CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  ADD CONSTRAINT scans_acne_count_nonnegative
    CHECK (acne_count IS NULL OR acne_count >= 0),
  ADD CONSTRAINT scans_amount_level_valid
    CHECK (amount_level IS NULL OR amount_level IN ('none', 'mild', 'moderate', 'high')),
  ADD CONSTRAINT scans_severity_valid
    CHECK (severity IS NULL OR severity IN ('none', 'mild', 'moderate', 'severe'));

ALTER TABLE scan_detections
  ADD CONSTRAINT scan_detections_acne_type_valid
    CHECK (acne_type IN ('comedone', 'nodule', 'papule', 'pustule')),
  ADD CONSTRAINT scan_detections_confidence_valid
    CHECK (confidence >= 0 AND confidence <= 1),
  ADD CONSTRAINT scan_detections_box_valid
    CHECK (
      x >= 0 AND x <= 1
      AND y >= 0 AND y <= 1
      AND width > 0 AND width <= 1
      AND height > 0 AND height <= 1
    );

ALTER TABLE scan_images
  ADD COLUMN consent_id uuid REFERENCES user_consents(id) ON DELETE CASCADE,
  ADD COLUMN retention_purpose varchar(30) NOT NULL DEFAULT 'scan_history',
  ADD COLUMN file_size_bytes bigint,
  ADD COLUMN file_hash varchar(64),
  ADD COLUMN exif_removed_at timestamptz,
  ADD COLUMN training_status varchar(30) NOT NULL DEFAULT 'not_eligible',
  ADD COLUMN labeling_status varchar(30) NOT NULL DEFAULT 'unlabeled',
  ADD COLUMN dataset_split varchar(20),
  ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT scan_images_retention_purpose_valid
    CHECK (retention_purpose IN ('scan_history', 'ai_training')),
  ADD CONSTRAINT scan_images_training_status_valid
    CHECK (training_status IN ('not_eligible', 'pending_review', 'approved', 'rejected', 'used')),
  ADD CONSTRAINT scan_images_labeling_status_valid
    CHECK (labeling_status IN ('unlabeled', 'in_review', 'labeled', 'rejected')),
  ADD CONSTRAINT scan_images_dataset_split_valid
    CHECK (dataset_split IS NULL OR dataset_split IN ('train', 'validation', 'test')),
  ADD CONSTRAINT scan_images_file_size_valid
    CHECK (file_size_bytes IS NULL OR file_size_bytes > 0),
  ADD CONSTRAINT scan_images_dimensions_valid
    CHECK ((width IS NULL OR width > 0) AND (height IS NULL OR height > 0)),
  ADD CONSTRAINT scan_images_file_hash_valid
    CHECK (file_hash IS NULL OR file_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT scan_images_training_requires_consent
    CHECK (retention_purpose <> 'ai_training' OR consent_id IS NOT NULL),
  ADD CONSTRAINT scan_images_nontraining_status_valid
    CHECK (retention_purpose = 'ai_training' OR training_status = 'not_eligible');

CREATE INDEX idx_scan_images_scan ON scan_images (scan_id);
CREATE INDEX idx_scan_images_consent ON scan_images (consent_id) WHERE consent_id IS NOT NULL;
CREATE UNIQUE INDEX uq_scan_images_storage_key ON scan_images (storage_key);
CREATE INDEX idx_scan_images_file_hash
  ON scan_images (file_hash)
  WHERE file_hash IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX idx_scan_images_training_queue
  ON scan_images (training_status, labeling_status, created_at)
  WHERE retention_purpose = 'ai_training' AND deleted_at IS NULL;
