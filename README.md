# LyricPulse — Desktop Genre-Aware Kinetic Lyric Overlay (Windows)

Lớp phủ lời bài hát trong suốt, xuyên chuột (**click-through**) dành cho Windows PC, hoạt động song song với **Live Wallpaper** có sẵn (Wallpaper Engine, Lively Wallpaper…) mà **không thay thế hình nền hay can thiệp WorkerW**. Tự biến hóa font chữ, màu sắc, glow và chuyển động kinetic theo từng thể loại nhạc (Rap/Hip-Hop, Ballad/Nhạc tình, EDM, Chill/Lo-fi, Rock, V-Pop/Acoustic) — hỗ trợ cả **Spotify, Apple Music, trình phát nhạc lẫn YouTube trên trình duyệt**.

---

## Tính năng chính

1. **Giữ nguyên Live Wallpaper hiện tại**
   - Cửa sổ trong suốt Win32 với `WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`.
   - 2 chế độ lớp phủ chuyển nhanh từ System Tray hoặc Control Center:
     - **Desktop Layer**: Nằm ngay trên Live Wallpaper và dưới các cửa sổ làm việc, không chạm tới `WorkerW`.
     - **Always on Top**: Nổi xuyên chuột trên mọi ứng dụng mà không cản click hay cướp focus.
   - Nhấn `Ctrl + Shift + L` để tạm mở khóa xuyên chuột, kéo đặt vị trí tự do rồi khóa lại.

2. **Tự biến hóa giao diện theo thể loại (Genre-Aware Presets)**
   - 6 JSON Theme Presets tối ưu font có dấu tiếng Việt: **Rap / Hip-Hop**, **Ballad / Nhạc tình**, **EDM / Electronic**, **Chill / Lo-fi / R&B**, **Rock / Indie / Metal**, **V-Pop / Pop / Acoustic**.
   - Tùy biến toàn bộ preset bằng trình chỉnh sửa JSON ngay trong Control Center (lưu tại `%APPDATA%\LyricPulse\presets.json`).

3. **Hỗ trợ YouTube & mọi trình phát nhạc Windows (GSMTC + Metadata Cleaner + LRCLIB)**
   - Bắt tên bài, nghệ sĩ và mốc thời gian trực tiếp từ **Windows GSMTC** (Spotify, YouTube trên Chrome/Edge/Firefox/Brave, YouTube Music, VLC, foobar2000…).
   - Làm sạch tự động tiêu đề YouTube (`(Official MV)`, `[4K Lyrics]`, `ft.`, `- Topic`, `| Channel`).
   - Tra lời bài hát đồng bộ (LRC & Enhanced word-level LRC) từ **LRCLIB** với danh sách bản lyric dự phòng + tìm thủ công + nạp file `.lrc` cục bộ.

4. **Chủ động xử lý lệch nhịp & nhận diện thể loại đa tầng**
   - Thanh chỉnh **Sync Offset (±ms)** và phím tắt nhanh `Ctrl + Shift + ←/→`, tự lưu cache riêng cho từng bài.
   - Nhận diện thể loại theo chuỗi: **Cache / Khóa theo bài → Gợi ý tiêu đề (Remix/Lo-fi/Rap) → Last.fm (tùy chọn) → iTunes Search (không cần API key) → MusicBrainz → WASAPI Loopback FFT (BPM + Bass)**.
   - **WASAPI Loopback + FFT thời gian thực**: đo Bass/Mid/High & BPM của hệ thống để làm chữ rung/sáng theo nhịp và đoán thể loại khi thiếu tag.

---

## Phím tắt toàn cục (Global Hotkeys)

| Phím tắt | Chức năng |
| --- | --- |
| `Ctrl + Shift + H` | Hiện / Ẩn lớp phủ Lyric |
| `Ctrl + Shift + L` | Bật / Tắt chế độ kéo đặt vị trí Overlay |
| `Ctrl + Shift + ←` | Chỉnh lệch nhịp sớm hơn `-100 ms` |
| `Ctrl + Shift + →` | Chỉnh lệch nhịp trễ hơn `+100 ms` |

Nhấn chuột phải vào biểu tượng **LyricPulse** dưới khay hệ thống (**System Tray**) để đổi preset nhanh, chỉnh offset, chuyển chế độ lớp phủ hoặc mở Control Center.

---

## Cài đặt & Build trên máy Windows

### Yêu cầu môi trường (nếu tự build từ mã nguồn)
- Windows 10/11 (có sẵn WebView2 Runtime)
- [Node.js 20+](https://nodejs.org/)
- [Rust (MSVC toolchain)](https://rustup.rs/) + Visual Studio C++ Build Tools

### Chạy bản phát triển (Dev)
```bash
npm install
npm run tauri dev
```

### Đóng gói file cài đặt Windows (`.exe` / NSIS)
```bash
npm run tauri build
```
File thực thi sẽ nằm tại:
- `src-tauri/target/release/lyric-pulse.exe` (chạy trực tiếp)
- `src-tauri/target/release/bundle/nsis/LyricPulse_0.1.0_x64-setup.exe` (bộ cài đặt)

---

## Dữ liệu & Cache cục bộ
Cấu hình, cache lyric/thể loại/offset theo từng bài và JSON Theme Presets được lưu tại:
- Windows: `%APPDATA%\LyricPulse\` (`config.json`, `track_cache.json`, `presets.json`)
