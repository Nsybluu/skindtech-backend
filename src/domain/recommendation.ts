import type { AcneAmount, Severity } from './scan.js';

export type CareStep =
  | 'gentle_cleanser'
  | 'lightweight_moisturizer'
  | 'broad_spectrum_sunscreen'
  | 'optional_acne_care_product';

export type CareBasic = 'gentle_cleanser' | 'lightweight_moisturizer' | 'non_comedogenic_spf';

export type LocalizedRecommendationText = {
  en: string;
  th: string;
};

export type RecommendationPersonalization = {
  summary: LocalizedRecommendationText;
  tips: LocalizedRecommendationText[];
};

export type CareRecommendationContent = {
  version: 'rules-v1' | 'rules-v1+llm-v1';
  basedOn: { amount: AcneAmount; severity: Severity };
  morningSteps: CareStep[];
  eveningSteps: CareStep[];
  basics: CareBasic[];
  habits: ['avoid_picking', 'avoid_harsh_scrubs', 'clean_pillowcases_and_phone'];
  professionalHelp: {
    recommended: boolean;
    reasons: Array<'severe_pattern' | 'nodules_detected' | 'painful_worsening_or_persistent'>;
  };
  disclaimer: 'general_care_not_diagnosis';
  personalization?: RecommendationPersonalization;
};

export type CareRecommendation = {
  id: string;
  scanId: string;
  source: 'rules' | 'llm';
  content: CareRecommendationContent;
  createdAt: string;
};
