export const skinTypes = ['oily', 'dry', 'combination', 'normal', 'notSure'] as const;
export const skinSensitivities = ['sensitive', 'notSensitive', 'notSure'] as const;
export const skinConcerns = [
  'acne',
  'excessOil',
  'dryness',
  'redness',
  'acneMarks',
] as const;

export type SkinType = (typeof skinTypes)[number];
export type SkinSensitivity = (typeof skinSensitivities)[number];
export type SkinConcern = (typeof skinConcerns)[number];

export type SkinProfile = {
  skinType: SkinType;
  sensitivity: SkinSensitivity;
  concerns: SkinConcern[];
  ingredientsToAvoid: string;
};
