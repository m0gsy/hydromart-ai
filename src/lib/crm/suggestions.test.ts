import { describe, expect, it } from 'vitest';

import { assignPicWords, fillPic, leastLoaded, PIC_UNKNOWN, sendAgreementWords } from './suggestions';

const A = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const B = '4f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b91';

describe('the PIC with the lightest load', () => {
  it('takes the fewest open calon mitra, and on a tie the smaller id', () => {
    expect(leastLoaded([{ id: B, load: 6 }, { id: A, load: 4 }])?.id).toBe(A);
    expect(leastLoaded([{ id: B, load: 4 }, { id: A, load: 4 }])?.id).toBe(A);
    expect(leastLoaded([])).toBeNull();
  });

  it('does not reorder what it was given', () => {
    const people = [{ id: B, load: 1 }, { id: A, load: 1 }];
    leastLoaded(people);
    expect(people[0]?.id).toBe(B);
  });
});

describe('the words of the two rules', () => {
  it('writes the assignment without a name, and the card puts the name of the viewer list in, never an id', () => {
    const stored = assignPicWords(185, 4);
    expect(stored.text + stored.basis).not.toMatch(/[0-9a-f]{8}-|Dimas/);
    expect(fillPic(stored, 'Dimas')).toEqual({ text: 'Tugaskan ke Dimas (beban paling kecil)', basis: 'Lewat SLA kontak pertama 3 jam; beban Dimas: 4 lead' });
    expect(fillPic(stored, null).text).toBe(`Tugaskan ke ${PIC_UNKNOWN} (beban paling kecil)`);
    expect(fillPic(stored, null).basis).toContain(`beban ${PIC_UNKNOWN}: 4 lead`);
  });

  it('suggests the agreement draft from the day the 14 days are over, with the survey verified', () => {
    expect(sendAgreementWords('2026-11-04', '2026-11-16', '2026-11-18')).toEqual({
      text: 'Kirim draf perjanjian',
      basis: 'Masa 14 hari selesai 18 Nov; survei lokasi terverifikasi 16 Nov',
    });
    expect(sendAgreementWords('2026-11-04', '2026-11-16', '2026-11-20')).not.toBeNull();
  });

  it('waits one day short of the 14, and for the survey', () => {
    expect(sendAgreementWords('2026-11-05', '2026-11-16', '2026-11-18')).toBeNull();
    expect(sendAgreementWords('2026-11-04', null, '2026-11-18')).toBeNull();
    expect(sendAgreementWords(null, '2026-11-16', '2026-11-18')).toBeNull();
  });
});
