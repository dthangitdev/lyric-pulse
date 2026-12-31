use crate::models::{AppConfig, GenreInfo, LyricCandidate, TrackCacheEntry};
use chrono::Utc;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

pub fn app_data_dir() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("LyricPulse")
}

pub struct Store {
    data_dir: PathBuf,
    entries: HashMap<String, TrackCacheEntry>,
}

impl Store {
    pub fn load(data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&data_dir);
        let cache_path = data_dir.join("track_cache_v2.json");
        let entries = fs::read_to_string(&cache_path)
            .ok()
            .and_then(|s| serde_json::from_str::<HashMap<String, TrackCacheEntry>>(&s).ok())
            .unwrap_or_default();
        Self { data_dir, entries }
    }

    pub fn load_config(&self) -> AppConfig {
        let path = self.data_dir.join("config.json");
        fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<AppConfig>(&s).ok())
            .unwrap_or_default()
    }

    pub fn save_config(&self, cfg: &AppConfig) -> Result<(), String> {
        fs::create_dir_all(&self.data_dir).map_err(|e| e.to_string())?;
        let path = self.data_dir.join("config.json");
        let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
        fs::write(path, json).map_err(|e| e.to_string())
    }

    pub fn get(&self, track_key: &str) -> Option<&TrackCacheEntry> {
        self.entries.get(track_key)
    }

    fn ensure_entry(&mut self, track_key: &str) -> &mut TrackCacheEntry {
        self.entries
            .entry(track_key.to_string())
            .or_insert_with(|| TrackCacheEntry {
                track_key: track_key.to_string(),
                offset_ms: 0,
                selected_lyric_id: None,
                locked_preset_id: None,
                cached_genre: None,
                cached_lyrics: None,
                updated_at_epoch: Utc::now().timestamp(),
            })
    }

    pub fn set_offset(&mut self, track_key: &str, offset_ms: i64) {
        let entry = self.ensure_entry(track_key);
        entry.offset_ms = offset_ms.clamp(-15_000, 15_000);
        entry.updated_at_epoch = Utc::now().timestamp();
        self.persist();
    }

    pub fn set_selected_lyric(&mut self, track_key: &str, lyric_id: Option<String>) {
        let entry = self.ensure_entry(track_key);
        entry.selected_lyric_id = lyric_id;
        entry.updated_at_epoch = Utc::now().timestamp();
        self.persist();
    }

    pub fn set_locked_preset(&mut self, track_key: &str, preset_id: Option<String>) {
        let entry = self.ensure_entry(track_key);
        entry.locked_preset_id = preset_id;
        entry.updated_at_epoch = Utc::now().timestamp();
        self.persist();
    }

    pub fn cache_genre(&mut self, track_key: &str, genre: GenreInfo) {
        let entry = self.ensure_entry(track_key);
        entry.cached_genre = Some(genre);
        entry.updated_at_epoch = Utc::now().timestamp();
        self.persist();
    }

    pub fn cache_lyrics(&mut self, track_key: &str, lyrics: Vec<LyricCandidate>) {
        let entry = self.ensure_entry(track_key);
        entry.cached_lyrics = Some(lyrics);
        entry.updated_at_epoch = Utc::now().timestamp();
        self.persist();
    }

    fn persist(&self) {
        // Keep cache bounded to most recent 400 tracks so startup stays instant
        let mut to_save = self.entries.clone();
        if to_save.len() > 400 {
            let mut pairs: Vec<(String, i64)> = to_save
                .iter()
                .map(|(k, v)| (k.clone(), v.updated_at_epoch))
                .collect();
            pairs.sort_by_key(|(_, ts)| *ts);
            for (old_key, _) in pairs.into_iter().take(to_save.len() - 400) {
                to_save.remove(&old_key);
            }
        }
        let path = self.data_dir.join("track_cache_v2.json");
        if let Ok(json) = serde_json::to_string_pretty(&to_save) {
            let _ = fs::write(path, json);
        }
    }
}
