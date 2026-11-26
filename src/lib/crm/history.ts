// AI-13b: the values of a history row, in words. A row keeps enum names and ids (what the system
// wrote); the screen shows them through the label tables, never raw.
import type { HistoryKind } from '@/generated/prisma/client';
import { longDate } from '@/lib/read/format';

import { CHECKLIST_ITEM, CHECKLIST_STATUS, LABEL, RESPONSIVENESS, SERIOUSNESS, STAGE } from './labels';

const CONSENT: Record<string, string> = { NONE: 'belum ada', GIVEN: 'setuju dihubungi', WITHDRAWN: 'dicabut' };
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const known = (table: Record<string, string>, key: string) => (Object.hasOwn(table, key) ? table[key] : undefined);

/**
 * One from or to value of a row of this kind. `pic` names an account id (PIC rows). A value the
 * tables do not know is shown as it is, which only happens for rows older than a table.
 */
export function historyValue(kind: HistoryKind, value: string | null, pic: (id: string) => string): string {
  if (value === null) return '';
  switch (kind) {
    case 'STAGE':
      return known(STAGE, value) ?? value;
    case 'PIC':
      return pic(value);
    case 'LABEL_OVERRIDE':
      return known(LABEL, value) ?? value;
    case 'CONSENT':
      return known(CONSENT, value) ?? value;
    case 'CHECKLIST': {
      const [item = '', status = ''] = value.split(':');
      return `${known(CHECKLIST_ITEM, item) ?? item}: ${known(CHECKLIST_STATUS, status) ?? status}`;
    }
    case 'ASSESSMENT': {
      const [seriousness = '', responsiveness = ''] = value.split('/');
      return `keseriusan ${(known(SERIOUSNESS, seriousness) ?? seriousness).toLowerCase()}, respons ${(known(RESPONSIVENESS, responsiveness) ?? responsiveness).toLowerCase()}`;
    }
    case 'PROSPECTUS':
      return DAY.test(value) ? longDate(value) : value;
    default:
      return value;
  }
}
