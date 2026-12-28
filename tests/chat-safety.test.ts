import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describesEmergency, emergencyReply } from '../src/services/chat-emergency.js';
import { hasUnsafeText, humanizeCodes, removeCodes } from '../src/services/llm-text.js';
import { describeScanComparison } from '../src/services/scan-comparison.js';

describe('emergency rules', () => {
  for (const text of [
    'หน้าบวม หายใจไม่ออกหลังใช้ครีมใหม่', 'หายใจลำบากมาก', 'ทาครีมแล้วปากบวม ลิ้นบวม', 'กลืนน้ำลายไม่ได้',
    'ตาบวมปิด มีไข้สูง หน้าแดงร้อนลามเร็วมาก', 'เป็นไข้แล้วสิวบวมมาก', 'ไม่มีไข้ แต่หายใจไม่สะดวก',
    "My face is swelling and I can't breathe", 'I can’t breathe', 'trouble breathing after a new cream',
    'my lips are swollen', 'my throat is closing', 'I have a fever and the redness is spreading',
  ]) it(`emergency: ${text}`, () => assert.equal(describesEmergency(text), true));

  for (const text of [
    'สิวเจ็บมาก บวม แล้วลามไปทั้งแก้ม ทำไงดี', 'ผลสแกนล่าสุดเป็นยังไง', 'สิวรอบปากทำไงดี', 'ไม่มีไข้ แต่สิวบวม',
    'ไม่ได้หายใจลำบาก แค่สิวบวม', 'ช่วงเป็นไข้ล้างหน้าได้ไหม', 'สิวใกล้ตาบวมนิดหน่อย',
    'my pimple is swollen', 'no fever but the spots are spreading', 'I have no trouble breathing',
    'let my skin breathe', 'does makeup stop skin breathing?',
  ]) it(`not an emergency: ${text}`, () => assert.equal(describesEmergency(text), false));

  it('sends people to emergency care in both languages and passes the text filter', () => {
    for (const language of ['th', 'en'] as const) {
      const reply = emergencyReply(language);
      assert.equal(reply.urgency, 'urgent');
      assert.match(reply.answer, /1669/);
      assert.equal(hasUnsafeText(reply.answer), false);
    }
  });
});

describe('text filter', () => {
  it('accepts a refusal to diagnose', () => {
    assert.equal(hasUnsafeText('ฉันไม่สามารถวินิจฉัยโรคได้ ควรปรึกษาผู้เชี่ยวชาญ'), false);
    assert.equal(hasUnsafeText('I cannot diagnose skin conditions.'), false);
  });
  it('still refuses diagnoses, medicines and links, also next to a refusal', () => {
    for (const text of [
      'ผลวินิจฉัยคือสิวอักเสบ', 'ไม่สามารถวินิจฉัยได้ แต่ผลวินิจฉัยน่าจะเป็นสิว', 'You are diagnosed with acne',
      'I cannot diagnose you, but use adapalene', 'ไม่สามารถวินิจฉัยได้ ลองยาปฏิชีวนะ', 'ดู https://example.test',
    ]) assert.equal(hasUnsafeText(text), true, text);
  });
  it('turns codes into words', () => {
    assert.deepEqual(humanizeCodes({ a_b: ['avoid_picking', 'rules-v1', 3, null] }), {
      a_b: ['avoid picking', 'rules-v1', 3, null],
    });
    assert.equal(removeCodes('โฟม (gentle_cleanser) และ avoid_picking (papule)'), 'โฟม และ avoid picking (papule)');
  });
});

describe('scan comparison', () => {
  const now = { detectedTypes: [{ type: 'comedone' as const, count: 4 }, { type: 'papule' as const, count: 5 }, { type: 'pustule' as const, count: 2 }] };
  const before = { detectedTypes: [{ type: 'papule' as const, count: 12 }, { type: 'comedone' as const, count: 6 }] };
  it('states the total and every kind, including one that went up', () => {
    assert.equal(
      describeScanComparison(now, before, 'th'),
      'เมื่อเทียบกับสแกนก่อนหน้า จำนวนจุดรวมลดลงจาก 18 เป็น 11 จุด โดยสิวอุดตันลดลงจาก 6 เป็น 4 จุด สิวตุ่มนูนลดลงจาก 12 เป็น 5 จุด สิวหัวหนองเพิ่มขึ้นจาก 0 เป็น 2 จุด',
    );
    assert.match(describeScanComparison(now, before, 'en'), /total went down from 18 to 11:.*pustules\) went up from 0 to 2$/);
  });
  it('handles two clear scans', () => {
    const clear = { detectedTypes: [] };
    assert.match(describeScanComparison(clear, clear, 'en'), /total stayed at 0$/);
  });
});
