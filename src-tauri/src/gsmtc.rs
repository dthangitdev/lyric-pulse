use crate::metadata::clean_track_metadata;
use crate::models::TrackSnapshot;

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
}
