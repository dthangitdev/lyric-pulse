import test from 'node:test';
import assert from 'node:assert/strict';
import { findActiveLineIndex, parseLrc } from './lrcParser.ts';

test('parses standard synced LRC with [offset:] header and fractional timestamps', () => {
  const lrc = `
[ti:Test Song]
[offset: -250]
[00:01.5] First line
[00:05.25] Second line
[00:09.125] Third line
`;
  const parsed = parseLrc(lrc, null);
  assert.equal(parsed.isSynced, true);
  assert.equal(parsed.fileOffsetMs, -250);
  assert.equal(parsed.lines.length, 3);
  assert.equal(parsed.lines[0].timeMs, 1500);
  assert.equal(parsed.lines[1].timeMs, 5250);
  assert.equal(parsed.lines[2].timeMs, 9125);
  assert.equal(parsed.lines[0].words.length, 2);
});

test('expands multi-timestamp chorus lines in chronological order', () => {
  const lrc = `
[00:10.00][00:40.50] Điệp khúc vang lên
[00:20.00] Verse hai
`;
  const parsed = parseLrc(lrc, null);
  assert.equal(parsed.lines.length, 3);
  assert.deepEqual(
    parsed.lines.map((l) => l.timeMs),
    [10000, 20000, 40500],
  );
  assert.equal(parsed.lines[0].text, 'Điệp khúc vang lên');
  assert.equal(parsed.lines[2].text, 'Điệp khúc vang lên');
});

test('parses enhanced word-level LRC timestamps (<mm:ss.xx>)', () => {
  const lrc = `[00:12.00]<00:12.00>Nhịp <00:12.40>đập <00:12.90>đường <00:13.40>phố`;
  const parsed = parseLrc(lrc, null);
  assert.equal(parsed.isSynced, true);
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].words.length, 4);
  assert.equal(parsed.lines[0].words[0].text, 'Nhịp');
  assert.equal(parsed.lines[0].words[0].startMs, 12000);
  assert.equal(parsed.lines[0].words[1].startMs, 12400);
  assert.equal(parsed.lines[0].words[3].text, 'phố');
});

test('falls back gracefully to plain lyrics when syncedLyrics is absent', () => {
  const parsed = parseLrc(null, 'Line one\n\nLine two');
  assert.equal(parsed.isSynced, false);
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].text, 'Line one');
  assert.equal(parsed.lines[1].text, 'Line two');
});

test('findActiveLineIndex handles intro, seeking forward/backward, and end of track', () => {
  const parsed = parseLrc(
    `[00:05.00] Line 1
[00:10.00] Line 2
[00:15.00] Line 3`,
    null,
  );
  assert.equal(findActiveLineIndex(parsed.lines, 2000), -1); // Intro before first line
  assert.equal(findActiveLineIndex(parsed.lines, 5000), 0); // Exact boundary
  assert.equal(findActiveLineIndex(parsed.lines, 12500), 1); // Mid-line
  assert.equal(findActiveLineIndex(parsed.lines, 6500), 0); // Seek backward
  assert.equal(findActiveLineIndex(parsed.lines, 99000), 2); // End of song
});
