import { describe, expect, it } from 'vitest';
import { CS_ESCALATE_MINUTES, CS_REMIND_MINUTES } from './sla';
import { checkReply, DONE, ERROR, firstWord, isTab, maskPhone, preview, REPLY_MAX, showPhone, waitKind, waitText } from './cs-rules';

describe('the CS screens: what a list may show', () => {
  it('masks a number to its last four digits and never prints the middle', () => {
    expect(maskPhone('6281234567890')).toBe('+62 8xx-xxxx-7890');
    expect(maskPhone('6281234567890')).not.toContain('1234');
    expect(maskPhone('12345')).toBe('xxx-xxxx-2345');
    expect(showPhone('6281234567890')).toBe('+62 812-3456-7890');
  });
  it('keeps the first word of a profile name only, and a stand-in when there is none', () => {
    expect(firstWord('  Budi Santoso Rahasia ')).toBe('Budi');
    expect(firstWord(null)).toBe('Pelanggan');
    expect(firstWord('   ')).toBe('Pelanggan');
    expect(firstWord('A'.repeat(50))).toHaveLength(20);
  });
  it('cuts a preview at 60 characters and says so for a non-text message', () => {
    expect(preview('a'.repeat(100))).toHaveLength(60);
    expect(preview('halo\n\nkak   ')).toBe('halo kak');
    expect(preview(null)).toBe('(bukan teks)');
  });
  it('colours the wait by the SLA limits: quiet, amber from 15 and the strongest chip from 60 working minutes', () => {
    expect([0, CS_REMIND_MINUTES - 1].map(waitKind)).toEqual(['empty', 'empty']);
    expect([CS_REMIND_MINUTES, CS_ESCALATE_MINUTES - 1].map(waitKind)).toEqual(['attention', 'attention']);
    expect(waitKind(CS_ESCALATE_MINUTES)).toBe('hold');
    expect(waitText(12)).toBe('menunggu 12 mnt');
    expect(waitText(125)).toBe('menunggu 2 j 5 m');
  });
  it('knows the four tabs and no others', () => {
    expect(['menunggu', 'saya', 'semua', 'selesai'].every(isTab)).toBe(true);
    expect(isTab('admin')).toBe(false);
    expect(isTab(undefined)).toBe(false);
  });
});

describe('a reply the person typed', () => {
  it('trims, keeps line breaks, and refuses empty, over 1000 characters or control characters', () => {
    expect(checkReply('  halo\r\nkak  ')).toBe('halo\nkak');
    expect(checkReply('   ')).toBeNull();
    expect(checkReply('a'.repeat(REPLY_MAX))).toHaveLength(REPLY_MAX);
    expect(checkReply('a'.repeat(REPLY_MAX + 1))).toBeNull();
    expect(checkReply('halo\x00')).toBeNull();
    expect(checkReply('halo\x1b[0m')).toBeNull();
    expect(checkReply(42)).toBeNull();
  });
});

describe('the fixed result texts', () => {
  it('has the owner-approved wording for the refusals the sender can give', () => {
    expect(ERROR.WINDOW_CLOSED).toBe('Jendela 24 jam sudah tertutup, pakai template');
    expect(ERROR.CAP).toBe('Batas pesan bulan ini tercapai');
    expect(ERROR.PEER_STOP_UNKNOWN).toBe('Daftar STOP belum bisa dicek, coba lagi sebentar');
    expect(ERROR.STOPPED).toBe('Pelanggan ini berhenti menerima pesan');
    expect(ERROR.SEND_FAILED).toBe('Pesan belum terkirim, coba lagi');
    expect(Object.keys(DONE).length).toBeGreaterThan(5);
  });
});
