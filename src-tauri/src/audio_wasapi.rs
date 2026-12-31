use crate::genre::classify_from_audio;
use crate::models::AudioMetrics;
use rustfft::{num_complex::Complex, FftPlanner};
use std::collections::VecDeque;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

const FFT_SIZE: usize = 2048;

pub struct AudioAnalyzer {
    fft: Arc<dyn rustfft::Fft<f32>>,
    hann: Vec<f32>,
    ring: VecDeque<f32>,
    prev_bass: f32,
    beat_pulse: f32,
    onset_times: VecDeque<Instant>,
    last_onset: Instant,
    smoothed_bpm: f32,
}

impl AudioAnalyzer {
    pub fn new() -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);
        let hann = (0..FFT_SIZE)
            .map(|i| {
                0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / (FFT_SIZE as f32 - 1.0)).cos())
            })
            .collect();

        Self {
            fft,
            hann,
            ring: VecDeque::with_capacity(FFT_SIZE * 2),
            prev_bass: 0.0,
            beat_pulse: 0.0,
            onset_times: VecDeque::with_capacity(64),
            last_onset: Instant::now() - Duration::from_secs(1),
            smoothed_bpm: 0.0,
        }
    }

    pub fn push_mono_samples(&mut self, samples: &[f32], sample_rate: u32) -> Option<AudioMetrics> {
        for &s in samples {
            if self.ring.len() >= FFT_SIZE {
                self.ring.pop_front();
            }
            self.ring.push_back(s);
        }
        if self.ring.len() < FFT_SIZE {
            return None;
        }

        let mut rms_acc = 0.0f32;
        let mut buf: Vec<Complex<f32>> = Vec::with_capacity(FFT_SIZE);
        for (i, &s) in self.ring.iter().enumerate() {
            rms_acc += s * s;
            buf.push(Complex::new(s * self.hann[i], 0.0));
        }
        let rms = (rms_acc / FFT_SIZE as f32).sqrt().clamp(0.0, 1.0);

        self.fft.process(&mut buf);

        let bin_hz = sample_rate as f32 / FFT_SIZE as f32;
        let mut bass_sum = 0.0f32;
        let mut bass_cnt = 0usize;
        let mut mid_sum = 0.0f32;
        let mut mid_cnt = 0usize;
        let mut high_sum = 0.0f32;
        let mut high_cnt = 0usize;

        for (i, c) in buf.iter().take(FFT_SIZE / 2).enumerate() {
            let freq = i as f32 * bin_hz;
            let mag = c.norm() / (FFT_SIZE as f32 * 0.25);
            if (20.0..=165.0).contains(&freq) {
                bass_sum += mag;
                bass_cnt += 1;
            } else if (165.0..=2000.0).contains(&freq) {
                mid_sum += mag;
                mid_cnt += 1;
            } else if (2000.0..=12000.0).contains(&freq) {
                high_sum += mag;
                high_cnt += 1;
            }
        }

        let bass = if bass_cnt > 0 {
            ((bass_sum / bass_cnt as f32) * 3.8).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let mid = if mid_cnt > 0 {
            ((mid_sum / mid_cnt as f32) * 5.2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let high = if high_cnt > 0 {
            ((high_sum / high_cnt as f32) * 8.5).clamp(0.0, 1.0)
        } else {
            0.0
        };

        // Beat onset detection on bass transient flux
        let flux = (bass - self.prev_bass).max(0.0);
        self.prev_bass = self.prev_bass * 0.65 + bass * 0.35;
        let now = Instant::now();

        if flux > 0.11 && bass > 0.16 && now.duration_since(self.last_onset) > Duration::from_millis(260) {
            self.beat_pulse = (flux * 4.5).clamp(0.45, 1.0);
            self.last_onset = now;
            self.onset_times.push_back(now);
            // Keep last 12 seconds of beats
            while let Some(&front) = self.onset_times.front() {
                if now.duration_since(front) > Duration::from_secs(12) {
                    self.onset_times.pop_front();
                } else {
                    break;
                }
            }
            if self.onset_times.len() >= 4 {
                let mut intervals: Vec<f32> = Vec::new();
                for pair in self.onset_times.iter().collect::<Vec<_>>().windows(2) {
                    let dt = pair[1].duration_since(*pair[0]).as_secs_f32();
                    if dt > 0.27 && dt < 1.3 {
                        let mut bpm = 60.0 / dt;
                        while bpm < 70.0 {
                            bpm *= 2.0;
                        }
                        while bpm > 170.0 {
                            bpm *= 0.5;
                        }
                        intervals.push(bpm);
                    }
                }
                if !intervals.is_empty() {
                    intervals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                    let median_bpm = intervals[intervals.len() / 2];
                    if self.smoothed_bpm <= 1.0 {
                        self.smoothed_bpm = median_bpm;
                    } else {
                        self.smoothed_bpm = self.smoothed_bpm * 0.82 + median_bpm * 0.18;
                    }
                }
            }
        } else {
            self.beat_pulse *= 0.84;
        }

        let mut metrics = AudioMetrics {
            bass,
            mid,
            high,
            rms,
            beat_pulse: self.beat_pulse,
            bpm: self.smoothed_bpm,
            active: true,
            suggested_preset: None,
        };
        metrics.suggested_preset = classify_from_audio(&metrics).map(|g| g.preset_id);
        Some(metrics)
    }
}

/// Spawns the background Windows WASAPI Loopback audio capture & FFT thread.
/// On non-Windows hosts this keeps metrics cleanly inactive without failing compilation.
pub fn spawn_wasapi_loopback_thread(shared_metrics: Arc<RwLock<AudioMetrics>>) {
    #[cfg(target_os = "windows")]
    {
        std::thread::Builder::new()
            .name("lyricpulse-wasapi".to_string())
            .spawn(move || {
                win32_wasapi::run_loop(shared_metrics);
            })
            .ok();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = shared_metrics;
    }
}

#[cfg(target_os = "windows")]
mod win32_wasapi {
    use super::*;
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
        WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::Media::KernelStreaming::WAVE_FORMAT_EXTENSIBLE;
    use windows::Win32::Media::Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    const WAVE_FORMAT_PCM_TAG: u16 = 1;
    const WAVE_FORMAT_IEEE_FLOAT_TAG: u16 = 3;

    pub fn run_loop(shared_metrics: Arc<RwLock<AudioMetrics>>) {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }

        loop {
            if let Err(_e) = capture_session(&shared_metrics) {
                if let Ok(mut guard) = shared_metrics.write() {
                    guard.active = false;
                }
                // Wait briefly before retrying (e.g. audio device switched or disconnected)
                std::thread::sleep(Duration::from_secs(2));
            }
        }
    }

    fn capture_session(shared_metrics: &Arc<RwLock<AudioMetrics>>) -> windows::core::Result<()> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let audio_client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;

            let mix_ptr: *mut WAVEFORMATEX = audio_client.GetMixFormat()?;
            if mix_ptr.is_null() {
                return Ok(());
            }
            let fmt = *mix_ptr;
            let sample_rate = fmt.nSamplesPerSec.max(44_100);
            let channels = fmt.nChannels.max(1) as usize;
            let bits = fmt.wBitsPerSample;

            let is_float = if fmt.wFormatTag == WAVE_FORMAT_IEEE_FLOAT_TAG {
                true
            } else if fmt.wFormatTag as u32 == WAVE_FORMAT_EXTENSIBLE {
                let ext_ptr = mix_ptr as *const WAVEFORMATEXTENSIBLE;
                let sub_format = std::ptr::addr_of!((*ext_ptr).SubFormat).read_unaligned();
                sub_format == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT
            } else {
                false
            };
            let is_pcm16 = fmt.wFormatTag == WAVE_FORMAT_PCM_TAG && bits == 16;

            // 100ms buffer in 100-nanosecond units
            let hns_duration: i64 = 1_000_000;
            audio_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                hns_duration,
                0,
                mix_ptr,
                None,
            )?;
            CoTaskMemFree(Some(mix_ptr as *const _));

            let capture_client: IAudioCaptureClient = audio_client.GetService()?;
            audio_client.Start()?;

            let mut analyzer = AudioAnalyzer::new();
            let mut mono_buf: Vec<f32> = Vec::with_capacity(4096);

            loop {
                std::thread::sleep(Duration::from_millis(16));
                let mut packet_len = capture_client.GetNextPacketSize()?;
                if packet_len == 0 {
                    // Decay smoothly during silence
                    if let Ok(mut guard) = shared_metrics.write() {
                        guard.bass *= 0.85;
                        guard.mid *= 0.85;
                        guard.high *= 0.85;
                        guard.rms *= 0.85;
                        guard.beat_pulse *= 0.82;
                        guard.active = true;
                    }
                    continue;
                }

                while packet_len > 0 {
                    let mut data_ptr: *mut u8 = std::ptr::null_mut();
                    let mut frames: u32 = 0;
                    let mut flags: u32 = 0;

                    capture_client.GetBuffer(
                        &mut data_ptr,
                        &mut frames,
                        &mut flags,
                        None,
                        None,
                    )?;

                    mono_buf.clear();
                    let silent = (flags & 0x2) != 0; // AUDCLNT_BUFFERFLAGS_SILENT
                    if silent || data_ptr.is_null() {
                        mono_buf.resize(frames as usize, 0.0);
                    } else if is_float && bits == 32 {
                        let floats = std::slice::from_raw_parts(
                            data_ptr as *const f32,
                            frames as usize * channels,
                        );
                        for frame in floats.chunks_exact(channels) {
                            let sum: f32 = frame.iter().copied().sum();
                            mono_buf.push(sum / channels as f32);
                        }
                    } else if is_pcm16 {
                        let ints = std::slice::from_raw_parts(
                            data_ptr as *const i16,
                            frames as usize * channels,
                        );
                        for frame in ints.chunks_exact(channels) {
                            let sum: f32 = frame.iter().map(|&v| v as f32 / 32768.0).sum();
                            mono_buf.push(sum / channels as f32);
                        }
                    }

                    capture_client.ReleaseBuffer(frames)?;

                    if !mono_buf.is_empty() {
                        if let Some(metrics) = analyzer.push_mono_samples(&mono_buf, sample_rate) {
                            if let Ok(mut guard) = shared_metrics.write() {
                                *guard = metrics;
                            }
                        }
                    }

                    packet_len = capture_client.GetNextPacketSize()?;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_detects_low_frequency_bass_sine() {
        let mut analyzer = AudioAnalyzer::new();
        let sr = 48_000u32;
        let samples: Vec<f32> = (0..FFT_SIZE)
            .map(|i| (2.0 * std::f32::consts::PI * 75.0 * i as f32 / sr as f32).sin() * 0.6)
            .collect();
        let m = analyzer.push_mono_samples(&samples, sr).unwrap();
        assert!(m.bass > m.high * 2.0);
        assert!(m.rms > 0.2);
    }
}
