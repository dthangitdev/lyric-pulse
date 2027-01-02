use crate::metadata::clean_track_metadata;
use crate::models::TrackSnapshot;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::imageops::FilterType;
use image::ImageFormat;
use std::io::Cursor;

#[derive(Debug, Clone)]
pub struct RawMediaSnapshot {
    pub raw_title: String,
    pub raw_artist: String,
    pub album: String,
    pub source_app: String,
    pub is_playing: bool,
    pub position_ms: i64,
    pub duration_ms: i64,
    pub updated_at_ms: i64,
}

impl RawMediaSnapshot {
    pub fn into_track_snapshot(self) -> (TrackSnapshot, Vec<String>) {
        let cleaned = clean_track_metadata(&self.raw_title, &self.raw_artist, &self.source_app);
        let snap = TrackSnapshot {
            track_key: cleaned.track_key,
            raw_title: self.raw_title,
            raw_artist: self.raw_artist,
            album: self.album,
            clean_title: cleaned.clean_title,
            clean_artist: cleaned.clean_artist,
            featured_artists: cleaned.featured_artists,
            source_app: self.source_app,
            is_playing: self.is_playing,
            position_ms: self.position_ms,
            duration_ms: self.duration_ms,
            updated_at_ms: self.updated_at_ms,
        };
        (snap, cleaned.title_genre_hints)
    }
}

/// Polls Windows Global System Media Transport Controls (GSMTC) for active media playback
/// (Spotify, YouTube in Chrome/Edge/Firefox/Brave, YouTube Music, Apple Music, VLC, etc.).
pub fn poll_current_media() -> Option<RawMediaSnapshot> {
    #[cfg(target_os = "windows")]
    {
        winrt_impl::poll_gsmtc()
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Fetches the current session's album art thumbnail (resized PNG data URI),
/// primary vibrant accent color (`#RRGGBB`), and a 4-color harmonious palette for Gradient Flow.
pub fn fetch_current_album_visuals() -> Option<(String, String, Vec<String>)> {
    #[cfg(target_os = "windows")]
    {
        let raw_bytes = winrt_impl::fetch_gsmtc_thumbnail_bytes()?;
        extract_album_visuals(&raw_bytes)
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Decodes raw thumbnail bytes, resizes to a lightweight 72x72 PNG data URI,
/// and computes a luminous primary accent color plus a 4-color album palette.
pub fn extract_album_visuals(raw_bytes: &[u8]) -> Option<(String, String, Vec<String>)> {
    let img = image::load_from_memory(raw_bytes).ok()?;
    let small = img.resize_to_fill(72, 72, FilterType::Triangle);
    let rgb = small.to_rgb8();

    // 6 hue buckets (60° each) to extract diverse harmonious colors from the artwork
    let mut bucket_r = [0.0f64; 6];
    let mut bucket_g = [0.0f64; 6];
    let mut bucket_b = [0.0f64; 6];
    let mut bucket_w = [0.0f64; 6];

    let mut sum_r = 0.0f64;
    let mut sum_g = 0.0f64;
    let mut sum_b = 0.0f64;
    let mut weight_total = 0.0f64;

    for pixel in rgb.pixels() {
        let r = pixel[0] as f64 / 255.0;
        let g = pixel[1] as f64 / 255.0;
        let b = pixel[2] as f64 / 255.0;
        let max_c = r.max(g).max(b);
        let min_c = r.min(g).min(b);
        let delta = max_c - min_c;
        let sat = if max_c > 0.001 { delta / max_c } else { 0.0 };
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;

        if lum < 0.12 || lum > 0.94 {
            continue;
        }
        let w = (sat * sat * 4.0 + 0.12) * (1.0 - (lum - 0.55).abs());
        sum_r += r * w;
        sum_g += g * w;
        sum_b += b * w;
        weight_total += w;

        let hue = if delta < 0.001 {
            0.0
        } else if (max_c - r).abs() < 1e-6 {
            60.0 * (((g - b) / delta).rem_euclid(6.0))
        } else if (max_c - g).abs() < 1e-6 {
            60.0 * (((b - r) / delta) + 2.0)
        } else {
            60.0 * (((r - g) / delta) + 4.0)
        };
        let bi = ((hue / 60.0).floor() as usize).min(5);
        bucket_r[bi] += r * w;
        bucket_g[bi] += g * w;
        bucket_b[bi] += b * w;
        bucket_w[bi] += w;
    }

    let lift_to_hex = |mut r: f64, mut g: f64, mut b: f64| -> String {
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if lum < 0.54 && lum > 0.01 {
            let boost = (0.60 / lum).min(1.85);
            r = (r * boost).min(1.0);
            g = (g * boost).min(1.0);
            b = (b * boost).min(1.0);
        }
        format!(
            "#{:02X}{:02X}{:02X}",
            (r * 255.0).round() as u8,
            (g * 255.0).round() as u8,
            (b * 255.0).round() as u8
        )
    };

    let accent_hex = if weight_total > 0.01 {
        lift_to_hex(sum_r / weight_total, sum_g / weight_total, sum_b / weight_total)
    } else {
        "#FBBF24".to_string()
    };

    let mut ranked_buckets: Vec<(usize, f64)> = bucket_w
        .iter()
        .enumerate()
        .filter(|(_, &w)| w > 0.05)
        .map(|(i, &w)| (i, w))
        .collect();
    ranked_buckets.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    let mut palette: Vec<String> = Vec::with_capacity(4);
    palette.push(accent_hex.clone());
    for (bi, w) in ranked_buckets.into_iter().take(4) {
        let hex = lift_to_hex(bucket_r[bi] / w, bucket_g[bi] / w, bucket_b[bi] / w);
        if !palette.iter().any(|p| p == &hex) {
            palette.push(hex);
        }
        if palette.len() >= 4 {
            break;
        }
    }
    while palette.len() < 3 {
        palette.push(match palette.len() {
            1 => "#38BDF8".to_string(),
            _ => "#A855F7".to_string(),
        });
    }

    let mut png_bytes = Vec::new();
    let mut cursor = Cursor::new(&mut png_bytes);
    small.write_to(&mut cursor, ImageFormat::Png).ok()?;
    let data_url = format!("data:image/png;base64,{}", BASE64.encode(&png_bytes));

    Some((data_url, accent_hex, palette))
}

#[cfg(target_os = "windows")]
mod winrt_impl {
    use super::RawMediaSnapshot;
    use chrono::Utc;
    use std::cell::RefCell;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

    // Windows FILETIME / WinRT DateTime epoch offset from Unix epoch (1601-01-01 to 1970-01-01 in 100ns ticks)
    const EPOCH_DIFF_100NS: i64 = 116_444_736_000_000_000;

    thread_local! {
        static MANAGER: RefCell<Option<GlobalSystemMediaTransportControlsSessionManager>> =
            const { RefCell::new(None) };
        static COM_INIT: RefCell<bool> = const { RefCell::new(false) };
    }

    fn ensure_manager() -> Option<GlobalSystemMediaTransportControlsSessionManager> {
        COM_INIT.with(|init| {
            if !*init.borrow() {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                *init.borrow_mut() = true;
            }
        });

        MANAGER.with(|cell| {
            if cell.borrow().is_none() {
                if let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() {
                    if let Ok(mgr) = op.get() {
                        *cell.borrow_mut() = Some(mgr);
                    }
                }
            }
            cell.borrow().clone()
        })
    }

    fn pick_best_session(
        mgr: &GlobalSystemMediaTransportControlsSessionManager,
    ) -> Option<GlobalSystemMediaTransportControlsSession> {
        // Prefer an actively Playing session if multiple media tabs/apps are open
        if let Ok(sessions) = mgr.GetSessions() {
            let count = sessions.Size().unwrap_or(0);
            for i in 0..count {
                if let Ok(sess) = sessions.GetAt(i) {
                    if let Ok(info) = sess.GetPlaybackInfo() {
                        if let Ok(status) = info.PlaybackStatus() {
                            if status
                                == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                            {
                                return Some(sess);
                            }
                        }
                    }
                }
            }
        }
        mgr.GetCurrentSession().ok()
    }

    pub fn poll_gsmtc() -> Option<RawMediaSnapshot> {
        let mgr = ensure_manager()?;
        let session = pick_best_session(&mgr)?;

        let source_app = session
            .SourceAppUserModelId()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();

        let is_playing = session
            .GetPlaybackInfo()
            .and_then(|info| info.PlaybackStatus())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);

        let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let raw_title = props
            .Title()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();
        if raw_title.trim().is_empty() {
            return None;
        }
        let raw_artist = props
            .Artist()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();
        let album = props
            .AlbumTitle()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();

        let now_ms = Utc::now().timestamp_millis();
        let mut position_ms: i64 = 0;
        let mut duration_ms: i64 = 0;
        let mut updated_at_ms: i64 = now_ms;

        if let Ok(tl) = session.GetTimelineProperties() {
            if let Ok(pos) = tl.Position() {
                position_ms = (pos.Duration / 10_000).max(0);
            }
            if let Ok(end) = tl.EndTime() {
                duration_ms = (end.Duration / 10_000).max(0);
            }
            if let Ok(last) = tl.LastUpdatedTime() {
                if last.UniversalTime > EPOCH_DIFF_100NS {
                    let unix_ms = (last.UniversalTime - EPOCH_DIFF_100NS) / 10_000;
                    // Guard against browsers reporting stale or zero timestamps
                    if (now_ms - unix_ms).abs() < 3_600_000 {
                        updated_at_ms = unix_ms;
                    }
                }
            }
        }

        // Advance reported position to `now_ms` if playing so callers always get fresh live ms
        if is_playing && now_ms > updated_at_ms {
            position_ms += now_ms - updated_at_ms;
            if duration_ms > 0 {
                position_ms = position_ms.min(duration_ms);
            }
            updated_at_ms = now_ms;
        }

        Some(RawMediaSnapshot {
            raw_title,
            raw_artist,
            album,
            source_app,
            is_playing,
            position_ms,
            duration_ms,
            updated_at_ms,
        })
    }

    pub fn fetch_gsmtc_thumbnail_bytes() -> Option<Vec<u8>> {
        let mgr = ensure_manager()?;
        let session = pick_best_session(&mgr)?;
        let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let thumb_ref = props.Thumbnail().ok()?;
        let stream = thumb_ref.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()?;
        if size == 0 || size > 8 * 1024 * 1024 {
            return None;
        }
        let size_u32 = size as u32;
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        reader.LoadAsync(size_u32).ok()?.get().ok()?;
        let mut buf = vec![0u8; size_u32 as usize];
        reader.ReadBytes(&mut buf).ok()?;
        Some(buf)
    }
}
