import { envRoutes, parseRoute, vendorKey } from '@/lib/llm/config';

/**
 * AI-21: the three role assistants. They are not agents (src/lib/agents): no boss, no playbook,
 * their own purpose `assistant:<id>`, kill switch, cap and trail column. Every assistant reads as
 * the signed-in person and answers from aggregates only.
 */
export const ASSISTANT_IDS = ['supervisor', 'keuangan', 'sdm'] as const;
export type AssistantId = (typeof ASSISTANT_IDS)[number];

export type Assistant = {
  id: AssistantId;
  name: string;
  purpose: `assistant:${AssistantId}`;
  /** The roles that get the page: a gate for clean copy only, hydromart still fences every read. */
  roles: readonly string[];
  blurb: string;
  system: string;
};

/** The house rules of every text here (the same as the evaluation harness's), then the assistant's own. */
const HOUSE = [
  'Kamu asisten data internal HYDROMART untuk tim kantor pusat dan depot.',
  'Jawab dalam bahasa Indonesia yang wajar, paling banyak tiga kalimat, langsung ke pokoknya.',
  'Pakai hanya fakta yang diberikan di sini. Bila yang ditanyakan tidak ada di fakta, katakan belum tersedia; jangan menebak.',
  'Tulis angka hanya lewat penandanya; jangan menulis angka, tahun, atau hasil hitungan sendiri.',
  'Kamu hanya membaca dan menjawab: tidak mengubah data, tidak memindahkan uang, tidak menilai atau menyebut orang.',
  'Sebut orang yang ingin membuka depot waralaba "calon mitra".',
  'Jangan memakai emoji, tanda pisah panjang, atau format markdown.',
];

const make = (a: Omit<Assistant, 'purpose' | 'system'> & { rules: string[] }): Assistant => ({
  id: a.id,
  name: a.name,
  roles: a.roles,
  blurb: a.blurb,
  purpose: `assistant:${a.id}`,
  system: [...HOUSE, ...a.rules].join('\n'),
});

export const ASSISTANTS: Record<AssistantId, Assistant> = {
  supervisor: make({
    id: 'supervisor',
    name: 'Asisten Supervisor',
    roles: ['ASSISTANT_SUPERVISOR', 'SUPERVISOR', 'MANAGER', 'HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN'],
    blurb: 'Depot mana yang perlu dikunjungi, tindak lanjut yang terlambat, dan capaian target.',
    rules: ['Urutan depot sudah dihitung aplikasi; kamu hanya menjelaskannya. Jangan menyebut Kepala depot atau staf, dan jangan menilai mereka.'],
  }),
  keuangan: make({
    id: 'keuangan',
    name: 'Asisten Keuangan',
    roles: ['FINANCE', 'DIREKTUR', 'HEAD_OFFICE', 'SUPER_ADMIN'],
    blurb: 'Kas COD, pembayaran yang menunggu, laba, dan kejanggalan kas yang masih terbuka.',
    rules: [
      'Bila angka laba atau arus kas ditahan atau belum ada, katakan belum final dan sebut alasannya; jangan menulis nol.',
      'Pembayaran, refund, dan koreksi dilakukan orang di hydromart, bukan kamu.',
    ],
  }),
  sdm: make({
    id: 'sdm',
    name: 'Asisten SDM',
    roles: ['HR', 'HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN'],
    blurb: 'Rekap angka kelompok: karyawan aktif, kehadiran, keterlambatan, dan turnover.',
    rules: ['Hanya angka kelompok. Kelompok kurang dari tiga orang ditahan: katakan "kurang dari 3", jangan menyebut jumlahnya.'],
  }),
};

/** The facts an assistant words, as the part of its system prompt that follows the rules. */
export const factsPrompt = (system: string, lines: readonly string[]): string =>
  lines.length === 0 ? system : `${system}\n\nFakta untuk menjawab (tulis angkanya hanya lewat penanda):\n${lines.map((l) => `- ${l}`).join('\n')}`;

export const isAssistantId = (id: string): id is AssistantId => (ASSISTANT_IDS as readonly string[]).includes(id);

/** The assistants a role may open. */
export const assistantsFor = (role: string): Assistant[] => ASSISTANT_IDS.map((id) => ASSISTANTS[id]).filter((a) => a.roles.includes(role));

/** Whether the purpose has a route and its vendor's key, i.e. whether a written answer could be made. No key is "belum aktif", not an error. */
export async function assistantKeyReady(a: Assistant, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  try {
    const route = await envRoutes(env)(a.purpose);
    if (!route) return false;
    vendorKey(parseRoute(route).vendor, env);
    return true;
  } catch {
    return false;
  }
}
