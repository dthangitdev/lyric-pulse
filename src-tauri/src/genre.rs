use crate::models::{AudioMetrics, GenreInfo, ThemePreset};
use reqwest::Client;
use serde::Deserialize;
use std::sync::OnceLock;
use std::time::Duration;

const USER_AGENT: &str = "LyricPulse/0.1.0 (https://github.com/lyricpulse/lyric-pulse)";

fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(4))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

/// Maps raw genre tag strings onto the closest configured ThemePreset.
pub fn map_tags_to_preset(tags: &[String], presets: &[ThemePreset]) -> Option<(String, String)> {
    let normalized: Vec<String> = tags.iter().map(|t| t.to_lowercase()).collect();
    let mut best: Option<(usize, &ThemePreset)> = None;

    for preset in presets {
        let mut score = 0usize;
        for raw in &normalized {
            for kw in &preset.genre_tags {
                let k = kw.to_lowercase();
                if raw == &k {
                    score += 4;
                } else if raw.contains(&k) || k.contains(raw.as_str()) {
                    score += 2;
                }
            }
        }
        if score > 0 {
            match best {
                Some((best_score, _)) if score <= best_score => {}
                _ => best = Some((score, preset)),
            }
        }
    }

    best.map(|(_, p)| (p.id.clone(), p.name.clone()))
}

/// Estimates a genre preset from real-time WASAPI audio metrics (BPM + bass/mid/high balance)
/// when external tags are unavailable (e.g. YouTube remixes, covers, niche uploads).
pub fn classify_from_audio(metrics: &AudioMetrics) -> Option<GenreInfo> {
    if !metrics.active || metrics.rms < 0.012 {
        return None;
    }

    let total = (metrics.bass + metrics.mid + metrics.high).max(0.0001);
    let bass_ratio = metrics.bass / total;
    let high_ratio = metrics.high / total;
    let bpm = metrics.bpm;

    let (preset_id, label, confidence) = if bpm >= 118.0 && bass_ratio >= 0.40 {
        ("edm-electronic", "EDM / Electronic (Audio)", 0.72)
    } else if (72.0..=112.0).contains(&bpm) && bass_ratio >= 0.45 {
        ("rap-hiphop", "Rap / Hip-Hop (Audio)", 0.70)
    } else if high_ratio >= 0.28 && metrics.rms >= 0.14 && bpm >= 105.0 {
        ("rock-metal", "Rock / Indie (Audio)", 0.65)
    } else if bpm > 0.0 && bpm <= 86.0 && bass_ratio < 0.36 {
        ("ballad-love", "Ballad / Nhạc tình (Audio)", 0.66)
    } else if metrics.rms < 0.09 {
        ("chill-lofi", "Chill / Lo-fi (Audio)", 0.62)
    } else {
        ("vpop-acoustic", "Pop / Acoustic (Audio)", 0.55)
    };

    Some(GenreInfo {
        preset_id: preset_id.to_string(),
        genre_label: label.to_string(),
        confidence,
        source: "audio-bpm-bass".to_string(),
        raw_tags: vec![
            format!("BPM:{:.0}", bpm),
            format!("Bass:{:.0}%", bass_ratio * 100.0),
        ],
        locked: false,
    })
}

#[derive(Debug, Deserialize)]
struct LastFmTopTagsResp {
    toptags: Option<LastFmTagList>,
}

#[derive(Debug, Deserialize)]
struct LastFmTagList {
    tag: Option<Vec<LastFmTag>>,
}

#[derive(Debug, Deserialize)]
struct LastFmTag {
    name: String,
}

async fn fetch_lastfm_tags(
    client: &Client,
    api_key: &str,
    title: &str,
    artist: &str,
) -> Vec<String> {
    if api_key.trim().is_empty() || artist.trim().is_empty() {
        return Vec::new();
    }
    // Try track.getTopTags first, then artist.getTopTags
    let urls = [
        format!(
            "https://ws.audioscrobbler.com/2.0/?method=track.gettoptags&artist={}&track={}&api_key={}&format=json",
            urlencoding::encode(artist),
            urlencoding::encode(title),
            urlencoding::encode(api_key.trim())
        ),
        format!(
            "https://ws.audioscrobbler.com/2.0/?method=artist.gettoptags&artist={}&api_key={}&format=json",
            urlencoding::encode(artist),
            urlencoding::encode(api_key.trim())
        ),
    ];

    for url in urls {
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(parsed) = resp.json::<LastFmTopTagsResp>().await {
                    if let Some(list) = parsed.toptags.and_then(|t| t.tag) {
                        let tags: Vec<String> = list
                            .into_iter()
                            .take(8)
                            .map(|t| t.name)
                            .filter(|n| !n.is_empty())
                            .collect();
                        if !tags.is_empty() {
                            return tags;
                        }
                    }
                }
            }
        }
    }
    Vec::new()
}

#[derive(Debug, Deserialize)]
struct ItunesResp {
    results: Vec<ItunesItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItunesItem {
    track_name: Option<String>,
    artist_name: Option<String>,
    primary_genre_name: Option<String>,
}

/// Zero-API-key genre lookup via Apple iTunes Search API (verified against query title/artist).
async fn fetch_itunes_tags(client: &Client, title: &str, artist: &str) -> Vec<String> {
    let term = if artist.is_empty() {
        title.to_string()
    } else {
        format!("{} {}", artist, title)
    };
    if term.trim().is_empty() {
        return Vec::new();
    }
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=5",
        urlencoding::encode(&term)
    );
    let q_title = title.to_lowercase();
    let q_artist = artist.to_lowercase();
    if let Ok(resp) = client.get(&url).send().await {
        if resp.status().is_success() {
            if let Ok(parsed) = resp.json::<ItunesResp>().await {
                let mut tags = Vec::new();
                for item in parsed.results {
                    let it_title = item.track_name.unwrap_or_default().to_lowercase();
                    let it_artist = item.artist_name.unwrap_or_default().to_lowercase();
                    let matches_normal = (!q_title.is_empty() && it_title.contains(&q_title))
                        || (!q_artist.is_empty() && it_artist.contains(&q_artist));
                    let matches_swapped = (!q_artist.is_empty() && it_title.contains(&q_artist))
                        || (!q_title.is_empty() && it_artist.contains(&q_title));
                    if !matches_normal && !matches_swapped {
                        continue;
                    }
                    if let Some(g) = item.primary_genre_name {
                        for part in g.split(&['/', '&', ','][..]) {
                            let clean = part.trim().to_string();
                            if !clean.is_empty()
                                && !tags.iter().any(|t: &String| t.eq_ignore_ascii_case(&clean))
                            {
                                tags.push(clean);
                            }
                        }
                    }
                }
                return tags;
            }
        }
    }
    Vec::new()
}

#[derive(Debug, Deserialize)]
struct MbResp {
    recordings: Option<Vec<MbRecording>>,
}

#[derive(Debug, Deserialize)]
struct MbRecording {
    tags: Option<Vec<MbTag>>,
}

#[derive(Debug, Deserialize)]
struct MbTag {
    name: String,
}

async fn fetch_musicbrainz_tags(client: &Client, title: &str, artist: &str) -> Vec<String> {
    if title.trim().is_empty() {
        return Vec::new();
    }
    let q = if artist.trim().is_empty() {
        format!("recording:\"{}\"", title)
    } else {
        format!("recording:\"{}\" AND artist:\"{}\"", title, artist)
    };
    let url = format!(
        "https://musicbrainz.org/ws/2/recording/?query={}&limit=3&fmt=json",
        urlencoding::encode(&q)
    );
    if let Ok(resp) = client.get(&url).send().await {
        if resp.status().is_success() {
            if let Ok(parsed) = resp.json::<MbResp>().await {
                if let Some(recs) = parsed.recordings {
                    let mut tags = Vec::new();
                    for rec in recs {
                        if let Some(tlist) = rec.tags {
                            for t in tlist {
                                if !tags.iter().any(|x: &String| x.eq_ignore_ascii_case(&t.name)) {
                                    tags.push(t.name);
                                }
                            }
                        }
                    }
                    return tags;
                }
            }
        }
    }
    Vec::new()
}

/// Multi-stage genre detection:
/// 1. Title hints (strong Remix/EDM/Lo-fi/Rap tags from YouTube titles)
/// 2. Last.fm (when API key is configured)
/// 3. iTunes Search API (zero API key)
/// 4. MusicBrainz community tags (zero API key)
/// 5. Audio BPM/Bass fallback (WASAPI Loopback)
/// 6. Default preset (`vpop-acoustic`)
pub async fn detect_genre(
    clean_title: &str,
    clean_artist: &str,
    title_hints: &[String],
    lastfm_api_key: &str,
    audio_snapshot: &AudioMetrics,
    presets: &[ThemePreset],
) -> GenreInfo {
    let client = http_client();

    // Strong explicit YouTube remix/lofi/rap tags take early priority if clear
    if !title_hints.is_empty() {
        if let Some((preset_id, label)) = map_tags_to_preset(title_hints, presets) {
            return GenreInfo {
                preset_id,
                genre_label: label,
                confidence: 0.88,
                source: "title-hint".to_string(),
                raw_tags: title_hints.to_vec(),
                locked: false,
            };
        }
    }

    // Last.fm (optional API key)
    if !lastfm_api_key.trim().is_empty() {
        let tags = fetch_lastfm_tags(&client, lastfm_api_key, clean_title, clean_artist).await;
        if let Some((preset_id, label)) = map_tags_to_preset(&tags, presets) {
            return GenreInfo {
                preset_id,
                genre_label: label,
                confidence: 0.92,
                source: "lastfm".to_string(),
                raw_tags: tags,
                locked: false,
            };
        }
    }

    // iTunes Search API (works out of the box, no API key needed)
    let itunes_tags = fetch_itunes_tags(&client, clean_title, clean_artist).await;
    if let Some((preset_id, label)) = map_tags_to_preset(&itunes_tags, presets) {
        return GenreInfo {
            preset_id,
            genre_label: label,
            confidence: 0.84,
            source: "itunes".to_string(),
            raw_tags: itunes_tags,
            locked: false,
        };
    }

    // MusicBrainz fallback
    let mb_tags = fetch_musicbrainz_tags(&client, clean_title, clean_artist).await;
    if let Some((preset_id, label)) = map_tags_to_preset(&mb_tags, presets) {
        return GenreInfo {
            preset_id,
            genre_label: label,
            confidence: 0.78,
            source: "musicbrainz".to_string(),
            raw_tags: mb_tags,
            locked: false,
        };
    }

    // WASAPI BPM/Bass audio fallback
    if let Some(audio_genre) = classify_from_audio(audio_snapshot) {
        return audio_genre;
    }

    GenreInfo {
        preset_id: "vpop-acoustic".to_string(),
        genre_label: "V-Pop / Pop / Acoustic".to_string(),
        confidence: 0.4,
        source: "default".to_string(),
        raw_tags: Vec::new(),
        locked: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::presets::default_presets;

    #[test]
    fn maps_hiphop_and_ballad_tags() {
        let presets = default_presets();
        let (rap_id, _) = map_tags_to_preset(&["Hip-Hop".into(), "Rap".into()], &presets).unwrap();
        assert_eq!(rap_id, "rap-hiphop");

        let (ballad_id, _) =
            map_tags_to_preset(&["Piano".into(), "Ballad".into()], &presets).unwrap();
        assert_eq!(ballad_id, "ballad-love");

        let (edm_id, _) = map_tags_to_preset(&["Future Bass".into(), "EDM".into()], &presets).unwrap();
        assert_eq!(edm_id, "edm-electronic");
    }

    #[test]
    fn classifies_edm_and_rap_from_audio_metrics() {
        let edm = classify_from_audio(&AudioMetrics {
            bass: 0.55,
            mid: 0.35,
            high: 0.25,
            rms: 0.28,
            beat_pulse: 0.8,
            bpm: 128.0,
            active: true,
            ..AudioMetrics::default()
        })
        .unwrap();
        assert_eq!(edm.preset_id, "edm-electronic");

        let rap = classify_from_audio(&AudioMetrics {
            bass: 0.62,
            mid: 0.30,
            high: 0.12,
            rms: 0.22,
            beat_pulse: 0.7,
            bpm: 92.0,
            active: true,
            ..AudioMetrics::default()
        })
        .unwrap();
        assert_eq!(rap.preset_id, "rap-hiphop");
    }
}
