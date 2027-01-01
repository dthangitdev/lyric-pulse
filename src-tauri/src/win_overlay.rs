use crate::models::{AppConfig, MonitorInfo, OverlayAnchor, PlacementMode, ProcessStats};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

/// Samples current LyricPulse process CPU% and Working Set RAM (MB).
pub fn sample_process_stats() -> ProcessStats {
    #[cfg(target_os = "windows")]
    {
        win32_impl::sample_process_stats()
    }
    #[cfg(not(target_os = "windows"))]
    {
        ProcessStats {
            cpu_percent: 0.0,
            memory_mb: 0.0,
        }
    }
}

/// Holds the Windows named mutex for the lifetime of the app so only one overlay can run at a time.
pub struct SingleInstanceGuard {
    #[cfg(target_os = "windows")]
    _handle: isize,
}

/// Ensures only a single instance of LyricPulse runs at once.
/// Returns `None` if another instance is already active (and brings its Control Center to front).
pub fn acquire_single_instance_lock() -> Option<SingleInstanceGuard> {
    #[cfg(target_os = "windows")]
    {
        win32_impl::acquire_single_instance_lock()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Some(SingleInstanceGuard {})
    }
}

/// Enumerates connected display monitors (Win32 EnumDisplayMonitors on Windows).
pub fn enumerate_monitors() -> Vec<MonitorInfo> {
    #[cfg(target_os = "windows")]
    {
        win32_impl::enumerate_monitors()
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![MonitorInfo {
            index: 0,
            name: "Primary Display".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        }]
    }
}

/// Applies Win32 transparent, click-through, non-activating, tool-window extended styles
/// and positions the window in DesktopLayer (above Live Wallpaper, below normal apps, WITHOUT
/// modifying WorkerW) or AlwaysOnTop mode.
pub fn apply_overlay_window_mode(
    window: &WebviewWindow,
    click_through: bool,
    placement_mode: &PlacementMode,
) {
    let _ = window.set_ignore_cursor_events(click_through);
    let _ = window.set_skip_taskbar(true);
    let _ = window.set_always_on_top(*placement_mode == PlacementMode::AlwaysOnTop);

    #[cfg(target_os = "windows")]
    {
        win32_impl::apply_styles(window, click_through, placement_mode);
    }
}

/// Keeps the overlay cleanly behind normal windows while above the desktop wallpaper
/// without hijacking or replacing the Live Wallpaper's WorkerW surface.
pub fn reinforce_desktop_layer(window: &WebviewWindow, placement_mode: &PlacementMode) {
    #[cfg(target_os = "windows")]
    {
        if *placement_mode == PlacementMode::DesktopLayer {
            win32_impl::send_to_desktop_layer(window);
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, placement_mode);
    }
}

/// Positions and sizes the overlay window based on anchor preset and selected monitor.
pub fn apply_overlay_geometry(
    window: &WebviewWindow,
    config: &AppConfig,
    monitors: &[MonitorInfo],
) {
    let mon = monitors
        .get(config.monitor_index)
        .or_else(|| monitors.first())
        .cloned()
        .unwrap_or(MonitorInfo {
            index: 0,
            name: "Primary".into(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        });

    let width = config.overlay_width.clamp(520, mon.width.max(640) as u32);
    let height = config.overlay_height.clamp(200, mon.height.max(300) as u32);
    let _ = window.set_size(PhysicalSize::new(width, height));

    let (x, y) = match config.anchor {
        OverlayAnchor::Custom => {
            let fallback_x = mon.x + (mon.width - width as i32) / 2;
            let fallback_y = mon.y + mon.height - height as i32 - 84;
            let cx = config.overlay_x.unwrap_or(fallback_x);
            let cy = config.overlay_y.unwrap_or(fallback_y);

            // Multi-monitor / resolution resilience: verify saved custom coordinates intersect
            // at least one currently connected monitor; otherwise clamp back onto selected monitor.
            let is_on_any_monitor = monitors.iter().any(|m| {
                let right = cx + width as i32;
                let bottom = cy + height as i32;
                right > m.x + 80
                    && cx < m.x + m.width - 80
                    && bottom > m.y + 60
                    && cy < m.y + m.height - 60
            });
            if is_on_any_monitor {
                (cx, cy)
            } else {
                (fallback_x, fallback_y)
            }
        }
        OverlayAnchor::BottomCenter => (
            mon.x + (mon.width - width as i32) / 2,
            mon.y + mon.height - height as i32 - 84,
        ),
        OverlayAnchor::Center => (
            mon.x + (mon.width - width as i32) / 2,
            mon.y + (mon.height - height as i32) / 2,
        ),
        OverlayAnchor::TopCenter => (
            mon.x + (mon.width - width as i32) / 2,
            mon.y + 64,
        ),
        OverlayAnchor::BottomLeft => (
            mon.x + 64,
            mon.y + mon.height - height as i32 - 88,
        ),
    };

    let _ = window.set_position(PhysicalPosition::new(x, y));
}

#[cfg(target_os = "windows")]
mod win32_impl {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{
        GetLastError, BOOL, ERROR_ALREADY_EXISTS, FILETIME, HWND, LPARAM, RECT,
    };
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{
        CreateMutexW, GetCurrentProcess, GetProcessTimes,
    };
    use std::sync::Mutex;
    use std::time::Instant;

    struct CpuSample {
        proc_100ns: u64,
        wall: Instant,
    }

    static LAST_CPU: Mutex<Option<CpuSample>> = Mutex::new(None);

    fn filetime_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    pub fn sample_process_stats() -> ProcessStats {
        unsafe {
            let handle = GetCurrentProcess();

            let mut mem_mb = 0.0f32;
            let mut pmc = PROCESS_MEMORY_COUNTERS::default();
            pmc.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            if GetProcessMemoryInfo(handle, &mut pmc, pmc.cb).is_ok() {
                mem_mb = (pmc.WorkingSetSize as f64 / (1024.0 * 1024.0)) as f32;
            }

            let mut creation = FILETIME::default();
            let mut exit = FILETIME::default();
            let mut kernel = FILETIME::default();
            let mut user = FILETIME::default();
            let mut cpu_pct = 0.0f32;

            if GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user).is_ok() {
                let proc_100ns = filetime_to_u64(kernel) + filetime_to_u64(user);
                let now = Instant::now();
                let cpus = std::thread::available_parallelism()
                    .map(|n| n.get() as f64)
                    .unwrap_or(4.0);

                if let Ok(mut guard) = LAST_CPU.lock() {
                    if let Some(prev) = guard.as_ref() {
                        let dt_100ns = now.duration_since(prev.wall).as_secs_f64() * 10_000_000.0;
                        if dt_100ns > 1_000_000.0 && proc_100ns >= prev.proc_100ns {
                            let dp = (proc_100ns - prev.proc_100ns) as f64;
                            cpu_pct = ((dp / (dt_100ns * cpus)) * 100.0).clamp(0.0, 100.0) as f32;
                        }
                    }
                    *guard = Some(CpuSample {
                        proc_100ns,
                        wall: now,
                    });
                }
            }

            ProcessStats {
                cpu_percent: (cpu_pct * 10.0).round() / 10.0,
                memory_mb: (mem_mb * 10.0).round() / 10.0,
            }
        }
    }
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetWindowLongPtrW, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos,
        ShowWindow, GWL_EXSTYLE, HWND_BOTTOM, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_RESTORE, WS_EX_APPWINDOW, WS_EX_LAYERED,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    pub fn acquire_single_instance_lock() -> Option<SingleInstanceGuard> {
        let mutex_name: Vec<u16> = "Local\\LyricPulse_SingleInstance_v1\0"
            .encode_utf16()
            .collect();
        unsafe {
            let Ok(handle) = CreateMutexW(None, false, PCWSTR(mutex_name.as_ptr())) else {
                return Some(SingleInstanceGuard { _handle: 0 });
            };
            if GetLastError() == ERROR_ALREADY_EXISTS {
                let title: Vec<u16> = "LyricPulse — Control Center\0".encode_utf16().collect();
                if let Ok(hwnd) = FindWindowW(PCWSTR::null(), PCWSTR(title.as_ptr())) {
                    if !hwnd.0.is_null() {
                        let _ = ShowWindow(hwnd, SW_RESTORE);
                        let _ = SetForegroundWindow(hwnd);
                    }
                }
                return None;
            }
            Some(SingleInstanceGuard {
                _handle: handle.0 as isize,
            })
        }
    }

    pub fn apply_styles(
        window: &WebviewWindow,
        click_through: bool,
        placement_mode: &PlacementMode,
    ) {
        let Ok(hwnd_raw) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(hwnd_raw.0);

        unsafe {
            let mut ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            // Always layered, hidden from Alt-Tab/Taskbar, never steals focus when clicked/shown
            ex_style |= (WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0) as isize;
            ex_style &= !(WS_EX_APPWINDOW.0 as isize);

            if click_through {
                ex_style |= (WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0) as isize;
            } else {
                ex_style &= !((WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0) as isize);
            }

            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);

            let insert_after = match placement_mode {
                PlacementMode::AlwaysOnTop => HWND_TOPMOST,
                PlacementMode::DesktopLayer => HWND_BOTTOM,
            };

            let _ = SetWindowPos(
                hwnd,
                insert_after,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            );
        }
    }

    pub fn send_to_desktop_layer(window: &WebviewWindow) {
        let Ok(hwnd_raw) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(hwnd_raw.0);
        unsafe {
            // Keep overlay at HWND_BOTTOM (immediately above desktop wallpaper / WorkerW,
            // below normal application windows) without altering WorkerW ownership.
            let _ = SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    unsafe extern "system" fn monitor_enum_proc(
        hmonitor: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<MonitorInfo>);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmonitor, &mut info.monitorInfo as *mut _).as_bool() {
            let r = info.monitorInfo.rcMonitor;
            let len = info
                .szDevice
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(info.szDevice.len());
            let name = OsString::from_wide(&info.szDevice[..len])
                .to_string_lossy()
                .to_string();
            let is_primary = (info.monitorInfo.dwFlags & 1) != 0;
            let index = list.len();
            list.push(MonitorInfo {
                index,
                name: if is_primary {
                    format!("Display {} (Primary)", index + 1)
                } else {
                    format!("Display {} ({})", index + 1, name)
                },
                x: r.left,
                y: r.top,
                width: r.right - r.left,
                height: r.bottom - r.top,
                is_primary,
            });
        }
        BOOL(1)
    }

    pub fn enumerate_monitors() -> Vec<MonitorInfo> {
        let mut list: Vec<MonitorInfo> = Vec::new();
        unsafe {
            let _ = EnumDisplayMonitors(
                HDC::default(),
                None,
                Some(monitor_enum_proc),
                LPARAM(&mut list as *mut Vec<MonitorInfo> as isize),
            );
        }
        if list.is_empty() {
            list.push(MonitorInfo {
                index: 0,
                name: "Display 1 (Primary)".into(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                is_primary: true,
            });
        }
        list
    }
}
