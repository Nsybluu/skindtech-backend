/** Shared checks and clean-up for text that goes to, or comes from, the language model. */

/** "gentle_cleanser" -> "gentle cleanser" in every string value, so the model never sees our codes. */
export function humanizeCodes<T>(value: T): T {
  if (typeof value === 'string') {
    return (/^[a-z]+(?:_[a-z]+)+$/u.test(value) ? value.replaceAll('_', ' ') : value) as T;
  }
  if (Array.isArray(value)) return value.map((item: unknown) => humanizeCodes(item)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, humanizeCodes(item as unknown)]),
    ) as T;
  }
  return value;
}

/** Removes a code that still got into an answer: "(gentle_cleanser)" goes, a bare one becomes words. */
export function removeCodes(text: string): string {
  return text
    .replace(/\s*\([a-z]+(?:_[a-z]+)+\)/gu, '')
    .replace(/\b[a-z]+(?:_[a-z]+)+\b/gu, (code) => code.replaceAll('_', ' '));
}

const UNSAFE = [
  /https?:\/\//iu,
  /\b(?:diagnos(?:e|ed|is)|prescri(?:be|bed|ption)|dosage|isotretinoin|tretinoin|adapalene|antibiotic)\b/iu,
  /(?:วินิจฉัย|ใบสั่งยา|สั่งยา|ปริมาณยา|ยาปฏิชีวนะ|ไอโซเตรทติโนอิน|เตรทติโนอิน)/u,
];

/**
 * Saying "I cannot diagnose" is what the assistant is told to do, so only that word, and only inside
 * such a refusal, is not held against it. Every other use, and every medicine word, still is.
 */
const DIAGNOSIS_REFUSALS = [
  /ไม่(?:สามารถ|อาจ|ได้)(?:ให้การ|ทำการ|ช่วย)?\s*วินิจฉัย/gu,
  /\b(?:cannot|can(?:'|’)t|can not|not able to|unable to|do not|don(?:'|’)t)\s+(?:give (?:you )?a\s+)?diagnos(?:e|is)\b/giu,
];

export function hasUnsafeText(text: string): boolean {
  const checked = DIAGNOSIS_REFUSALS.reduce((rest, refusal) => rest.replace(refusal, ' '), text);
  return UNSAFE.some((pattern) => pattern.test(checked));
}
