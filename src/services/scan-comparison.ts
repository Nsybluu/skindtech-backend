import type { AcneLesionType } from '../domain/scan.js';

export type ComparableScan = {
  detectedTypes: Array<{ type: AcneLesionType; count: number }>;
};

const TYPES: AcneLesionType[] = ['comedone', 'papule', 'pustule', 'nodule'];

const LABELS: Record<'th' | 'en', Record<AcneLesionType, string>> = {
  th: { comedone: 'สิวอุดตัน', papule: 'สิวตุ่มนูน', pustule: 'สิวหัวหนอง', nodule: 'สิวก้อนลึก' },
  en: {
    comedone: 'clogged pores (comedones)',
    papule: 'red bumps (papules)',
    pustule: 'pus-filled spots (pustules)',
    nodule: 'deep bumps (nodules)',
  },
};

function change(before: number, after: number, language: 'th' | 'en'): string {
  if (language === 'th') {
    if (before === after) return `เท่าเดิม ${after} จุด`;
    return `${after > before ? 'เพิ่มขึ้น' : 'ลดลง'}จาก ${before} เป็น ${after} จุด`;
  }
  if (before === after) return `stayed at ${after}`;
  return `went ${after > before ? 'up' : 'down'} from ${before} to ${after}`;
}

/**
 * The difference between two scans, counted here and written as a sentence, because language models
 * mix up the numbers of different scans. It compares counts only and never says "healed" or "worse".
 */
export function describeScanComparison(
  current: ComparableScan,
  previous: ComparableScan,
  language: 'th' | 'en',
): string {
  const countOf = (scan: ComparableScan, type: AcneLesionType) =>
    scan.detectedTypes.find((detected) => detected.type === type)?.count ?? 0;
  const totalOf = (scan: ComparableScan) => TYPES.reduce((sum, type) => sum + countOf(scan, type), 0);
  const parts = TYPES.filter((type) => countOf(current, type) > 0 || countOf(previous, type) > 0).map(
    (type) =>
      `${LABELS[language][type]}${language === 'th' ? '' : ' '}${change(countOf(previous, type), countOf(current, type), language)}`,
  );
  const total = change(totalOf(previous), totalOf(current), language);
  const head =
    language === 'th'
      ? `เมื่อเทียบกับสแกนก่อนหน้า จำนวนจุดรวม${total}`
      : `Compared with the scan before it, the total ${total}`;
  if (parts.length === 0) return head;
  return language === 'th' ? `${head} โดย${parts.join(' ')}` : `${head}: ${parts.join(', ')}`;
}
