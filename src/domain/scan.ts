import type { SkinProfile } from './skin-profile.js';

export type AcneLesionType = 'comedone' | 'nodule' | 'papule' | 'pustule';
export type AcneCategory = 'comedonal' | 'inflammatory';
export type AcneAmount = 'none' | 'mild' | 'moderate' | 'high';
export type Severity = 'none' | 'mild' | 'moderate' | 'severe';

/** Part of the face, as told by the AI service. Left and right are the sides of the photo. */
export const FACE_REGIONS = ['forehead', 'nose', 'left_cheek', 'right_cheek', 'mouth_chin'] as const;
export type FaceRegion = (typeof FACE_REGIONS)[number];

export type NormalizedBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type AiDetection = {
  id: string;
  className: AcneLesionType;
  category: AcneCategory;
  confidence: number;
  box: NormalizedBox;
  /** Missing or null when the photo did not show a whole face. */
  region?: FaceRegion | null;
};

export type AiAnalyzeResponse = {
  modelVersion: string;
  image: { width: number; height: number };
  detections: AiDetection[];
  counts: Record<AcneLesionType, number>;
  total: number;
  inferenceMs: number;
};

export type ScanResult = {
  id: string;
  scannedAt: string;
  modelVersion: string;
  /** Immutable profile captured when this scan was submitted; null when none was saved. */
  skinProfileSnapshot: SkinProfile | null;
  image?: { width: number; height: number };
  amount: AcneAmount;
  severity: Severity;
  detectedTypes: Array<{
    type: AcneLesionType;
    count: number;
    confidence: number;
  }>;
  detectionAreas: Array<{
    id: string;
    category: AcneCategory;
    box: NormalizedBox;
    /** Left out when it is not known. */
    region?: FaceRegion;
  }>;
};
