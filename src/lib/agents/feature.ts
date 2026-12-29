// A built agent whose feature is not set up on the server cannot run: the Team page says so, with the reason, and no weekly
// target is proposed for it.
import { adsOn } from '@/lib/ads/rules';
import { assistReady } from '@/lib/assist/switches';
import { gbpConfig } from '@/lib/gbp/config';
import { leadFormConfig } from '@/lib/leads/config';
import { metaLeadsConfig } from '@/lib/leads/meta-config';
import { waConfig } from '@/lib/wa/config';
import { bookingOn } from '@/lib/wa/sales/booking';
import { sequencesOn } from '@/lib/wa/sales/sequences';

import { machineConfigured } from './machine';

/** Agents that serve people all day in fixed code: no model call, so only their own switch stops them, never the model-wide `all`. */
export const WORKFLOW_AGENTS: ReadonlySet<string> = new Set(['penerima-lead', 'tindak-lanjut', 'penjadwal', 'layanan-pelanggan']);
/** Agents that work by rules and a schedule: they need no model key, spend nothing, and have no weekly target. */
export const RULE_AGENTS: ReadonlySet<string> = new Set([...WORKFLOW_AGENTS, 'stok-depot', 'kepatuhan', 'sdm-ops']);

/** Why this agent cannot run on this server now, in words for the page; null when it can. */
export function offReason(agentId: string, env: Record<string, string | undefined> = process.env): string | null {
  switch (agentId) {
    case 'iklan':
      return adsOn() ? null : 'Fitur iklan belum dinyalakan di server.';
    case 'cs-faq':
    case 'sales-asisten':
      return assistReady(env) ? null : 'Fitur draf balasan belum dinyalakan di server.';
    case 'reputasi': {
      const gbp = gbpConfig(env);
      return gbp.ready ? null : gbp.enabled ? 'Kunci Google Bisnis di server belum lengkap.' : 'Menunggu persetujuan Google untuk membaca ulasan.';
    }
    case 'penerima-lead':
      // Any one of the three doors is enough: the web form, Meta Lead Ads, WhatsApp number 3.
      return leadFormConfig(env) || metaLeadsConfig(env).ready || waConfig(env, 'SALES').ready ? null : 'Formulir calon mitra belum disetel di server.';
    case 'tindak-lanjut':
      return sequencesOn(waConfig(env, 'SALES'), env) ? null : 'Pesan tindak lanjut otomatis belum dinyalakan di server.';
    case 'penjadwal':
      return bookingOn(env) ? null : 'Jadwal konsultasi belum dinyalakan di server.';
    case 'layanan-pelanggan':
      return waConfig(env, 'CS').ready ? null : 'WhatsApp layanan pelanggan belum dinyalakan di server.';
    case 'stok-depot':
    case 'kepatuhan':
    case 'sdm-ops':
      return machineConfigured(env) ? null : 'Akun baca web AI di hydromart belum terpasang.';
    default:
      return null;
  }
}

export const featureOff = (agentId: string): boolean => offReason(agentId) !== null;
