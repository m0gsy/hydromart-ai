import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cleanName, startsLikeVideo } from './clip-rules';
import { absPath, diskFree, fileResponse, finishUpload, hasFtyp, isLostFile, isNoSpace, parseRange, QUOTA_BYTES, quotaFits, relPath, REL_PATH, removeFile, reopenUpload, startUpload, tmpOf, videoDir, writeAtomic, writeChunk } from './files';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const K = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describe('parseRange: the one byte range a player asks for', () => {
  it.each([
    ['no header', null, 1000, 'none'],
    ['an empty header', '', 1000, 'none'],
    ['another unit', 'items=0-5', 1000, 'none'],
    ['several ranges', 'bytes=0-1,5-6', 1000, 'none'],
    ['no numbers', 'bytes=-', 1000, 'none'],
    ['garbage', 'bytes=abc', 1000, 'none'],
    ['a closed range', 'bytes=0-99', 1000, { start: 0, end: 99 }],
    ['an open range', 'bytes=900-', 1000, { start: 900, end: 999 }],
    ['an end past the file, clamped', 'bytes=990-5000', 1000, { start: 990, end: 999 }],
    ['the last n bytes', 'bytes=-100', 1000, { start: 900, end: 999 }],
    ['more last bytes than the file has', 'bytes=-5000', 1000, { start: 0, end: 999 }],
    ['one byte', 'bytes=5-5', 1000, { start: 5, end: 5 }],
    ['a start at the end', 'bytes=1000-', 1000, 'bad'],
    ['a start past the end', 'bytes=2000-3000', 1000, 'bad'],
    ['start after end', 'bytes=10-5', 1000, 'bad'],
    ['zero last bytes', 'bytes=-0', 1000, 'bad'],
    ['any range of an empty file', 'bytes=0-1', 0, 'bad'],
  ])('%s', (_name, header, size, want) => expect(parseRange(header, size)).toEqual(want));
});

describe('paths come from database ids only', () => {
  it('builds <content>/<kind>/<id>.<ext>, the shape the worker accepts', () => {
    expect(relPath(C, 'clips', K, 'mp4')).toBe(`${C}/clips/${K}.mp4`);
    expect(REL_PATH.test(relPath(C, 'audio', K, 'mp3'))).toBe(true);
  });
  it.each([
    ['a traversal', '../../etc', K],
    ['an upper-case id', C.toUpperCase(), K],
    ['a path in the id', C, `${K}/x`],
    ['an empty id', '', K],
  ])('refuses %s', (_name, content, id) => expect(() => relPath(content, 'clips', id, 'mp4')).toThrow('refused'));
  it('reads VIDEO_DATA_DIR, /data/video when blank', () => {
    expect(videoDir({})).toBe('/data/video');
    expect(videoDir({ VIDEO_DATA_DIR: '  ' })).toBe('/data/video');
    expect(videoDir({ VIDEO_DATA_DIR: '/srv/v' })).toBe('/srv/v');
  });
});

describe('cleanName: the file name shown back', () => {
  it.each([
    ['C:\\Users\\a\\klip depot.mp4', 'klip depot.mp4'],
    ['/sdcard/DCIM/VID_1.mov', 'VID_1.mov'],
    ['  spasi.mp4  ', 'spasi.mp4'],
    ['a\u0000b\u001fc\u007f.mp4', 'abc.mp4'],
    ['gpj\u202e4pm.exe', 'gpj4pm.exe'],
    ['x'.repeat(200), 'x'.repeat(120)],
    // An astral character (two UTF-16 units) counts once, as the database counts it, and is never cut in half.
    ['𝐀'.repeat(130), '𝐀'.repeat(120)],
  ])('%j', (raw, want) => expect(cleanName(raw)).toBe(want));
  it.each([[''], ['   '], ['dir/'], [7], [null]])('refuses %j', (raw) => expect(cleanName(raw)).toBeNull());

  // Built from code points, so this file holds no invisible character: each end of every range INVISIBLE takes out.
  const hidden = [0x00, 0x1f, 0x7f, 0x9f, 0xad, 0x200b, 0x200f, 0x2028, 0x202e, 0x2060, 0x2069, 0xfeff];
  it.each(hidden.map((cp): [string, number] => [cp.toString(16), cp]))('takes out U+%s', (_hex, cp) => expect(cleanName(`a${String.fromCodePoint(cp)}b.mp4`)).toBe('ab.mp4'));
  // The neighbours of those ranges stay: a space inside the name, NBSP, the hyphen, superscript zero, a full-width letter.
  const shown = [0x20, 0xa0, 0x2010, 0x2070, 0xff21];
  it.each(shown.map((cp): [string, number] => [cp.toString(16), cp]))('keeps U+%s', (_hex, cp) => expect(cleanName(`a${String.fromCodePoint(cp)}b.mp4`)).toBe(`a${String.fromCodePoint(cp)}b.mp4`));
  it('refuses a name made only of invisible characters', () => expect(cleanName(String.fromCodePoint(0x200b, 0xfeff, 0x202e))).toBeNull());
});

describe('startsLikeVideo', () => {
  const ftyp = [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70];
  it.each<[string, number[], boolean]>([
    ['an MP4 or MOV start', ftyp, true],
    ['the same with more bytes after', [...ftyp, 1, 2, 3], true],
    ['seven bytes', ftyp.slice(0, 7), false],
    ['nothing', [], false],
    ['ftyp at byte 0', [0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0], false],
    ['an HTML page', [...Buffer.from('<html><b>')], false],
  ])('%s', (_name, bytes, want) => expect(startsLikeVideo(Uint8Array.from(bytes))).toBe(want));
});

describe('the disk', () => {
  it('diskFree reads the free bytes of a folder, null for one that does not exist', async () => {
    const free = await diskFree(tmpdir());
    expect(typeof free).toBe('number');
    expect(free!).toBeGreaterThan(0);
    expect(await diskFree(path.join(tmpdir(), 'ai18b-no-such-folder', 'x'))).toBeNull();
  });
  it('isNoSpace knows only ENOSPC', () => {
    expect(isNoSpace(Object.assign(new Error('full'), { code: 'ENOSPC' }))).toBe(true);
    for (const e of [Object.assign(new Error('gone'), { code: 'ENOENT' }), new Error('plain'), null, undefined, 'ENOSPC']) expect(isNoSpace(e)).toBe(false);
  });
});

describe('the quota', () => {
  const tx = (used: bigint) => ({ $executeRaw: vi.fn(async () => 1), $queryRaw: vi.fn(async () => [{ used }]) });
  it('takes the lock, then fits up to exactly 20 GB', async () => {
    const t = tx(BigInt(QUOTA_BYTES - 100));
    expect(await quotaFits(t as never, 100)).toBe(true);
    expect(t.$executeRaw).toHaveBeenCalledTimes(1);
    expect(await quotaFits(tx(BigInt(QUOTA_BYTES - 100)) as never, 101)).toBe(false);
    expect(await quotaFits(tx(0n) as never, QUOTA_BYTES)).toBe(true);
  });
});

describe('files on disk', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ai18b-'));
  });
  afterEach(async () => rm(dir, { recursive: true, force: true }));
  const at = () => path.join(dir, relPath(C, 'clips', K, 'mp4'));

  it('absPath puts a relative path under VIDEO_DATA_DIR', () => {
    expect(absPath(relPath(C, 'clips', K, 'mp4'), { VIDEO_DATA_DIR: dir })).toBe(at());
  });

  it('an upload starts from an empty .tmp in a new folder, and never reuses one', async () => {
    await startUpload(at());
    expect((await stat(tmpOf(at()))).size).toBe(0);
    await expect(startUpload(at())).rejects.toThrow();
  });

  it('writes a chunk where the row says, and a chunk sent again overwrites itself instead of adding', async () => {
    await startUpload(at());
    await writeChunk(at(), 0, Buffer.from('abcd'));
    await writeChunk(at(), 4, Buffer.from('efgh'));
    await writeChunk(at(), 4, Buffer.from('EFGH'));
    expect((await readFile(tmpOf(at()))).toString()).toBe('abcdEFGH');
    // The row stood at 4 while a longer write had landed: the next chunk cuts the file back to what the row counts.
    await writeChunk(at(), 4, Buffer.from('xy'));
    expect((await readFile(tmpOf(at()))).toString()).toBe('abcdxy');
  });

  it('refuses a .tmp shorter than the place the row counts (ESHORT) and writes nothing; isLostFile knows it and ENOENT', async () => {
    await startUpload(at());
    await writeChunk(at(), 0, Buffer.from('ab'));
    const e = await writeChunk(at(), 4, Buffer.from('ef')).catch((x: unknown) => x);
    expect((e as { code?: string }).code).toBe('ESHORT');
    expect((await readFile(tmpOf(at()))).toString()).toBe('ab');
    expect([e, Object.assign(new Error('x'), { code: 'ENOENT' }), Object.assign(new Error('x'), { code: 'EIO' }), null].map(isLostFile)).toEqual([true, true, false, false]);
    // At exactly its size the file takes the chunk.
    await writeChunk(at(), 2, Buffer.from('cd'));
    expect((await readFile(tmpOf(at()))).toString()).toBe('abcd');
  });

  it('asks live() before every write and before it cuts the file, and a throw stops it there', async () => {
    await startUpload(at());
    await writeChunk(at(), 0, Buffer.from('abcd'));
    let calls = 0;
    await writeChunk(at(), 4, Buffer.from('ef'), () => void (calls += 1));
    expect(calls).toBe(2); // one write, then the cut
    const over = () => {
      throw new Error('over');
    };
    await expect(writeChunk(at(), 6, Buffer.from('gh'), over)).rejects.toThrow('over');
    expect((await readFile(tmpOf(at()))).toString()).toBe('abcdef');
    // Over between the write and the cut: the bytes are in, the file is not cut, and the row (not moved) still decides.
    let n = 0;
    await expect(writeChunk(at(), 2, Buffer.from('xy'), () => (n += 1) === 2 && over())).rejects.toThrow('over');
    expect((await readFile(tmpOf(at()))).toString()).toBe('abxyef');
  });

  it("knows an MP4 or QuickTime file by 'ftyp' at byte 4", async () => {
    await startUpload(at());
    await writeChunk(at(), 0, Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74]));
    expect(await hasFtyp(at())).toBe(true);
    await writeChunk(at(), 0, Buffer.from('<html><script>'));
    expect(await hasFtyp(at())).toBe(false);
    await writeChunk(at(), 0, Buffer.from('abc'));
    expect(await hasFtyp(at())).toBe(false);
  });

  it('finishUpload renames the .tmp; removeFile takes both and does not mind either missing', async () => {
    await startUpload(at());
    await writeChunk(at(), 0, Buffer.from('data'));
    await finishUpload(at());
    expect((await readFile(at())).toString()).toBe('data');
    await expect(stat(tmpOf(at()))).rejects.toThrow();
    await removeFile(at());
    await expect(stat(at())).rejects.toThrow();
    await removeFile(at());
  });

  it('reopenUpload takes a renamed file back to .tmp, so its last chunk can be sent again; with none it does nothing', async () => {
    await startUpload(at());
    await writeChunk(at(), 0, Buffer.from('data'));
    await finishUpload(at());
    await reopenUpload(at());
    await expect(stat(at())).rejects.toThrow();
    expect((await readFile(tmpOf(at()))).toString()).toBe('data');
    await reopenUpload(at());
    expect((await readFile(tmpOf(at()))).toString()).toBe('data');
    await writeChunk(at(), 2, Buffer.from('TA'));
    expect((await readFile(tmpOf(at()))).toString()).toBe('daTA');
  });

  it('reopenUpload passes on an error other than a missing file', async () => {
    // The .tmp is a folder that holds something: no file can be renamed onto it (EISDIR on Linux, EPERM on Windows).
    await mkdir(path.join(tmpOf(at()), 'inside'), { recursive: true });
    await writeFile(at(), 'x');
    await expect(reopenUpload(at())).rejects.toMatchObject({ code: expect.not.stringMatching(/^ENOENT$/) });
    expect((await readFile(at())).toString()).toBe('x');
  });

  it('writeChunk on a .tmp that is gone fails with ENOENT (the upload then ends)', async () => {
    await expect(writeChunk(at(), 0, Buffer.from('x'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('writeAtomic leaves the whole file and no .tmp', async () => {
    const f = path.join(dir, relPath(C, 'audio', K, 'mp3'));
    await writeAtomic(f, Buffer.from('mp3 data'));
    expect((await readFile(f)).toString()).toBe('mp3 data');
    await expect(stat(tmpOf(f))).rejects.toThrow();
  });

  it('answers a file whole (200), a range (206) or outside it (416), always typed and nosniff', async () => {
    const f = at();
    await startUpload(f);
    await writeFile(f, Buffer.from('0123456789'));
    const whole = fileResponse(f, 10, 'video/mp4', null);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-length')).toBe('10');
    expect(whole.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await whole.text()).toBe('0123456789');
    const part = fileResponse(f, 10, 'video/quicktime', 'bytes=2-4', { 'content-disposition': 'inline' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(part.headers.get('content-type')).toBe('video/quicktime');
    expect(part.headers.get('content-disposition')).toBe('inline');
    expect(await part.text()).toBe('234');
    const out = fileResponse(f, 10, 'video/mp4', 'bytes=10-');
    expect(out.status).toBe(416);
    expect(out.headers.get('content-range')).toBe('bytes */10');
  });

  it('answers an empty file as 200 with no body, and any range of it as 416', async () => {
    const f = at();
    await startUpload(f);
    await writeFile(f, Buffer.alloc(0));
    const whole = fileResponse(f, 0, 'video/mp4', null);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-length')).toBe('0');
    expect(await whole.text()).toBe('');
    expect(fileResponse(f, 0, 'video/mp4', 'bytes=0-').status).toBe(416);
  });
});
