import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WeeklyNumbers } from '@/lib/crm/weekly';
import { ReportView } from './report-view';

const PIC = '00000000-0000-4000-8000-000000000001';
const n: WeeklyNumbers = {
  weekStart: '2026-11-23',
  weekEnd: '2026-11-29',
  newLeads: 7,
  newBySource: { FORM_WARALABA: 7 },
  moves: { consultation: 2, presentation: 1, won: 0, lost: 1 },
  open: { NEW: 3, CONSULTATION: 2 },
  followUps: { overdue: 4, openWithout: 1 },
  labels: { HOT: 2 },
  byPic: [{ pic: PIC, count: 5 }],
  cost: { totalIdr: null, perLeadIdr: null },
  trend: [2, 3, 4, 7].map((leads, i) => ({ weekStart: ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'][i]!, leads, costIdr: null })),
  quality: { withSource: 100, withPic: 100, withFollowUp: 100, complete: 100 },
};

describe('the weekly Sales report view', () => {
  it('shows the stored sentence, the counts and the PIC the way the summary does, and never 0 for a missing cost', () => {
    const html = renderToStaticMarkup(<ReportView numbers={n} narrative="Pekan yang baru selesai: 7 calon mitra baru." source="TEMPLATE" me={PIC} />);
    expect(html).toContain('Pekan yang baru selesai: 7 calon mitra baru.');
    expect(html).toContain('Catatan baku');
    expect(html).toContain('Anda');
    expect(html).toContain('belum diisi');
    expect(html).toContain('belum bisa dihitung');
    expect(html).toContain('Panas 2, hangat 0, dingin 0.');
    expect(html).not.toContain('Rp0');
  });

  it('says who wrote the sentence when the LLM did', () => {
    expect(renderToStaticMarkup(<ReportView numbers={n} narrative="x" source="LLM" />)).toContain('ditulis AI');
  });
});
