use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackSnapshot {
    pub track_key: String,
    pub raw_title: String,
    pub raw_artist: String,
    pub album: String,
    pub clean_title: String,
    pub clean_artist: String,
    pub featured_artists: Vec<String>,
    pub source_app: String,
    pub is_playing: bool,
    pub position_ms: i64,
    pub duration_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricCandidate {
    pub id: String,
    pub track_name: String,
    pub artist_name: String,
    pub album_name: String,
    pub duration_sec: Option<f64>,
    pub synced_lyrics: Option<String>,
    pub plain_lyrics: Option<String>,
    pub instrumental: bool,
    pub score: f64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreInfo {
    pub preset_id: String,
    pub genre_label: String,
    pub confidence: f32,
    pub source: String,
    pub raw_tags: Vec<String>,
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioMetrics {
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
    pub rms: f32,
    pub beat_pulse: f32,
    pub bpm: f32,
    pub active: bool,
    pub suggested_preset: Option<String>,
    #[serde(default)]
    pub beat_detected: bool,
    #[serde(default)]
    pub beat_phase: f32,
    #[serde(default)]
    pub next_beat_in_ms: f32,
    #[serde(default)]
    pub energy_curve: f32,
    #[serde(default)]
    pub bands: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum PlacementMode {
    DesktopLayer,
    AlwaysOnTop,
}

impl Default for PlacementMode {
    fn default() -> Self {
        Self::DesktopLayer
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum OverlayAnchor {
    BottomCenter,
    Center,
    TopCenter,
    BottomLeft,
    Custom,
}

impl Default for OverlayAnchor {
    fn default() -> Self {
        Self::BottomCenter
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub is_primary: bool,
}

fn default_update_repo() -> String {
    "dthangitdev/lyric-pulse".to_string()
}

fn default_true() -> bool {
    true
}

fn default_one() -> f32 {
    1.0
}

fn default_auto() -> String {
    "auto".to_string()
}

fn default_sleep_minutes() -> u32 {
    5
}

fn default_quality_preset() -> String {
    "high".to_string()
}

fn default_intensity() -> f32 {
    0.85
}

fn default_sub_intensity() -> f32 {
    0.75
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomScene {
    pub id: String,
    pub name: String,
    pub text_effect: String,
    pub line_transition: String,
    pub visualizer_style: String,
    pub fx_shockwave: bool,
    pub fx_bass_aura: bool,
    pub fx_treble_sparkles: bool,
    pub fx_beat_drop: bool,
    pub fx_energy_curve: bool,
    pub fx_intensity: f32,
    pub glass_backdrop: bool,
    #[serde(default)]
    pub fx_gradient_flow: bool,
    #[serde(default)]
    pub fx_motion_trails: bool,
    #[serde(default)]
    pub fx_soft_spotlight: bool,
    #[serde(default)]
    pub fx_freq_particles: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub placement_mode: PlacementMode,
    pub click_through: bool,
    pub overlay_visible: bool,
    pub active_preset_override: Option<String>,
    pub global_offset_ms: i64,
    pub scale: f32,
    pub opacity: f32,
    pub max_width_px: u32,
    pub anchor: OverlayAnchor,
    pub beat_reactivity: f32,
    pub show_upcoming_line: bool,
    pub show_track_badge: bool,
    pub monitor_index: usize,
    pub lastfm_api_key: String,
    #[serde(default = "default_update_repo")]
    pub update_repo: String,
    #[serde(default = "default_true")]
    pub adaptive_album_color: bool,
    #[serde(default = "default_true")]
    pub show_spinning_vinyl: bool,
    #[serde(default = "default_true")]
    pub cinematic_multi_line: bool,
    #[serde(default = "default_auto")]
    pub visualizer_style: String,
    #[serde(default)]
    pub glass_backdrop: bool,
    #[serde(default = "default_auto")]
    pub word_highlight_override: String,
    #[serde(default = "default_one")]
    pub particle_density: f32,
    #[serde(default)]
    pub font_family_override: String,
    #[serde(default)]
    pub auto_hide_on_pause: bool,
    #[serde(default = "default_sleep_minutes")]
    pub sleep_after_pause_min: u32,
    #[serde(default = "default_true")]
    pub adaptive_fps: bool,
    #[serde(default = "default_quality_preset")]
    pub quality_preset: String,
    #[serde(default = "default_auto")]
    pub scene_mode: String,
    #[serde(default = "default_auto")]
    pub text_effect: String,
    #[serde(default = "default_auto")]
    pub line_transition: String,
    #[serde(default = "default_true")]
    pub fx_shockwave: bool,
    #[serde(default = "default_true")]
    pub fx_bass_aura: bool,
    #[serde(default = "default_true")]
    pub fx_treble_sparkles: bool,
    #[serde(default = "default_true")]
    pub fx_beat_drop: bool,
    #[serde(default = "default_true")]
    pub fx_energy_curve: bool,
    #[serde(default = "default_intensity")]
    pub fx_intensity: f32,
    #[serde(default = "default_true")]
    pub fx_gradient_flow: bool,
    #[serde(default = "default_sub_intensity")]
    pub fx_gradient_flow_intensity: f32,
    #[serde(default)]
    pub fx_motion_trails: bool,
    #[serde(default = "default_sub_intensity")]
    pub fx_motion_trails_intensity: f32,
    #[serde(default = "default_true")]
    pub fx_soft_spotlight: bool,
    #[serde(default = "default_sub_intensity")]
    pub fx_soft_spotlight_intensity: f32,
    #[serde(default = "default_true")]
    pub fx_freq_particles: bool,
    #[serde(default = "default_sub_intensity")]
    pub fx_freq_particles_intensity: f32,
    #[serde(default = "default_true")]
    pub auto_quality: bool,
    #[serde(default)]
    pub readability_mode: bool,
    #[serde(default)]
    pub motion_reduction: bool,
    #[serde(default)]
    pub custom_scenes: Vec<CustomScene>,
    pub demo_mode: bool,
    pub overlay_x: Option<i32>,
    pub overlay_y: Option<i32>,
    pub overlay_width: u32,
    pub overlay_height: u32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            placement_mode: PlacementMode::DesktopLayer,
            click_through: true,
            overlay_visible: true,
            active_preset_override: None,
            global_offset_ms: 0,
            scale: 1.0,
            opacity: 0.96,
            max_width_px: 1080,
            anchor: OverlayAnchor::BottomCenter,
            beat_reactivity: 1.0,
            show_upcoming_line: true,
            show_track_badge: true,
            monitor_index: 0,
            lastfm_api_key: String::new(),
            update_repo: default_update_repo(),
            adaptive_album_color: true,
            show_spinning_vinyl: true,
            cinematic_multi_line: true,
            visualizer_style: "auto".to_string(),
            glass_backdrop: false,
            word_highlight_override: "auto".to_string(),
            particle_density: 1.0,
            font_family_override: String::new(),
            auto_hide_on_pause: false,
            sleep_after_pause_min: default_sleep_minutes(),
            adaptive_fps: true,
            quality_preset: default_quality_preset(),
            scene_mode: "auto".to_string(),
            text_effect: "auto".to_string(),
            line_transition: "auto".to_string(),
            fx_shockwave: true,
            fx_bass_aura: true,
            fx_treble_sparkles: true,
            fx_beat_drop: true,
            fx_energy_curve: true,
            fx_intensity: default_intensity(),
            fx_gradient_flow: true,
            fx_gradient_flow_intensity: default_sub_intensity(),
            fx_motion_trails: false,
            fx_motion_trails_intensity: default_sub_intensity(),
            fx_soft_spotlight: true,
            fx_soft_spotlight_intensity: default_sub_intensity(),
            fx_freq_particles: true,
            fx_freq_particles_intensity: default_sub_intensity(),
            auto_quality: true,
            readability_mode: false,
            motion_reduction: false,
            custom_scenes: Vec::new(),
            demo_mode: false,
            overlay_x: None,
            overlay_y: None,
            overlay_width: 1160,
            overlay_height: 340,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePreset {
    pub id: String,
    pub name: String,
    pub short_label: String,
    pub description: String,
    pub genre_tags: Vec<String>,
    pub font_family: String,
    pub secondary_font_family: String,
    pub font_weight: u16,
    pub font_size_px: u32,
    pub letter_spacing: String,
    pub line_height: f32,
    pub text_transform: String,
    pub text_align: String,
    pub primary_color: String,
    pub secondary_color: String,
    pub accent_color: String,
    pub glow_color: String,
    pub glow_strength: f32,
    pub shadow: String,
    pub backdrop_blur: u32,
    pub backdrop_color: String,
    pub animation_style: String,
    pub enter_duration_ms: u32,
    pub bass_shake_px: f32,
    pub bass_scale: f32,
    pub beat_glow_boost: f32,
    pub word_highlight_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackCacheEntry {
    pub track_key: String,
    pub offset_ms: i64,
    pub selected_lyric_id: Option<String>,
    pub locked_preset_id: Option<String>,
    pub cached_genre: Option<GenreInfo>,
    pub cached_lyrics: Option<Vec<LyricCandidate>>,
    pub updated_at_epoch: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullStatePayload {
    pub track: Option<TrackSnapshot>,
    pub candidates: Vec<LyricCandidate>,
    pub selected_lyric_id: Option<String>,
    pub track_offset_ms: i64,
    pub genre: GenreInfo,
    pub active_preset_id: String,
    pub config: AppConfig,
    pub presets: Vec<ThemePreset>,
    pub monitors: Vec<MonitorInfo>,
    pub lyrics_loading: bool,
    pub status_message: String,
    pub album_art_data_url: Option<String>,
    pub album_accent_color: Option<String>,
    #[serde(default)]
    pub album_palette: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_notes: String,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessStats {
    pub cpu_percent: f32,
    pub memory_mb: f32,
}
