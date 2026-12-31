import type { LyricLine, LyricWord, ParsedLyrics } from '../types';

const LINE_TS_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TS_REGEX = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const OFFSET_HEADER_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

function toMs(minStr: string, secStr: string, fracStr?: string): number {
  const min = parseInt(minStr, 10) || 0;
  const sec = parseInt(secStr, 10) || 0;
  let ms = 0;
  if (fracStr) {
    if (fracStr.length === 1) ms = parseInt(fracStr, 10) * 100;
    else if (fracStr.length === 2) ms = parseInt(fracStr, 10) * 10;
    else ms = parseInt(fracStr.slice(0, 3), 10);
  }
  return (min * 60 + sec) * 1000 + ms;
}

function buildWordsForLine(rawText: string, lineStartMs: number, lineEndMs: number): {
  cleanText: string;
  words: LyricWord[];
} {
  // Check enhanced word-level LRC (<mm:ss.xx> word)
  const matches = [...rawText.matchAll(WORD_TS_REGEX)];
  if (matches.length > 0) {
    const words: LyricWord[] = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const startMs = toMs(m[1], m[2], m[3]);
      const segStart = (m.index ?? 0) + m[0].length;
      const segEnd = i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
      const endMs =
        i + 1 < matches.length
          ? toMs(matches[i + 1][1], matches[i + 1][2], matches[i + 1][3])
          : Math.max(startMs + 400, lineEndMs);
      const token = rawText.slice(segStart, segEnd).trim();
      if (token) {
        words.push({ text: token, startMs, endMs: Math.max(startMs + 90, endMs) });
      }
    }
    const cleanText = words.map((w) => w.text).join(' ');
    return { cleanText, words };
  }

  // Standard line-level LRC: synthesize smooth proportional word timing
  const cleanText = rawText.trim();
  const tokens = cleanText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { cleanText: '', words: [] };
  }

  const totalDur = Math.max(600, Math.min(lineEndMs - lineStartMs, 7500));
  const weights = tokens.map((t) => Math.max(2, t.length) + (/[,.!?;:]$/.test(t) ? 2.5 : 0));
  const weightSum = weights.reduce((a, b) => a + b, 0);

  let cursor = lineStartMs;
  const words: LyricWord[] = tokens.map((token, idx) => {
    const slice = (weights[idx] / weightSum) * totalDur;
    const startMs = Math.round(cursor);
    cursor += slice;
    const endMs = Math.round(cursor);
    return { text: token, startMs, endMs: Math.max(startMs + 80, endMs) };
  });

  return { cleanText, words };
}

export function parseLrc(syncedLyrics: string | null, plainLyrics: string | null): ParsedLyrics {
  if (syncedLyrics && syncedLyrics.trim().length > 0) {
    let fileOffsetMs = 0;
    const rawEntries: Array<{ timeMs: number; rawText: string }> = [];

    for (const rawLine of syncedLyrics.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const offsetMatch = trimmed.match(OFFSET_HEADER_REGEX);
      if (offsetMatch) {
        fileOffsetMs = parseInt(offsetMatch[1], 10) || 0;
        continue;
      }

      const timestamps: number[] = [];
      let match: RegExpExecArray | null;
      LINE_TS_REGEX.lastIndex = 0;
      while ((match = LINE_TS_REGEX.exec(trimmed)) !== null) {
        timestamps.push(toMs(match[1], match[2], match[3]));
      }

      if (timestamps.length === 0) continue;

      const textPart = trimmed.replace(LINE_TS_REGEX, '').trim();
      for (const ts of timestamps) {
        rawEntries.push({ timeMs: ts, rawText: textPart });
      }
    }

    rawEntries.sort((a, b) => a.timeMs - b.timeMs);

    const lines: LyricLine[] = rawEntries.map((entry, idx) => {
      const nextTime =
        idx + 1 < rawEntries.length ? rawEntries[idx + 1].timeMs : entry.timeMs + 4200;
      const endMs = Math.max(entry.timeMs + 500, nextTime);
      const { cleanText, words } = buildWordsForLine(entry.rawText, entry.timeMs, endMs);
      return {
        timeMs: entry.timeMs,
        endMs,
        text: cleanText,
        words,
      };
    });

    if (lines.length > 0) {
      return { isSynced: true, fileOffsetMs, lines };
    }
  }

  // Plain lyric fallback
  if (plainLyrics && plainLyrics.trim().length > 0) {
    const rawLines = plainLyrics
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const lines: LyricLine[] = rawLines.map((text, idx) => {
      const startMs = idx * 3500;
      const endMs = startMs + 3400;
      const { cleanText, words } = buildWordsForLine(text, startMs, endMs);
      return { timeMs: startMs, endMs, text: cleanText, words };
    });
    return { isSynced: false, fileOffsetMs: 0, lines };
  }

  return { isSynced: false, fileOffsetMs: 0, lines: [] };
}

export function findActiveLineIndex(lines: LyricLine[], effectiveTimeMs: number): number {
  if (lines.length === 0) return -1;
  if (effectiveTimeMs < lines[0].timeMs) return -1;

  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= effectiveTimeMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
