pub mod audio_wasapi;
pub mod cache;
pub mod genre;
pub mod gsmtc;
pub mod lrc;
pub mod metadata;
pub mod models;
pub mod presets;
pub mod updater;
pub mod win_overlay;

use crate::cache::{app_data_dir, Store};
use crate::genre::{classify_from_audio, detect_genre};
use crate::lrc::fetch_lrclib_candidates;
use crate::models::{
    AppConfig, AudioMetrics, FullStatePayload, GenreInfo, LyricCandidate, MonitorInfo,
    OverlayAnchor, PlacementMode, ProcessStats, ThemePreset, TrackSnapshot, UpdateCheckResult,
};
use crate::presets::{default_presets, load_presets, save_presets};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

struct InnerState {
    data_dir: PathBuf,
    store: Store,
    config: AppConfig,
    presets: Vec<ThemePreset>,
    monitors: Vec<MonitorInfo>,
    track: Option<TrackSnapshot>,
    candidates: Vec<LyricCandidate>,
    selected_lyric_id: Option<String>,
    track_offset_ms: i64,
    genre: GenreInfo,
    lyrics_loading: bool,
    status_message: String,
    album_art_data_url: Option<String>,
    album_accent_color: Option<String>,
    album_palette: Vec<String>,
    active_fetch_seq: u64,
}

pub struct SharedState {
    inner: Mutex<InnerState>,
    audio_metrics: Arc<RwLock<AudioMetrics>>,
}

impl InnerState {
    fn resolve_active_preset_id(&self) -> String {
        if let Some(ref ov) = self.config.active_preset_override {
            if self.presets.iter().any(|p| p.id == *ov) {
                return ov.clone();
            }
        }
        if self.presets.iter().any(|p| p.id == self.genre.preset_id) {
            return self.genre.preset_id.clone();
        }
        self.presets
            .first()
            .map(|p| p.id.clone())
            .unwrap_or_else(|| "vpop-acoustic".to_string())
    }

    fn snapshot_payload(&self) -> FullStatePayload {
        FullStatePayload {
            track: self.track.clone(),
            candidates: self.candidates.clone(),
            selected_lyric_id: self.selected_lyric_id.clone(),
            track_offset_ms: self.track_offset_ms,
            genre: self.genre.clone(),
            active_preset_id: self.resolve_active_preset_id(),
            config: self.config.clone(),
            presets: self.presets.clone(),
            monitors: self.monitors.clone(),
            lyrics_loading: self.lyrics_loading,
            status_message: self.status_message.clone(),
            album_art_data_url: self.album_art_data_url.clone(),
            album_accent_color: self.album_accent_color.clone(),
            album_palette: self.album_palette.clone(),
        }
    }
}

fn emit_full_state(app: &AppHandle, payload: &FullStatePayload) {
    let _ = app.emit("state-updated", payload);
}

fn apply_overlay_from_config(app: &AppHandle, config: &AppConfig, monitors: &[MonitorInfo]) {
    if let Some(overlay) = app.get_webview_window("overlay") {
        if config.overlay_visible {
            let _ = overlay.show();
            win_overlay::apply_overlay_geometry(&overlay, config, monitors);
            win_overlay::apply_overlay_window_mode(
                &overlay,
                config.click_through,
                &config.placement_mode,
            );
        } else {
            let _ = overlay.hide();
        }
    }
}

fn show_control_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("control") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn get_full_state(state: State<'_, Arc<SharedState>>) -> Result<FullStatePayload, String> {
    let guard = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(guard.snapshot_payload())
}

#[tauri::command]
fn update_config(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    config: AppConfig,
) -> Result<FullStatePayload, String> {
    let (payload, monitors) = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config = config.clone();
        guard.store.save_config(&guard.config)?;
        (guard.snapshot_payload(), guard.monitors.clone())
    };
    apply_overlay_from_config(&app, &config, &monitors);
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn set_track_offset(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    offset_ms: i64,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        let clamped = offset_ms.clamp(-15_000, 15_000);
        guard.track_offset_ms = clamped;
        if let Some(track) = guard.track.clone() {
            guard.store.set_offset(&track.track_key, clamped);
        }
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn select_lyric_candidate(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    lyric_id: String,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.selected_lyric_id = Some(lyric_id.clone());
        if let Some(track) = guard.track.clone() {
            guard
                .store
                .set_selected_lyric(&track.track_key, Some(lyric_id));
        }
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
async fn search_lyrics_manual(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    title: String,
    artist: String,
) -> Result<FullStatePayload, String> {
    let duration_ms = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.lyrics_loading = true;
        guard.status_message = format!("Đang tìm lyric: {} — {}", title, artist);
        let p = guard.snapshot_payload();
        emit_full_state(&app, &p);
        guard.track.as_ref().map(|t| t.duration_ms).unwrap_or(0)
    };

    let candidates = fetch_lrclib_candidates(&title, &artist, duration_ms).await;

    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.lyrics_loading = false;
        let first_id = candidates.first().map(|c| c.id.clone());
        guard.candidates = candidates.clone();
        guard.selected_lyric_id = first_id.clone();
        guard.status_message = if candidates.is_empty() {
            "Không tìm thấy bản lyric phù hợp trên LRCLIB.".to_string()
        } else {
            format!("Tìm thấy {} bản lyric.", candidates.len())
        };
        if let Some(track) = guard.track.clone() {
            guard.store.cache_lyrics(&track.track_key, candidates);
            guard.store.set_selected_lyric(&track.track_key, first_id);
        }
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn import_local_lrc(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    lrc_content: String,
    label: Option<String>,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        let track_name = guard
            .track
            .as_ref()
            .map(|t| t.clean_title.clone())
            .unwrap_or_else(|| "Custom Track".to_string());
        let artist_name = guard
            .track
            .as_ref()
            .map(|t| t.clean_artist.clone())
            .unwrap_or_default();
        let id = format!("local:{}", chrono::Utc::now().timestamp_millis());
        let cand = LyricCandidate {
            id: id.clone(),
            track_name: label.unwrap_or(track_name),
            artist_name,
            album_name: "Imported LRC".to_string(),
            duration_sec: None,
            synced_lyrics: Some(lrc_content),
            plain_lyrics: None,
            instrumental: false,
            score: 120.0,
            source: "local".to_string(),
        };
        guard.candidates.insert(0, cand);
        guard.selected_lyric_id = Some(id.clone());
        if let Some(track) = guard.track.clone() {
            let cands = guard.candidates.clone();
            guard.store.cache_lyrics(&track.track_key, cands);
            guard.store.set_selected_lyric(&track.track_key, Some(id));
        }
        guard.status_message = "Đã nạp file LRC tùy chỉnh.".to_string();
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn set_preset_override(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    preset_id: Option<String>,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.active_preset_override = preset_id;
        guard.store.save_config(&guard.config)?;
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn lock_track_preset(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    preset_id: Option<String>,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        if let Some(track) = guard.track.clone() {
            guard
                .store
                .set_locked_preset(&track.track_key, preset_id.clone());
            if let Some(pid) = preset_id {
                let label = guard
                    .presets
                    .iter()
                    .find(|p| p.id == pid)
                    .map(|p| p.name.clone())
                    .unwrap_or_else(|| pid.clone());
                guard.genre = GenreInfo {
                    preset_id: pid,
                    genre_label: label,
                    confidence: 1.0,
                    source: "override".to_string(),
                    raw_tags: vec!["Locked for track".to_string()],
                    locked: true,
                };
            } else {
                guard.genre.locked = false;
            }
        }
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn save_theme_presets(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    presets: Vec<ThemePreset>,
) -> Result<FullStatePayload, String> {
    if presets.is_empty() {
        return Err("Danh sách preset không được để trống.".to_string());
    }
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        save_presets(&guard.data_dir, &presets)?;
        guard.presets = presets.clone();
        guard.snapshot_payload()
    };
    refresh_tray_menu(&app, &presets);
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn reset_theme_presets(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
) -> Result<FullStatePayload, String> {
    let (payload, defaults) = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        let defaults = default_presets();
        save_presets(&guard.data_dir, &defaults)?;
        guard.presets = defaults.clone();
        (guard.snapshot_payload(), defaults)
    };
    refresh_tray_menu(&app, &defaults);
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn toggle_click_through(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
) -> Result<FullStatePayload, String> {
    let (payload, config, monitors) = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.click_through = !guard.config.click_through;
        let _ = guard.store.save_config(&guard.config);
        (
            guard.snapshot_payload(),
            guard.config.clone(),
            guard.monitors.clone(),
        )
    };
    apply_overlay_from_config(&app, &config, &monitors);
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn toggle_overlay_visibility(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
) -> Result<FullStatePayload, String> {
    let (payload, config, monitors) = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.overlay_visible = !guard.config.overlay_visible;
        let _ = guard.store.save_config(&guard.config);
        (
            guard.snapshot_payload(),
            guard.config.clone(),
            guard.monitors.clone(),
        )
    };
    apply_overlay_from_config(&app, &config, &monitors);
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn save_custom_overlay_bounds(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
) -> Result<FullStatePayload, String> {
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "Overlay window not found".to_string())?;
    let pos = overlay.outer_position().map_err(|e| e.to_string())?;
    let size = overlay.outer_size().map_err(|e| e.to_string())?;

    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.anchor = OverlayAnchor::Custom;
        guard.config.overlay_x = Some(pos.x);
        guard.config.overlay_y = Some(pos.y);
        guard.config.overlay_width = size.width;
        guard.config.overlay_height = size.height;
        guard.store.save_config(&guard.config)?;
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn open_control_window(app: AppHandle) {
    show_control_window(&app);
}

#[tauri::command]
fn refresh_monitors(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.monitors = win_overlay::enumerate_monitors();
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

#[tauri::command]
fn get_process_stats() -> ProcessStats {
    win_overlay::sample_process_stats()
}

#[tauri::command]
async fn check_for_updates(
    state: State<'_, Arc<SharedState>>,
    repo_override: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let repo = match repo_override {
        Some(r) if !r.trim().is_empty() => r,
        _ => {
            let guard = state.inner.lock().map_err(|e| e.to_string())?;
            guard.config.update_repo.clone()
        }
    };
    updater::check_github_release(&repo).await
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
) -> Result<String, String> {
    let dest = updater::download_and_launch_installer(&download_url, &asset_name).await?;
    let path_str = dest.to_string_lossy().to_string();
    // Exit current instance so NSIS installer can overwrite lyric-pulse.exe cleanly
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(600)).await;
        app_clone.exit(0);
    });
    Ok(path_str)
}

#[tauri::command]
fn apply_demo_snapshot(
    app: AppHandle,
    state: State<'_, Arc<SharedState>>,
    track: TrackSnapshot,
    candidates: Vec<LyricCandidate>,
    genre: GenreInfo,
    status_message: String,
) -> Result<FullStatePayload, String> {
    let payload = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.demo_mode = true;
        guard.track = Some(track);
        guard.selected_lyric_id = candidates.first().map(|c| c.id.clone());
        guard.candidates = candidates;
        guard.track_offset_ms = 0;
        guard.genre = genre;
        guard.lyrics_loading = false;
        guard.status_message = status_message;
        guard.album_art_data_url = None;
        guard.album_accent_color = None;
        guard.album_palette.clear();
        let _ = guard.store.save_config(&guard.config);
        guard.snapshot_payload()
    };
    emit_full_state(&app, &payload);
    Ok(payload)
}

fn adjust_offset_delta(app: &AppHandle, shared: &Arc<SharedState>, delta_ms: i64) {
    let payload = {
        let Ok(mut guard) = shared.inner.lock() else {
            return;
        };
        if guard.track.is_some() {
            guard.track_offset_ms = (guard.track_offset_ms + delta_ms).clamp(-15_000, 15_000);
            if let Some(t) = guard.track.clone() {
                let off = guard.track_offset_ms;
                guard.store.set_offset(&t.track_key, off);
            }
        } else {
            guard.config.global_offset_ms =
                (guard.config.global_offset_ms + delta_ms).clamp(-15_000, 15_000);
            let _ = guard.store.save_config(&guard.config);
        }
        guard.snapshot_payload()
    };
    emit_full_state(app, &payload);
}

fn build_tray_menu(
    app: &AppHandle,
    presets: &[ThemePreset],
) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let open_item = MenuItemBuilder::with_id("open_control", "Mở Control Center").build(app)?;
    let toggle_vis =
        MenuItemBuilder::with_id("toggle_vis", "Hiện / Ẩn Overlay  (Ctrl+Shift+H)").build(app)?;
    let toggle_drag = MenuItemBuilder::with_id(
        "toggle_drag",
        "Bật/Tắt Di chuyển Overlay  (Ctrl+Shift+L)",
    )
    .build(app)?;

    let place_desktop =
        MenuItemBuilder::with_id("place_desktop", "Desktop Layer (Giữ Live Wallpaper)")
            .build(app)?;
    let place_top =
        MenuItemBuilder::with_id("place_top", "Always on Top (Nổi xuyên chuột)").build(app)?;
    let placement_sub = SubmenuBuilder::new(app, "Chế độ lớp phủ")
        .item(&place_desktop)
        .item(&place_top)
        .build()?;

    let p_auto = MenuItemBuilder::with_id("preset:auto", "Auto (Genre-Aware)").build(app)?;
    let mut preset_builder = SubmenuBuilder::new(app, "Đổi Preset nhanh")
        .item(&p_auto)
        .separator();
    for preset in presets {
        let item = MenuItemBuilder::with_id(format!("preset:{}", preset.id), &preset.name)
            .build(app)?;
        preset_builder = preset_builder.item(&item);
    }
    let preset_sub = preset_builder.build()?;

    let off_m500 = MenuItemBuilder::with_id("offset:-500", "Sớm hơn -500 ms").build(app)?;
    let off_m100 = MenuItemBuilder::with_id("offset:-100", "Sớm hơn -100 ms").build(app)?;
    let off_reset = MenuItemBuilder::with_id("offset:0", "Đặt lại 0 ms").build(app)?;
    let off_p100 = MenuItemBuilder::with_id("offset:+100", "Trễ hơn +100 ms").build(app)?;
    let off_p500 = MenuItemBuilder::with_id("offset:+500", "Trễ hơn +500 ms").build(app)?;
    let offset_sub = SubmenuBuilder::new(app, "Chỉnh lệch nhịp (Offset)")
        .item(&off_m500)
        .item(&off_m100)
        .item(&off_reset)
        .item(&off_p100)
        .item(&off_p500)
        .build()?;

    let quit_item = MenuItemBuilder::with_id("quit", "Thoát LyricPulse").build(app)?;

    MenuBuilder::new(app)
        .item(&open_item)
        .separator()
        .item(&toggle_vis)
        .item(&toggle_drag)
        .item(&placement_sub)
        .separator()
        .item(&preset_sub)
        .item(&offset_sub)
        .separator()
        .item(&quit_item)
        .build()
}

fn refresh_tray_menu(app: &AppHandle, presets: &[ThemePreset]) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        if let Ok(menu) = build_tray_menu(app, presets) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn setup_tray(app: &AppHandle, shared: Arc<SharedState>) -> tauri::Result<()> {
    let initial_presets = shared
        .inner
        .lock()
        .map(|g| g.presets.clone())
        .unwrap_or_else(|_| default_presets());
    let menu = build_tray_menu(app, &initial_presets)?;

    let tray_icon = Image::from_bytes(include_bytes!("../icons/tray.png"))
        .or_else(|_| Image::from_bytes(include_bytes!("../icons/32x32.png")))?;

    let shared_for_menu = shared.clone();
    TrayIconBuilder::with_id("main-tray")
        .icon(tray_icon)
        .tooltip("LyricPulse — Desktop Genre-Aware Lyric Overlay")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_control_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app, event| {
            let id = event.id().as_ref();
            match id {
                "open_control" => show_control_window(app),
                "toggle_vis" => {
                    if let Ok(mut g) = shared_for_menu.inner.lock() {
                        g.config.overlay_visible = !g.config.overlay_visible;
                        let _ = g.store.save_config(&g.config);
                        let cfg = g.config.clone();
                        let mons = g.monitors.clone();
                        let payload = g.snapshot_payload();
                        drop(g);
                        apply_overlay_from_config(app, &cfg, &mons);
                        emit_full_state(app, &payload);
                    }
                }
                "toggle_drag" => {
                    if let Ok(mut g) = shared_for_menu.inner.lock() {
                        g.config.click_through = !g.config.click_through;
                        let _ = g.store.save_config(&g.config);
                        let cfg = g.config.clone();
                        let mons = g.monitors.clone();
                        let payload = g.snapshot_payload();
                        drop(g);
                        apply_overlay_from_config(app, &cfg, &mons);
                        emit_full_state(app, &payload);
                    }
                }
                "place_desktop" | "place_top" => {
                    if let Ok(mut g) = shared_for_menu.inner.lock() {
                        g.config.placement_mode = if id == "place_top" {
                            PlacementMode::AlwaysOnTop
                        } else {
                            PlacementMode::DesktopLayer
                        };
                        let _ = g.store.save_config(&g.config);
                        let cfg = g.config.clone();
                        let mons = g.monitors.clone();
                        let payload = g.snapshot_payload();
                        drop(g);
                        apply_overlay_from_config(app, &cfg, &mons);
                        emit_full_state(app, &payload);
                    }
                }
                "offset:-500" => adjust_offset_delta(app, &shared_for_menu, -500),
                "offset:-100" => adjust_offset_delta(app, &shared_for_menu, -100),
                "offset:+100" => adjust_offset_delta(app, &shared_for_menu, 100),
                "offset:+500" => adjust_offset_delta(app, &shared_for_menu, 500),
                "offset:0" => {
                    if let Ok(mut g) = shared_for_menu.inner.lock() {
                        g.track_offset_ms = 0;
                        if let Some(t) = g.track.clone() {
                            g.store.set_offset(&t.track_key, 0);
                        }
                        let payload = g.snapshot_payload();
                        drop(g);
                        emit_full_state(app, &payload);
                    }
                }
                "quit" => app.exit(0),
                other if other.starts_with("preset:") => {
                    let preset_slug = &other["preset:".len()..];
                    if let Ok(mut g) = shared_for_menu.inner.lock() {
                        g.config.active_preset_override = if preset_slug == "auto" {
                            None
                        } else {
                            Some(preset_slug.to_string())
                        };
                        let _ = g.store.save_config(&g.config);
                        let payload = g.snapshot_payload();
                        drop(g);
                        emit_full_state(app, &payload);
                    }
                }
                _ => {}
            }
        })
        .build(app)?;

    Ok(())
}

fn setup_shortcuts(app: &AppHandle, shared: Arc<SharedState>) {
    let sc_vis = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyH);
    let sc_drag = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyL);
    let sc_off_minus = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowLeft);
    let sc_off_plus = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowRight);

    let s1 = shared.clone();
    let _ = app.global_shortcut().on_shortcut(sc_vis, move |app, _sc, ev| {
        if ev.state == ShortcutState::Pressed {
            if let Ok(mut g) = s1.inner.lock() {
                g.config.overlay_visible = !g.config.overlay_visible;
                let _ = g.store.save_config(&g.config);
                let cfg = g.config.clone();
                let mons = g.monitors.clone();
                let payload = g.snapshot_payload();
                drop(g);
                apply_overlay_from_config(app, &cfg, &mons);
                emit_full_state(app, &payload);
            }
        }
    });

    let s2 = shared.clone();
    let _ = app.global_shortcut().on_shortcut(sc_drag, move |app, _sc, ev| {
        if ev.state == ShortcutState::Pressed {
            if let Ok(mut g) = s2.inner.lock() {
                g.config.click_through = !g.config.click_through;
                let _ = g.store.save_config(&g.config);
                let cfg = g.config.clone();
                let mons = g.monitors.clone();
                let payload = g.snapshot_payload();
                drop(g);
                apply_overlay_from_config(app, &cfg, &mons);
                emit_full_state(app, &payload);
            }
        }
    });

    let s3 = shared.clone();
    let _ = app
        .global_shortcut()
        .on_shortcut(sc_off_minus, move |app, _sc, ev| {
            if ev.state == ShortcutState::Pressed {
                adjust_offset_delta(app, &s3, -100);
            }
        });

    let s4 = shared.clone();
    let _ = app
        .global_shortcut()
        .on_shortcut(sc_off_plus, move |app, _sc, ev| {
            if ev.state == ShortcutState::Pressed {
                adjust_offset_delta(app, &s4, 100);
            }
        });
}

fn spawn_background_loops(app: AppHandle, shared: Arc<SharedState>) {
    // 1. Audio telemetry emitter (~30 Hz) + dynamic audio-fallback genre upgrade
    let app_audio = app.clone();
    let shared_audio = shared.clone();
    tauri::async_runtime::spawn(async move {
        let mut tick_count: u64 = 0;
        let mut interval = tokio::time::interval(Duration::from_millis(33));
        loop {
            interval.tick().await;
            tick_count += 1;
            let metrics = shared_audio
                .audio_metrics
                .read()
                .map(|m| m.clone())
                .unwrap_or_default();

            let should_emit_audio = shared_audio
                .inner
                .lock()
                .map(|g| {
                    g.config.overlay_visible
                        && (g.config.demo_mode
                            || g.track.as_ref().map(|t| t.is_playing).unwrap_or(false))
                })
                .unwrap_or(false);

            if metrics.active && should_emit_audio {
                let _ = app_audio.emit("audio-metrics", &metrics);
            }

            // Every ~4 seconds, if current track genre was still "default" (missing tags),
            // apply WASAPI BPM/Bass classification automatically.
            if tick_count % 120 == 0 && metrics.active && metrics.bpm > 45.0 {
                let upgraded = {
                    let Ok(mut g) = shared_audio.inner.lock() else {
                        continue;
                    };
                    if !g.genre.locked
                        && g.config.active_preset_override.is_none()
                        && (g.genre.source == "default" || g.genre.source == "audio-bpm-bass")
                    {
                        if let Some(audio_genre) = classify_from_audio(&metrics) {
                            if audio_genre.preset_id != g.genre.preset_id {
                                g.genre = audio_genre;
                                Some(g.snapshot_payload())
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some(payload) = upgraded {
                    emit_full_state(&app_audio, &payload);
                }
            }
        }
    });

    // 2. Gentle DesktopLayer z-order guard (never touches WorkerW)
    let app_z = app.clone();
    let shared_z = shared.clone();
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(1500));
        loop {
            interval.tick().await;
            let should_guard = {
                let Ok(g) = shared_z.inner.lock() else {
                    continue;
                };
                g.config.overlay_visible
                    && g.config.click_through
                    && g.config.placement_mode == PlacementMode::DesktopLayer
            };
            if should_guard {
                if let Some(overlay) = app_z.get_webview_window("overlay") {
                    win_overlay::reinforce_desktop_layer(&overlay, &PlacementMode::DesktopLayer);
                }
            }
        }
    });

    // 3. Windows GSMTC media session poller (400ms interval)
    let app_media = app.clone();
    let shared_media = shared.clone();
    tauri::async_runtime::spawn(async move {
        let mut last_track_key = String::new();
        let mut last_playing = false;
        let mut last_pos_ms: i64 = -1;
        let mut interval = tokio::time::interval(Duration::from_millis(400));

        loop {
            interval.tick().await;
            let demo_mode = shared_media
                .inner
                .lock()
                .map(|g| g.config.demo_mode)
                .unwrap_or(false);
            if demo_mode {
                continue;
            }

            let raw_opt = tokio::task::spawn_blocking(gsmtc::poll_current_media)
                .await
                .ok()
                .flatten();

            let Some(raw) = raw_opt else {
                continue;
            };
            let (snap, title_hints) = raw.into_track_snapshot();

            if snap.track_key != last_track_key {
                last_track_key = snap.track_key.clone();
                last_playing = snap.is_playing;
                last_pos_ms = snap.position_ms;

                // Load any cached track preferences & prepare async fetch
                let (seq, cached_lyrics, cached_genre, lastfm_key, presets_copy) = {
                    let Ok(mut g) = shared_media.inner.lock() else {
                        continue;
                    };
                    g.active_fetch_seq += 1;
                    let seq = g.active_fetch_seq;
                    g.track = Some(snap.clone());
                    g.album_art_data_url = None;
                    g.album_accent_color = None;
                    g.album_palette.clear();

                    let cached_entry = g.store.get(&snap.track_key).cloned();
                    g.track_offset_ms = cached_entry.as_ref().map(|e| e.offset_ms).unwrap_or(0);
                    g.selected_lyric_id =
                        cached_entry.as_ref().and_then(|e| e.selected_lyric_id.clone());

                    let locked_preset = cached_entry
                        .as_ref()
                        .and_then(|e| e.locked_preset_id.clone());
                    let cached_genre = if let Some(pid) = locked_preset {
                        let label = g
                            .presets
                            .iter()
                            .find(|p| p.id == pid)
                            .map(|p| p.name.clone())
                            .unwrap_or_else(|| pid.clone());
                        Some(GenreInfo {
                            preset_id: pid,
                            genre_label: label,
                            confidence: 1.0,
                            source: "override".to_string(),
                            raw_tags: vec!["Locked for track".to_string()],
                            locked: true,
                        })
                    } else {
                        cached_entry.as_ref().and_then(|e| e.cached_genre.clone())
                    };

                    let cached_lyrics = cached_entry.and_then(|e| e.cached_lyrics);

                    if let Some(ref cands) = cached_lyrics {
                        g.candidates = cands.clone();
                        if g.selected_lyric_id.is_none() {
                            g.selected_lyric_id = cands.first().map(|c| c.id.clone());
                        }
                        g.lyrics_loading = false;
                        g.status_message = format!("Đã tải lyric từ cache ({} bản).", cands.len());
                    } else {
                        g.candidates.clear();
                        g.lyrics_loading = true;
                        g.status_message = format!("Đang tìm lyric cho {}...", snap.clean_title);
                    }

                    if let Some(ref cg) = cached_genre {
                        g.genre = cg.clone();
                    } else {
                        // Reset previous track's genre lock & source so the new track is always classified freshly
                        g.genre.locked = false;
                        g.genre.confidence = 0.0;
                        g.genre.source = "pending".to_string();
                        g.genre.genre_label = "Đang nhận diện thể loại...".to_string();
                        g.genre.raw_tags.clear();
                    }

                    let payload = g.snapshot_payload();
                    let lfm = g.config.lastfm_api_key.clone();
                    let pr = g.presets.clone();
                    drop(g);
                    emit_full_state(&app_media, &payload);
                    (seq, cached_lyrics, cached_genre, lfm, pr)
                };

                // Fetch album art thumbnail & adaptive accent color in the background (non-blocking)
                {
                    let app_art = app_media.clone();
                    let shared_art = shared_media.clone();
                    tauri::async_runtime::spawn(async move {
                        let visuals = tokio::task::spawn_blocking(gsmtc::fetch_current_album_visuals)
                            .await
                            .ok()
                            .flatten();
                        if let Some((art_url, accent_hex, palette)) = visuals {
                            let payload_opt = {
                                let Ok(mut g) = shared_art.inner.lock() else {
                                    return;
                                };
                                if g.active_fetch_seq != seq {
                                    return;
                                }
                                g.album_art_data_url = Some(art_url);
                                g.album_accent_color = Some(accent_hex);
                                g.album_palette = palette;
                                Some(g.snapshot_payload())
                            };
                            if let Some(p) = payload_opt {
                                emit_full_state(&app_art, &p);
                            }
                        }
                    });
                }

                // Fetch lyrics & genre independently so lyrics appear immediately without waiting for genre APIs
                if cached_lyrics.is_none() {
                    let app_lyr = app_media.clone();
                    let shared_lyr = shared_media.clone();
                    let snap_lyr = snap.clone();
                    tauri::async_runtime::spawn(async move {
                        let cands = fetch_lrclib_candidates(
                            &snap_lyr.clean_title,
                            &snap_lyr.clean_artist,
                            snap_lyr.duration_ms,
                        )
                        .await;

                        let payload_opt = {
                            let Ok(mut g) = shared_lyr.inner.lock() else {
                                return;
                            };
                            if g.active_fetch_seq != seq {
                                return; // Stale fetch for an earlier track
                            }
                            g.lyrics_loading = false;
                            let first_id = cands.first().map(|c| c.id.clone());
                            g.candidates = cands.clone();
                            if g.selected_lyric_id.is_none() {
                                g.selected_lyric_id = first_id;
                            }
                            g.status_message = if cands.is_empty() {
                                "Không có lyric trên LRCLIB — thử Tìm thủ công hoặc nạp LRC."
                                    .to_string()
                            } else {
                                format!("Đã đồng bộ {} bản lyric từ LRCLIB.", cands.len())
                            };
                            if !cands.is_empty() {
                                g.store.cache_lyrics(&snap_lyr.track_key, cands);
                            }
                            Some(g.snapshot_payload())
                        };
                        if let Some(p) = payload_opt {
                            emit_full_state(&app_lyr, &p);
                        }
                    });
                }

                if cached_genre.is_none() {
                    let app_gen = app_media.clone();
                    let shared_gen = shared_media.clone();
                    let snap_gen = snap.clone();
                    tauri::async_runtime::spawn(async move {
                        let audio_snap = shared_gen
                            .audio_metrics
                            .read()
                            .map(|m| m.clone())
                            .unwrap_or_default();

                        let genre_res = detect_genre(
                            &snap_gen.clean_title,
                            &snap_gen.clean_artist,
                            &title_hints,
                            &lastfm_key,
                            &audio_snap,
                            &presets_copy,
                        )
                        .await;

                        let payload_opt = {
                            let Ok(mut g) = shared_gen.inner.lock() else {
                                return;
                            };
                            if g.active_fetch_seq != seq {
                                return;
                            }
                            if !g.genre.locked {
                                // Low-confidence guard: only replace an already known genre if confidence >= 0.55
                                if genre_res.confidence >= 0.55
                                    || g.genre.source == "default"
                                    || g.genre.source == "pending"
                                {
                                    if genre_res.source != "default" {
                                        g.store
                                            .cache_genre(&snap_gen.track_key, genre_res.clone());
                                    }
                                    g.genre = genre_res;
                                    Some(g.snapshot_payload())
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        };
                        if let Some(p) = payload_opt {
                            emit_full_state(&app_gen, &p);
                        }
                    });
                }
            } else {
                // Same track: update playback state & emit lightweight timeline sync on play/pause or seek drift
                let pos_drift = (snap.position_ms - last_pos_ms).abs();
                let should_sync = snap.is_playing != last_playing || pos_drift > 700;
                last_playing = snap.is_playing;
                last_pos_ms = snap.position_ms;

                if let Ok(mut g) = shared_media.inner.lock() {
                    g.track = Some(snap.clone());
                }
                if should_sync {
                    let _ = app_media.emit("playback-tick", &snap);
                }
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let Some(_single_instance_guard) = win_overlay::acquire_single_instance_lock() else {
        return;
    };

    let data_dir = app_data_dir();
    let store = Store::load(data_dir.clone());
    let config = store.load_config();
    let loaded_presets = load_presets(&data_dir);
    let monitors = win_overlay::enumerate_monitors();

    let audio_metrics = Arc::new(RwLock::new(AudioMetrics::default()));
    audio_wasapi::spawn_wasapi_loopback_thread(audio_metrics.clone());

    let shared = Arc::new(SharedState {
        inner: Mutex::new(InnerState {
            data_dir,
            store,
            config: config.clone(),
            presets: loaded_presets,
            monitors: monitors.clone(),
            track: None,
            candidates: Vec::new(),
            selected_lyric_id: None,
            track_offset_ms: 0,
            genre: GenreInfo {
                preset_id: "vpop-acoustic".to_string(),
                genre_label: "Chờ nhạc phát...".to_string(),
                confidence: 0.0,
                source: "default".to_string(),
                raw_tags: Vec::new(),
                locked: false,
            },
            lyrics_loading: false,
            status_message: "Đang lắng nghe Windows Media Session (Spotify, YouTube, trình phát nhạc)...".to_string(),
            album_art_data_url: None,
            album_accent_color: None,
            album_palette: Vec::new(),
            active_fetch_seq: 0,
        }),
        audio_metrics,
    });

    let shared_setup = shared.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(shared)
        .invoke_handler(tauri::generate_handler![
            get_full_state,
            update_config,
            set_track_offset,
            select_lyric_candidate,
            search_lyrics_manual,
            import_local_lrc,
            set_preset_override,
            lock_track_preset,
            save_theme_presets,
            reset_theme_presets,
            toggle_click_through,
            toggle_overlay_visibility,
            save_custom_overlay_bounds,
            open_control_window,
            refresh_monitors,
            apply_demo_snapshot,
            get_process_stats,
            check_for_updates,
            download_and_install_update,
        ])
        .on_window_event(|window, event| {
            // Closing Control Center hides it to system tray instead of killing the overlay
            if window.label() == "control" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(move |app| {
            let handle = app.handle();
            apply_overlay_from_config(handle, &config, &monitors);
            let _ = setup_tray(handle, shared_setup.clone());
            setup_shortcuts(handle, shared_setup.clone());
            spawn_background_loops(handle.clone(), shared_setup.clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running LyricPulse");
}
