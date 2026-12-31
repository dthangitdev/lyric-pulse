import type { AudioMetrics, GenreInfo, LyricCandidate, TrackSnapshot } from '../types';

export interface DemoTrack {
  id: string;
  label: string;
  bpm: number;
  bassWeight: number;
  track: Omit<TrackSnapshot, 'positionMs' | 'updatedAtMs'>;
  genre: GenreInfo;
  candidates: LyricCandidate[];
}

export const DEMO_TRACKS: DemoTrack[] = [
  {
    id: 'demo-rap',
    label: 'Rap / Hip-Hop — 94 BPM (YouTube Clean Test)',
    bpm: 94,
    bassWeight: 0.88,
    track: {
      trackKey: 'demo_rap::nhiet_do_dem',
      rawTitle: 'MCK x Low G - Nhịp Đập Đường Phố (Official MV) [4K Lyrics] ft. Wxrdie | Cypher',
      rawArtist: 'Rap Việt Official',
      album: 'Demo Showcase',
      cleanTitle: 'Nhịp Đập Đường Phố',
      cleanArtist: 'MCK x Low G',
      featuredArtists: ['Wxrdie'],
      sourceApp: 'chrome.exe (YouTube)',
      isPlaying: true,
      durationMs: 42000,
    },
    genre: {
      presetId: 'rap-hiphop',
      genreLabel: 'Rap / Hip-Hop',
      confidence: 0.94,
      source: 'title-hint',
      rawTags: ['Rap', 'Hip-Hop', 'Cypher'],
      locked: false,
    },
    candidates: [
      {
        id: 'demo:rap:1',
        trackName: 'Nhịp Đập Đường Phố (Synced Studio)',
        artistName: 'MCK x Low G',
        albumName: 'Demo Showcase',
        durationSec: 42,
        instrumental: false,
        score: 98,
        source: 'lrclib',
        plainLyrics: null,
        syncedLyrics: `[00:00.20] Tiếng bass dội xuống mặt đường giữa đêm Sài Gòn
[00:03.60] Đèn neon lướt qua kính xe không một giây nào mòn
[00:07.20] Flow cắt ngang nhịp trống, từng chữ rơi thật gọn
[00:10.80] Bước lên sân khấu không cần nói nhiều, bật beat là chọn
[00:14.40] 808 rung khung cửa sổ, thành phố chưa ngủ yên
[00:18.00] Giữ nguyên bản sắc dù ngoài kia trăm ngàn lời khuyên
[00:21.60] Từng thanh âm sắc lẹm như lưỡi dao trong gió đêm
[00:25.20] Đẩy âm lượng lên cực đại, nhịp tim hòa theo nền
[00:28.80] Không chạy theo khuôn mẫu, tự viết lại luật chơi
[00:32.40] Từ con hẻm nhỏ vang ra khắp mọi góc trời
[00:36.00] Giữ vững nhịp thở, đánh dấu tên giữa bầu trời đêm`,
      },
      {
        id: 'demo:rap:2',
        trackName: 'Nhịp Đập Đường Phố (MV Intro +1.2s)',
        artistName: 'MCK x Low G',
        albumName: 'YouTube Edit',
        durationSec: 44,
        instrumental: false,
        score: 82,
        source: 'lrclib',
        plainLyrics: null,
        syncedLyrics: `[00:01.40] Tiếng bass dội xuống mặt đường giữa đêm Sài Gòn
[00:04.80] Đèn neon lướt qua kính xe không một giây nào mòn
[00:08.40] Flow cắt ngang nhịp trống, từng chữ rơi thật gọn
[00:12.00] Bước lên sân khấu không cần nói nhiều, bật beat là chọn`,
      },
    ],
  },
  {
    id: 'demo-ballad',
    label: 'Ballad / Nhạc tình — 72 BPM (Spotify)',
    bpm: 72,
    bassWeight: 0.25,
    track: {
      trackKey: 'demo_ballad::mua_cuoi_thu',
      rawTitle: 'Mưa Cuối Thu (Piano Version)',
      rawArtist: 'Hoàng Dũng',
      album: 'Đêm Trắng',
      cleanTitle: 'Mưa Cuối Thu',
      cleanArtist: 'Hoàng Dũng',
      featuredArtists: [],
      sourceApp: 'Spotify.exe',
      isPlaying: true,
      durationMs: 44000,
    },
    genre: {
      presetId: 'ballad-love',
      genreLabel: 'Ballad / Nhạc tình',
      confidence: 0.91,
      source: 'itunes',
      rawTags: ['Ballad', 'Piano', 'Pop'],
      locked: false,
    },
    candidates: [
      {
        id: 'demo:ballad:1',
        trackName: 'Mưa Cuối Thu',
        artistName: 'Hoàng Dũng',
        albumName: 'Đêm Trắng',
        durationSec: 44,
        instrumental: false,
        score: 97,
        source: 'lrclib',
        plainLyrics: null,
        syncedLyrics: `[00:00.40] Ngoài hiên cơn mưa khẽ rơi trên phím đàn cũ
[00:05.20] Ánh đèn vàng nghiêng xuống khoảng trời đã sang thu
[00:10.00] Có những điều chưa kịp nói khi người quay lưng đi
[00:14.80] Chỉ còn hơi ấm bàn tay vương lại trên hàng mi
[00:19.60] Nếu một ngày phố cũ gọi tên hai chúng ta
[00:24.40] Mong nụ cười năm ấy vẫn dịu dàng chưa phai nhòa
[00:29.20] Gửi theo làn gió mỏng lời hẹn chưa thành câu
[00:34.00] Giữ riêng một góc nhớ để bình yên về sau`,
      },
    ],
  },
  {
    id: 'demo-edm',
    label: 'EDM / Electronic — 128 BPM (WASAPI Audio Fallback)',
    bpm: 128,
    bassWeight: 0.95,
    track: {
      trackKey: 'demo_edm::horizon_pulse',
      rawTitle: 'Horizon Pulse (Club EDM Remix) [Visualizer 4K]',
      rawArtist: 'Kairo - Topic',
      album: 'Night Drive',
      cleanTitle: 'Horizon Pulse (Club EDM Remix)',
      cleanArtist: 'Kairo',
      featuredArtists: [],
      sourceApp: 'msedge.exe (YouTube)',
      isPlaying: true,
      durationMs: 36000,
    },
    genre: {
      presetId: 'edm-electronic',
      genreLabel: 'EDM / Electronic (Audio)',
      confidence: 0.86,
      source: 'audio-bpm-bass',
      rawTags: ['BPM:128', 'Bass:54%'],
      locked: false,
    },
    candidates: [
      {
        id: 'demo:edm:1',
        trackName: 'Horizon Pulse (Club Mix)',
        artistName: 'Kairo',
        albumName: 'Night Drive',
        durationSec: 36,
        instrumental: false,
        score: 95,
        source: 'lrclib',
        plainLyrics: null,
        syncedLyrics: `[00:00.20] Feel the skyline lighting up across the midnight sky
[00:03.80] Hands up to the frequency, we leave the ground and fly
[00:07.50] Every heartbeat counting down before the ceiling breaks
[00:11.20] Chase the silver horizon with every breath we take
[00:15.00] Drop into the static glow, let the rhythm pull us in
[00:18.80] Turning sparks into a wave where the morning lights begin
[00:22.50] Running faster than the sound, we never look behind
[00:26.20] Electric echoes dancing on the edges of the mind
[00:30.00] Hold the moment as it shines — let the bassline rise`,
      },
    ],
  },
  {
    id: 'demo-chill',
    label: 'Chill / Lo-fi — 80 BPM (YouTube Music)',
    bpm: 80,
    bassWeight: 0.38,
    track: {
      trackKey: 'demo_chill::ca_phe_sang',
      rawTitle: 'Cà Phê Khuya & Gió Mát (Lo-fi Chill Session)',
      rawArtist: 'Mây Studio',
      album: '2AM Desk',
      cleanTitle: 'Cà Phê Khuya & Gió Mát',
      cleanArtist: 'Mây Studio',
      featuredArtists: [],
      sourceApp: 'chrome.exe (YouTube Music)',
      isPlaying: true,
      durationMs: 40000,
    },
    genre: {
      presetId: 'chill-lofi',
      genreLabel: 'Chill / Lo-fi / R&B',
      confidence: 0.89,
      source: 'title-hint',
      rawTags: ['Lo-fi', 'Chill'],
      locked: false,
    },
    candidates: [
      {
        id: 'demo:chill:1',
        trackName: 'Cà Phê Khuya & Gió Mát',
        artistName: 'Mây Studio',
        albumName: '2AM Desk',
        durationSec: 40,
        instrumental: false,
        score: 94,
        source: 'lrclib',
        plainLyrics: null,
        syncedLyrics: `[00:00.50] Hai giờ sáng cửa sổ mở hé đón làn gió nhẹ qua bàn
[00:05.50] Tách cà phê còn ấm khói, giai điệu lo-fi khẽ ngân vang
[00:10.50] Màn hình trôi từng dòng chữ chậm rãi theo nhịp đêm yên
[00:15.50] Gác lại bao điều vội vã, thả trôi hết những muộn phiền
[00:20.50] Đèn phố xa xăm lấp lánh như những vì sao gần kề
[00:25.50] Một chút nhạc dịu dàng đủ giữ lòng người nhẹ tênh
[00:30.50] Cứ chậm lại thêm một nhịp để thấy đêm nay thật bình yên`,
      },
    ],
  },
];

export function synthesizeDemoAudio(bpm: number, bassWeight: number, timeSec: number): AudioMetrics {
  const beatHz = Math.max(0.8, bpm / 60);
  const phase = (timeSec * beatHz) % 1;
  // Sharp kick drum envelope on downbeat
  const kick = Math.pow(Math.max(0, 1 - phase * 3.4), 2.4);
  const subBeat = Math.pow(Math.max(0, 1 - ((phase + 0.5) % 1) * 4.2), 2.2) * 0.45;
  const bass = Math.min(1, (kick * 0.85 + subBeat * 0.35 + 0.12) * bassWeight);
  const mid = Math.min(1, 0.25 + 0.3 * Math.abs(Math.sin(timeSec * beatHz * Math.PI * 0.75)) + kick * 0.2);
  const high = Math.min(1, 0.14 + 0.32 * Math.abs(Math.sin(timeSec * beatHz * Math.PI * 2.0)));
  const beatPulse = phase < 0.16 ? Math.min(1, (1 - phase / 0.16) * (0.55 + bassWeight * 0.45)) : 0;
  const rms = Math.min(1, bass * 0.48 + mid * 0.34 + high * 0.18);

  return {
    bass,
    mid,
    high,
    rms,
    beatPulse,
    bpm,
    active: true,
    suggestedPreset: null,
  };
}
