import type { AcneAmount, Severity } from './scan.js';

export type CareStep =
  | 'gentle_cleanser'
  | 'lightweight_moisturizer'
  | 'broad_spectrum_sunscreen'
  | 'optional_acne_care_product';

export type CareBasic = 'gentle_cleanser' | 'lightweight_moisturizer' | 'non_comedogenic_spf';

/** Extra general-care tips chosen from the Skin Profile. The app owns the wording. */
export type ProfileTip =
  | 'oily_light_moisturizer'
  | 'dry_richer_moisturizer'
  | 'combination_adjust_by_area'
  | 'normal_keep_simple'
  | 'unsure_start_simple'
  | 'sensitive_one_new_product'
  | 'excess_oil_no_overwashing'
  | 'dryness_moisturize_after_washing'
  | 'redness_avoid_irritation'
  | 'acne_marks_daily_sunscreen'
  | 'check_avoided_ingredients';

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
  /** Absent when the scan has no Skin Profile, and on recommendations stored before 2026-12-22. */
  profileTips?: ProfileTip[];
  personalization?: RecommendationPersonalization;
};

export type CareRecommendation = {
  id: string;
  scanId: string;
  source: 'rules' | 'llm';
  content: CareRecommendationContent;
  createdAt: string;
};
