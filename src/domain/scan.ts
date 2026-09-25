import type { SkinProfile } from './skin-profile.js';

export type AcneLesionType = 'comedone' | 'nodule' | 'papule' | 'pustule';
export type AcneCategory = 'comedonal' | 'inflammatory';
export type AcneAmount = 'none' | 'mild' | 'moderate' | 'high';
export type Severity = 'none' | 'mild' | 'moderate' | 'severe';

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
  }>;
};
