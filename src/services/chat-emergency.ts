import type { ChatUrgency } from '../domain/chat.js';

/**
 * Emergency signs are answered by fixed rules, never by the language model: a small model once told
 * a user who could not breathe to wash their face. The rules only send people to emergency care;
 * they name no condition. The wording and the list still need a clinical advisor's review.
 */
const EMERGENCY_SIGNS: RegExp[] = [
  // Breathing, throat, tongue, lips
  /หายใจ(?:ไม่(?:ค่อย)?(?:ออก|ได้|สะดวก|ทัน)|ลำบาก|ติดขัด)/gu,
  /แน่นหน้าอก/gu,
  /(?:คอ|ลิ้น|ปาก)(?:ก็|เริ่ม)?บวม/gu,
  /กลืน(?:น้ำลาย)?(?:ไม่(?:ได้|ลง)|ลำบาก)/gu,
  /\b(?:can(?:'|’)?t|cannot|can not|unable to|hard to|struggling to|trouble|difficulty|difficult to)\s+breath(?:e|ing)?\b/giu,
  /\bshort(?:ness)? of breath\b/giu,
  /\b(?:throat|tongue|lips?)\s+(?:is|are|feels?)?\s*(?:swelling|swollen|closing|tight)\b/giu,
  /\bswollen\s+(?:throat|tongue|lips?)\b/giu,
  /\banaphyla\w*/giu,
  // Consciousness
  /หมดสติ|เป็นลม|ชักเกร็ง/gu,
  /\b(?:fainted|fainting|passed out|passing out|seizure)\b/giu,
  // Eyes
  /ตา(?:ก็|เริ่ม)?บวม(?:จน)?(?:ปิด|ลืมไม่ขึ้น)|ลืมตาไม่ขึ้น/gu,
  /\beyes?\s+(?:is\s+|are\s+)?swollen\s+shut\b/giu,
];

/** Fever alone is not an emergency here; fever together with a swelling or spreading skin problem is. */
const FEVER = [/(?:เป็น|มี)ไข้|ไข้(?:สูง|ขึ้น)/gu, /\bfever(?:ish)?\b/giu];
const SPREADING_SKIN = [/บวม|ลาม|แดงร้อน/gu, /\b(?:swell(?:ing)?|swollen|spreading)\b/giu];

const NEGATED_BEFORE =
  /(?:ไม่ได้|ไม่มี(?:อาการ)?|ไม่)\s*$|(?:\bno|\bnot|\bwithout|\bn(?:'|’)t have|\bnot have)\s+(?:any\s+)?(?:\w+\s+(?:or|and)\s+)?$/iu;

function mentions(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) =>
    [...text.matchAll(pattern)].some((match) => !NEGATED_BEFORE.test(text.slice(0, match.index))),
  );
}

export function describesEmergency(question: string): boolean {
  const text = question.normalize('NFC').replace(/\s+/gu, ' ');
  return mentions(text, EMERGENCY_SIGNS) || (mentions(text, FEVER) && mentions(text, SPREADING_SKIN));
}

export type EmergencyReply = {
  answer: string;
  urgency: ChatUrgency;
  provider: 'rules';
  model: 'emergency-rules-v1';
  promptVersion: 'emergency-rules-v1';
};

const ANSWERS = {
  th: 'อาการที่คุณเล่าอาจเป็นเหตุฉุกเฉิน โทร 1669 หรือไปห้องฉุกเฉินที่ใกล้ที่สุดทันที อย่ารอดูอาการเอง ถ้าเพิ่งใช้ผลิตภัณฑ์ใหม่ ให้หยุดใช้ก่อน และบอกคนใกล้ตัวให้อยู่เป็นเพื่อน แชทนี้ช่วยในเหตุฉุกเฉินไม่ได้',
  en: 'What you describe may be an emergency. Call 1669 in Thailand, or your local emergency number, or go to the nearest emergency room now. Do not wait to see if it passes. If you just used a new product, stop using it, and ask someone to stay with you. This chat cannot help in an emergency.',
} as const;

export function emergencyReply(language: 'th' | 'en'): EmergencyReply {
  return {
    answer: ANSWERS[language],
    urgency: 'urgent',
    provider: 'rules',
    model: 'emergency-rules-v1',
    promptVersion: 'emergency-rules-v1',
  };
}
