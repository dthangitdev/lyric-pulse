use crate::metadata::detect_track_version;
use crate::models::LyricCandidate;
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibRecord {
    id: i64,
    track_name: Option<String>,
    artist_name: Option<String>,
    album_name: Option<String>,
    duration: Option<f64>,
    instrumental: Option<bool>,
    plain_lyrics: Option<String>,
    synced_lyrics: Option<String>,
}

fn normalize_cmp(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn token_overlap(a: &str, b: &str) -> f64 {
    let na = normalize_cmp(a);
    let nb = normalize_cmp(b);
    if na.is_empty() || nb.is_empty() {
        return 0.0;
    }
    if na == nb {
        return 1.0;
    }
    let set_a: Vec<&str> = na.split_whitespace().collect();
    let set_b: Vec<&str> = nb.split_whitespace().collect();
    let hits = set_a
        .iter()
        .filter(|w| set_b.iter().any(|bw| bw == *w))
        .count();
    let denom = set_a.len().max(set_b.len()) as f64;
    hits as f64 / denom
}

pub fn score_candidate(
    rec_title: &str,
    rec_artist: &str,
    rec_duration: Option<f64>,
    has_synced: bool,
    query_title: &str,
    query_artist: &str,
    target_duration_ms: i64,
) -> f64 {
    let mut score = if has_synced { 42.0 } else { 10.0 };

    // Evaluate both normal (title, artist) and swapped (artist, title) orientations,
    // because YouTube videos frequently use either "Artist - Song" or "Song - Artist" (common in V-Pop/Rap Việt).
    let normal_title = token_overlap(rec_title, query_title);
    let normal_artist = if query_artist.is_empty() {
        0.0
    } else {
        token_overlap(rec_artist, query_artist)
    };

    let swapped_title = if query_artist.is_empty() {
        0.0
    } else {
        token_overlap(rec_title, query_artist)
    };
    let swapped_artist = token_overlap(rec_artist, query_title);

    // Also handle LRCLIB entries whose trackName itself contains "Song - Artist"
    let combined_query = format!("{} {}", query_artist, query_title);
    let combined_rec = format!("{} {}", rec_artist, rec_title);
    let combined_overlap = token_overlap(&combined_rec, &combined_query);

    let normal_score = normal_title * 30.0 + normal_artist * 26.0;
    let swapped_score = swapped_title * 30.0 + swapped_artist * 26.0;
    let best_orient = normal_score.max(swapped_score);
    let best_artist = normal_artist.max(swapped_artist);

    score += best_orient.max(combined_overlap * 46.0);

    // Critical safeguard: when both artist and title are known, never let an unrelated song
    // from a completely different artist (e.g. an English track sharing a short title like "IDK") win.
    if !query_artist.is_empty() && !query_title.is_empty() && best_artist == 0.0 {
        score -= 48.0;
    }

    // Version-aware scoring: prevent Remix / Live / Acoustic / Sped Up / Slowed mismatches
    let query_ver = detect_track_version(&format!("{} {}", query_title, query_artist));
    let rec_ver = detect_track_version(&format!("{} {}", rec_title, rec_artist));
    if query_ver == rec_ver {
        if query_ver != "original" {
            score += 14.0;
        }
    } else {
        score -= 26.0;
    }

    if target_duration_ms > 10_000 {
        if let Some(dur_s) = rec_duration {
            let diff = (dur_s - (target_duration_ms as f64 / 1000.0)).abs();
            if diff <= 2.5 {
                score += 15.0;
            } else if diff <= 6.0 {
                score += 9.0;
            } else if diff <= 15.0 {
                score += 3.0;
            } else {
                score -= (diff * 0.35).min(20.0);
            }
        }
    }
    score
}

fn to_candidate(
    rec: LrclibRecord,
    query_title: &str,
    query_artist: &str,
    target_duration_ms: i64,
) -> LyricCandidate {
    let track_name = rec.track_name.unwrap_or_default();
    let artist_name = rec.artist_name.unwrap_or_default();
    let album_name = rec.album_name.unwrap_or_default();
    let synced_lyrics = rec.synced_lyrics.filter(|s| !s.trim().is_empty());
    let plain_lyrics = rec.plain_lyrics.filter(|s| !s.trim().is_empty());
    let has_synced = synced_lyrics.is_some();
    let score = score_candidate(
        &track_name,
        &artist_name,
        rec.duration,
        has_synced,
        query_title,
        query_artist,
        target_duration_ms,
    );
    LyricCandidate {
        id: format!("lrclib:{}", rec.id),
        track_name,
        artist_name,
        album_name,
        duration_sec: rec.duration,
        synced_lyrics,
        plain_lyrics,
        instrumental: rec.instrumental.unwrap_or(false),
        score,
        source: "lrclib".to_string(),
    }
}

#[derive(Debug, Deserialize)]
struct NeSearchResp {
    result: Option<NeSearchResult>,
}

#[derive(Debug, Deserialize)]
struct NeSearchResult {
    songs: Option<Vec<NeSong>>,
}

#[derive(Debug, Deserialize)]
struct NeSong {
    id: i64,
    name: Option<String>,
    duration: Option<i64>,
    artists: Option<Vec<NeArtist>>,
    album: Option<NeAlbum>,
}

#[derive(Debug, Deserialize)]
struct NeArtist {
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct NeAlbum {
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct NeLyricResp {
    lrc: Option<NeLyricBody>,
}

#[derive(Debug, Deserialize)]
struct NeLyricBody {
    lyric: Option<String>,
}

/// Secondary fallback lyric lookup via NetEase Cloud Music (great V-Pop / C-Pop / K-Pop / Remix coverage).
/// Only called when LRCLIB returns no synced lyrics.
async fn fetch_netease_fallback(
    clean_title: &str,
    clean_artist: &str,
    duration_ms: i64,
) -> Vec<LyricCandidate> {
    if clean_title.trim().is_empty() {
        return Vec::new();
    }
    let client = http_client();
    let query = if clean_artist.trim().is_empty() {
        clean_title.to_string()
    } else {
        format!("{} {}", clean_title, clean_artist)
    };
    let search_url = format!(
        "https://music.163.com/api/search/get/web?s={}&type=1&limit=5",
        urlencoding::encode(&query)
    );

    let songs = match client
        .get(&search_url)
        .header("Referer", "https://music.163.com/")
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => resp
            .json::<NeSearchResp>()
            .await
            .ok()
            .and_then(|r| r.result)
            .and_then(|r| r.songs)
            .unwrap_or_default(),
        _ => return Vec::new(),
    };

    if songs.is_empty() {
        return Vec::new();
    }

    // Score search hits first and pick top 3 to fetch lyrics in parallel
    let mut scored_songs: Vec<(f64, NeSong, String, String, String, Option<f64>)> = songs
        .into_iter()
        .map(|s| {
            let track_name = s.name.clone().unwrap_or_default();
            let artist_name = s
                .artists
                .as_ref()
                .map(|list| {
                    list.iter()
                        .filter_map(|a| a.name.clone())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            let album_name = s
                .album
                .as_ref()
                .and_then(|a| a.name.clone())
                .unwrap_or_default();
            let dur_sec = s.duration.map(|d| d as f64 / 1000.0);
            let sc = score_candidate(
                &track_name,
                &artist_name,
                dur_sec,
                true,
                clean_title,
                clean_artist,
                duration_ms,
            );
            (sc, s, track_name, artist_name, album_name, dur_sec)
        })
        .filter(|(sc, _, _, _, _, _)| {
            clean_artist.is_empty() || clean_title.is_empty() || *sc >= 30.0
        })
        .collect();

    scored_songs.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    scored_songs.truncate(3);

    let mut out = Vec::new();
    for (base_score, song, track_name, artist_name, album_name, dur_sec) in scored_songs {
        let lyr_url = format!(
            "https://music.163.com/api/song/lyric?id={}&lv=1&tv=-1",
            song.id
        );
        if let Ok(resp) = client
            .get(&lyr_url)
            .header("Referer", "https://music.163.com/")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(parsed) = resp.json::<NeLyricResp>().await {
                    if let Some(raw_lrc) = parsed
                        .lrc
                        .and_then(|b| b.lyric)
                        .filter(|s| !s.trim().is_empty())
                    {
                        let has_timestamps = raw_lrc.contains('[') && raw_lrc.contains(':');
                        let (synced_lyrics, plain_lyrics, final_score) = if has_timestamps {
                            (Some(raw_lrc), None, base_score - 2.0)
                        } else {
                            (None, Some(raw_lrc), (base_score - 32.0).max(12.0))
                        };
                        out.push(LyricCandidate {
                            id: format!("netease:{}", song.id),
                            track_name,
                            artist_name,
                            album_name,
                            duration_sec: dur_sec,
                            synced_lyrics,
                            plain_lyrics,
                            instrumental: false,
                            score: final_score,
                            source: "netease".to_string(),
                        });
                    }
                }
            }
        }
    }
    out
}

/// Fetches ranked lyric candidates from LRCLIB using parallel queries for low latency,
/// with automatic NetEase Cloud Music fallback when LRCLIB has no synced lyrics.
pub async fn fetch_lrclib_candidates(
    clean_title: &str,
    clean_artist: &str,
    duration_ms: i64,
) -> Vec<LyricCandidate> {
    let client = http_client();
    let mut results: Vec<LyricCandidate> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    let push_list = |list: Vec<LrclibRecord>,
                     results: &mut Vec<LyricCandidate>,
                     seen_ids: &mut std::collections::HashSet<String>| {
        for rec in list.into_iter().take(12) {
            let cand = to_candidate(rec, clean_title, clean_artist, duration_ms);
            if (cand.synced_lyrics.is_some() || cand.plain_lyrics.is_some())
                && seen_ids.insert(cand.id.clone())
            {
                results.push(cand);
            }
        }
    };

    // Fire 1) Exact GET, 2) Fielded search, and 3) Combined query IN PARALLEL (~1 roundtrip total)
    let exact_fut = async {
        if clean_title.is_empty() || clean_artist.is_empty() {
            return Vec::new();
        }
        let mut url = format!(
            "https://lrclib.net/api/get?track_name={}&artist_name={}",
            urlencoding::encode(clean_title),
            urlencoding::encode(clean_artist),
        );
        if duration_ms > 5_000 {
            url.push_str(&format!(
                "&duration={}",
                (duration_ms as f64 / 1000.0).round() as i64
            ));
        }
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(rec) = resp.json::<LrclibRecord>().await {
                    return vec![rec];
                }
            }
        }
        Vec::new()
    };

    let search_fut = async {
        if clean_title.is_empty() {
            return Vec::new();
        }
        let url = if !clean_artist.is_empty() {
            format!(
                "https://lrclib.net/api/search?track_name={}&artist_name={}",
                urlencoding::encode(clean_title),
                urlencoding::encode(clean_artist),
            )
        } else {
            format!(
                "https://lrclib.net/api/search?q={}",
                urlencoding::encode(clean_title),
            )
        };
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(list) = resp.json::<Vec<LrclibRecord>>().await {
                    return list;
                }
            }
        }
        Vec::new()
    };

    let combined_fut = async {
        if clean_title.is_empty() || clean_artist.is_empty() {
            return Vec::new();
        }
        let combined = format!("{} {}", clean_artist, clean_title);
        let url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(&combined)
        );
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(list) = resp.json::<Vec<LrclibRecord>>().await {
                    return list;
                }
            }
        }
        Vec::new()
    };

    let (exact_list, search_list, combined_list) = tokio::join!(exact_fut, search_fut, combined_fut);
    push_list(exact_list, &mut results, &mut seen_ids);
    push_list(search_list, &mut results, &mut seen_ids);
    push_list(combined_list, &mut results, &mut seen_ids);

    // Fallback: Swapped orientation search only if the parallel batch didn't find a strong match
    if !clean_title.is_empty() && !clean_artist.is_empty() {
        let best_now = results
            .iter()
            .map(|c| c.score)
            .fold(f64::NEG_INFINITY, f64::max);
        if best_now < 78.0 {
            let url = format!(
                "https://lrclib.net/api/search?track_name={}&artist_name={}",
                urlencoding::encode(clean_artist),
                urlencoding::encode(clean_title),
            );
            if let Ok(resp) = client.get(&url).send().await {
                if resp.status().is_success() {
                    if let Ok(list) = resp.json::<Vec<LrclibRecord>>().await {
                        push_list(list, &mut results, &mut seen_ids);
                    }
                }
            }
        }
    }

    // Filter out clearly wrong-artist matches when we have both artist and title
    if !clean_artist.is_empty() && !clean_title.is_empty() {
        results.retain(|c| c.score >= 30.0);
    }

    // Secondary fallback: if LRCLIB found no synced lyrics, query NetEase Cloud Music
    let has_synced = results.iter().any(|c| c.synced_lyrics.is_some());
    if !has_synced && !clean_title.is_empty() {
        let fallback = fetch_netease_fallback(clean_title, clean_artist, duration_ms).await;
        for cand in fallback {
            if seen_ids.insert(cand.id.clone()) {
                results.push(cand);
            }
        }
    }

    results.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    results.truncate(10);
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_synced_and_matching_duration() {
        let synced_exact = score_candidate(
            "Nàng Thơ",
            "Hoàng Dũng",
            Some(254.0),
            true,
            "Nàng Thơ",
            "Hoàng Dũng",
            255_000,
        );
        let plain_far = score_candidate(
            "Nàng Thơ",
            "Hoàng Dũng",
            Some(300.0),
            false,
            "Nàng Thơ",
            "Hoàng Dũng",
            255_000,
        );
        assert!(synced_exact > plain_far + 30.0);
    }

    #[test]
    fn handles_swapped_vietnamese_youtube_title_and_rejects_wrong_english_artist() {
        // Suppose YouTube "IDK - MCK" was split as artist="IDK", title="MCK"
        let rpt_mck = score_candidate(
            "IDK",
            "RPT MCK",
            Some(196.0),
            true,
            "MCK",
            "IDK",
            196_000,
        );
        let wrong_english = score_candidate(
            "idk idk",
            "Jim Legxacy",
            Some(153.0),
            true,
            "IDK",
            "MCK",
            196_000,
        );
        assert!(rpt_mck > 80.0, "Expected RPT MCK to score high, got {}", rpt_mck);
        assert!(
            wrong_english < 30.0,
            "Expected unrelated English artist to be penalized below threshold, got {}",
            wrong_english
        );
    }

    #[test]
    fn penalizes_version_mismatch_remix_vs_original() {
        let exact_orig = score_candidate(
            "Nàng Thơ",
            "Hoàng Dũng",
            Some(254.0),
            true,
            "Nàng Thơ",
            "Hoàng Dũng",
            254_000,
        );
        let remix_candidate = score_candidate(
            "Nàng Thơ (Remix)",
            "Hoàng Dũng",
            Some(254.0),
            true,
            "Nàng Thơ",
            "Hoàng Dũng",
            254_000,
        );
        assert!(
            exact_orig > remix_candidate + 20.0,
            "Expected original ({}) to clearly outrank remix ({})",
            exact_orig,
            remix_candidate
        );
    }
}
