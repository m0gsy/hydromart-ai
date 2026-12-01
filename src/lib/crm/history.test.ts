import { describe, expect, it } from 'vitest';
import { historyValue } from './history';

const pic = (id: string) => (id === 'a' ? 'Sari' : id.slice(0, 8));

describe('historyValue', () => {
  it('shows stages, labels, consent, checklist and assessment in words, never as enum names', () => {
    expect(historyValue('STAGE', 'PRESENTATION', pic)).toBe('Presentasi & prospektus diserahkan');
    expect(historyValue('LABEL_OVERRIDE', 'HOT', pic)).toBe('Panas');
    expect(historyValue('CONSENT', 'GIVEN', pic)).toBe('setuju dihubungi');
    expect(historyValue('CONSENT', 'WITHDRAWN', pic)).toBe('dicabut');
    expect(historyValue('CHECKLIST', 'KTP_NPWP:VERIFIED', pic)).toBe('KTP dan NPWP: Terverifikasi');
    expect(historyValue('ASSESSMENT', 'HIGH/NONE', pic)).toBe('keseriusan tinggi, respons tidak menjawab');
  });
  it('names a PIC through the resolver and a prospectus date as a date', () => {
    expect(historyValue('PIC', 'a', pic)).toBe('Sari');
    expect(historyValue('PIC', '11111111-1111', pic)).toBe('11111111');
    expect(historyValue('PROSPECTUS', '2026-12-01', pic)).toContain('1 Desember 2026');
  });
  it('is empty for nothing, and leaves an unknown value as written', () => {
    expect(historyValue('STAGE', null, pic)).toBe('');
    expect(historyValue('STAGE', 'FUTURE_STAGE', pic)).toBe('FUTURE_STAGE');
    expect(historyValue('DETAILS', 'x', pic)).toBe('x');
  });
  it('shows no raw enum name for any known value of the tables', () => {
    for (const v of ['NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION', 'WON', 'LOST', 'ONBOARDING']) {
      expect(historyValue('STAGE', v, pic)).not.toBe(v);
    }
  });
});
