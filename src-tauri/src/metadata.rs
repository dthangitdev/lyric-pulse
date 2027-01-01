use regex::Regex;
use std::sync::OnceLock;

#[derive(Debug, Clone, PartialEq)]
pub struct CleanedMetadata {
    pub clean_title: String,
    pub clean_artist: String,
    pub featured_artists: Vec<String>,
    pub track_key: String,
    pub title_genre_hints: Vec<String>,
    pub track_version: String,
}

/// Detects the song version (original, remix, live, acoustic, sped_up, slowed)
/// using strict word boundaries & version labels so words like "Alive" or "Deliver" never false-match.
pub fn detect_track_version(text: &str) -> &'static str {
    struct VersionPatterns {
        sped_up: Regex,
        slowed: Regex,
        remix: Regex,
        acoustic: Regex,
        live: Regex,
    }
    static VP: OnceLock<VersionPatterns> = OnceLock::new();
    let vp = VP.get_or_init(|| VersionPatterns {
        sped_up: Regex::new(r"(?i)\b(sped\s*up|speed\s*up|nightcore)\b").unwrap(),
        slowed: Regex::new(r"(?i)\b(slowed(\s*\+?\s*(and\s+)?reverb)?|chopped\s*(and|&|\+)?\s*screwed)\b")
            .unwrap(),
        remix: Regex::new(r"(?i)\b(remix|vinahouse|club\s*mix|edm\s*ver(sion)?|bootleg|mashup)\b")
            .unwrap(),
        acoustic: Regex::new(
            r"(?i)\b(acoustic|unplugged|piano\s*ver(sion)?|guitar\s*ver(sion)?)\b",
        )
        .unwrap(),
        live: Regex::new(
            r"(?i)(\b(live\s+(at|in|from|on|session|version|ver\.?|performance|concert|stage)|concert\s+ver(sion)?|fancam)\b|[\(\[\{]\s*live\s*[\)\]\}]|\s[-–—|]\s*live\b)",
        )
        .unwrap(),
    });

    if vp.sped_up.is_match(text) {
        "sped_up"
    } else if vp.slowed.is_match(text) {
        "slowed"
    } else if vp.remix.is_match(text) {
        "remix"
    } else if vp.acoustic.is_match(text) {
        "acoustic"
    } else if vp.live.is_match(text) {
        "live"
    } else {
        "original"
    }
}

struct CleanerPatterns {
    brackets_noise: Regex,
    trailing_noise: Regex,
    feat_paren: Regex,
    feat_inline: Regex,
    topic_suffix: Regex,
    vevo_suffix: Regex,
    multi_space: Regex,
    dash_split: Regex,
    pipe_suffix: Regex,
    non_alnum: Regex,
}

fn patterns() -> &'static CleanerPatterns {
    static PATTERNS: OnceLock<CleanerPatterns> = OnceLock::new();
    PATTERNS.get_or_init(|| CleanerPatterns {
        brackets_noise: Regex::new(
            r"(?i)\s*[\(\[\{【「][^)\]}】」]*(official|video|music\s*video|\bmv\b|audio|lyric|lyrics|visualizer|visualiser|hd|4k|8k|hq|remaster|remastered|live|performance|session|karaoke|full\s*hd|explicit|clean|prod\.?|directed|color\s*coded|vietsub|engsub|sub\s*viet|cc|mv\s*chính\s*thức|album|track\s*no\.?|track\s*\d+|mini\s*album|full\s*album|\bep\b|teaser|trailer)[^)\]}】」]*[\)\]\}】」]",
        )
        .unwrap(),
        trailing_noise: Regex::new(
            r"(?i)\s*[-–—|•]\s*(official\s*(music\s*)?(video|mv|audio|lyric\s*video)|lyric\s*video|lyrics|audio|mv\s*chính\s*thức|vietsub|engsub).*$",
        )
        .unwrap(),
        feat_paren: Regex::new(r"(?i)\s*[\(\[](?:ft\.?|feat\.?|featuring)\s+([^)\]]+)[\)\]]")
            .unwrap(),
        feat_inline: Regex::new(r"(?i)\s+(?:ft\.?|feat\.?|featuring)\s+(.+)$").unwrap(),
        topic_suffix: Regex::new(r"(?i)\s*-\s*topic$").unwrap(),
        vevo_suffix: Regex::new(r"(?i)vevo$").unwrap(),
        multi_space: Regex::new(r"\s{2,}").unwrap(),
        dash_split: Regex::new(r"\s+[-–—]\s+").unwrap(),
        pipe_suffix: Regex::new(r"\s*\|\s*.*$").unwrap(),
        non_alnum: Regex::new(r"[^\p{L}\p{N}]+").unwrap(),
    })
}

fn extract_title_genre_hints(raw: &str) -> Vec<String> {
    let lower = raw.to_lowercase();
    let mut hints = Vec::new();
    let map = [
        ("remix", "edm"),
        ("edm", "edm"),
        ("house", "edm"),
        ("techno", "edm"),
        ("dubstep", "edm"),
        ("future bass", "edm"),
        ("vinahouse", "edm"),
        ("trance", "edm"),
        ("dnb", "edm"),
        ("drum and bass", "edm"),
        ("rap", "rap"),
        ("hip hop", "rap"),
        ("hip-hop", "rap"),
        ("trap", "rap"),
        ("drill", "rap"),
        ("cypher", "rap"),
        ("freestyle", "rap"),
        ("lo-fi", "chill"),
        ("lofi", "chill"),
        ("chill", "chill"),
        ("r&b", "chill"),
        ("city pop", "chill"),
        ("ambient", "chill"),
        ("ballad", "ballad"),
        ("piano version", "ballad"),
        ("ost", "ballad"),
        ("acoustic", "acoustic"),
        ("unplugged", "acoustic"),
        ("cover", "acoustic"),
        ("rock", "rock"),
        ("metal", "rock"),
        ("punk", "rock"),
        ("grunge", "rock"),
    ];
    for (kw, tag) in map {
        if lower.contains(kw) && !hints.iter().any(|h| h == tag) {
            hints.push(tag.to_string());
        }
    }
    hints
}

fn is_youtube_like_source(source_app: &str, raw_artist: &str) -> bool {
    let src = source_app.to_lowercase();
    let art = raw_artist.to_lowercase();
    src.contains("chrome")
        || src.contains("msedge")
        || src.contains("edge")
        || src.contains("firefox")
        || src.contains("brave")
        || src.contains("opera")
        || src.contains("vivaldi")
        || src.contains("youtube")
        || art.ends_with("- topic")
        || art.contains("official")
        || art.contains("records")
        || art.contains("entertainment")
        || art.contains("channel")
        || art.is_empty()
}

/// Cleans YouTube, Spotify, and general media player titles/artists so LRCLIB & genre lookups succeed reliably.
pub fn clean_track_metadata(raw_title: &str, raw_artist: &str, source_app: &str) -> CleanedMetadata {
    let p = patterns();
    let combined_raw = format!("{} {}", raw_title, raw_artist);
    let title_genre_hints = extract_title_genre_hints(&combined_raw);
    let track_version = detect_track_version(&combined_raw).to_string();

    let mut title = raw_title.trim().to_string();
    let mut artist = raw_artist.trim().to_string();
    let mut featured: Vec<String> = Vec::new();

    // Strip "- YouTube" browser tab suffix if present
    if let Some(stripped) = title.strip_suffix(" - YouTube") {
        title = stripped.trim().to_string();
    } else if let Some(stripped) = title.strip_suffix(" - YouTube Music") {
        title = stripped.trim().to_string();
    }

    // Remove YouTube Music "- Topic" or VEVO suffix from artist
    artist = p.topic_suffix.replace(&artist, "").trim().to_string();
    if artist.len() > 6 && p.vevo_suffix.is_match(&artist) {
        artist = p.vevo_suffix.replace(&artist, "").trim().to_string();
    }

    // Strip "| Channel / Label" pipe suffix in YouTube titles
    if title.contains('|') {
        title = p.pipe_suffix.replace(&title, "").trim().to_string();
    }

    // Remove noisy bracketed qualifiers like (Official MV), [4K Lyrics], (Audio)
    title = p.brackets_noise.replace_all(&title, "").trim().to_string();
    title = p.trailing_noise.replace(&title, "").trim().to_string();

    // If coming from a browser/YouTube and title looks like "Artist - Song", split intelligently
    if is_youtube_like_source(source_app, raw_artist) {
        let parts: Vec<&str> = p.dash_split.split(&title).collect();
        if parts.len() >= 2 {
            let left = parts[0].trim();
            let right = parts[1..].join(" - ");
            let right = right.trim();
            if !left.is_empty() && !right.is_empty() {
                let artist_lower = artist.to_lowercase();
                let left_lower = left.to_lowercase();
                let right_lower = right.to_lowercase();

                // Strip common YouTube channel suffixes to extract core artist name (e.g. "Mono Official" -> "mono")
                let artist_core = artist_lower
                    .replace("official", "")
                    .replace("music", "")
                    .replace("entertainment", "")
                    .replace("records", "")
                    .replace("channel", "")
                    .replace("youtube", "")
                    .trim()
                    .to_string();

                let left_matches_core = !artist_core.is_empty()
                    && (left_lower.contains(&artist_core) || artist_core.contains(&left_lower));
                let right_matches_core = !artist_core.is_empty()
                    && (right_lower.contains(&artist_core) || artist_core.contains(&right_lower));

                if right_matches_core && !left_matches_core {
                    // Clearly "Song Title - Artist" (common in V-Pop, e.g. "Sandwich & Story - MONO" on "Mono Official")
                    title = left.to_string();
                    artist = right.to_string();
                } else {
                    // Default YouTube convention: "Artist - Song Title"
                    artist = left.to_string();
                    title = right.to_string();
                }
            }
        }
    }

    // Extract featured artists from parentheses in title
    for cap in p.feat_paren.captures_iter(&title) {
        if let Some(m) = cap.get(1) {
            for part in m.as_str().split(&[',', '&'][..]) {
                let cleaned = part.trim();
                if !cleaned.is_empty() {
                    featured.push(cleaned.to_string());
                }
            }
        }
    }
    title = p.feat_paren.replace_all(&title, "").trim().to_string();

    // Extract inline "ft. ..." from title
    if let Some(cap) = p.feat_inline.captures(&title) {
        if let Some(m) = cap.get(1) {
            for part in m.as_str().split(&[',', '&'][..]) {
                let cleaned = part.trim();
                if !cleaned.is_empty() {
                    featured.push(cleaned.to_string());
                }
            }
        }
        title = p.feat_inline.replace(&title, "").trim().to_string();
    }

    // Also clean inline "ft." from artist field so primary artist is clean
    if let Some(cap) = p.feat_inline.captures(&artist) {
        if let Some(m) = cap.get(1) {
            for part in m.as_str().split(&[',', '&'][..]) {
                let cleaned = part.trim();
                if !cleaned.is_empty() && !featured.iter().any(|f| f.eq_ignore_ascii_case(cleaned))
                {
                    featured.push(cleaned.to_string());
                }
            }
        }
        artist = p.feat_inline.replace(&artist, "").trim().to_string();
    }

    // Strip any leftover empty brackets or stray trailing punctuation
    title = title
        .replace("()", "")
        .replace("[]", "")
        .trim_matches(|c: char| c.is_whitespace() || c == '-' || c == '–' || c == '|')
        .to_string();
    artist = artist
        .trim_matches(|c: char| c.is_whitespace() || c == '-' || c == '–' || c == '|')
        .to_string();

    title = p.multi_space.replace_all(&title, " ").trim().to_string();
    artist = p.multi_space.replace_all(&artist, " ").trim().to_string();

    // Fallback if cleaning wiped everything
    if title.is_empty() {
        title = raw_title.trim().to_string();
    }

    // Deterministic normalized cache key
    let norm_artist = p
        .non_alnum
        .replace_all(&artist.to_lowercase(), "_")
        .trim_matches('_')
        .to_string();
    let norm_title = p
        .non_alnum
        .replace_all(&title.to_lowercase(), "_")
        .trim_matches('_')
        .to_string();
    let track_key = if track_version == "original" {
        format!("{}::{}", norm_artist, norm_title)
    } else {
        format!("{}::{}::{}", norm_artist, norm_title, track_version)
    };

    CleanedMetadata {
        clean_title: title,
        clean_artist: artist,
        featured_artists: featured,
        track_key,
        title_genre_hints,
        track_version,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_youtube_official_mv_and_feat() {
        let res = clean_track_metadata(
            "Sơn Tùng M-TP - Chúng Ta Của Hiện Tại (Official Music Video) ft. Hải Tú | M-TP Entertainment",
            "Sơn Tùng M-TP Official",
            "chrome.exe",
        );
        assert_eq!(res.clean_artist, "Sơn Tùng M-TP");
        assert_eq!(res.clean_title, "Chúng Ta Của Hiện Tại");
        assert_eq!(res.featured_artists, vec!["Hải Tú"]);
    }

    #[test]
    fn cleans_youtube_music_topic_and_remix_hint() {
        let res = clean_track_metadata(
            "Alan Walker - Faded (EDM Remix) [4K Lyrics]",
            "Alan Walker - Topic",
            "msedge.exe",
        );
        assert_eq!(res.clean_artist, "Alan Walker");
        assert_eq!(res.clean_title, "Faded (EDM Remix)");
        assert!(res.title_genre_hints.contains(&"edm".to_string()));
    }

    #[test]
    fn preserves_spotify_clean_fields() {
        let res = clean_track_metadata(
            "HUMBLE.",
            "Kendrick Lamar",
            "Spotify.exe",
        );
        assert_eq!(res.clean_artist, "Kendrick Lamar");
        assert_eq!(res.clean_title, "HUMBLE.");
        assert_eq!(res.track_key, "kendrick_lamar::humble");
    }

    #[test]
    fn cleans_vpop_title_dash_artist() {
        let res = clean_track_metadata(
            "Nàng Thơ - Hoàng Dũng (Official MV)",
            "Hoàng Dũng",
            "chrome.exe",
        );
        assert_eq!(res.clean_artist, "Hoàng Dũng");
        assert_eq!(res.clean_title, "Nàng Thơ");
    }

    #[test]
    fn cleans_vpop_album_track_with_official_channel() {
        let res = clean_track_metadata(
            "Sandwich & Story - MONO (Album MỸ ĐIỆU CA - Track No.04)",
            "Mono Official",
            "chrome.exe",
        );
        assert_eq!(res.clean_artist, "MONO");
        assert_eq!(res.clean_title, "Sandwich & Story");
        assert_eq!(res.track_version, "original");
    }

    #[test]
    fn detects_track_versions_and_separates_cache_keys() {
        let orig = clean_track_metadata("Nàng Thơ", "Hoàng Dũng", "Spotify.exe");
        let remix = clean_track_metadata("Nàng Thơ (Vinahouse Remix)", "Hoàng Dũng", "chrome.exe");
        let live = clean_track_metadata("Nàng Thơ (Live at Concert)", "Hoàng Dũng", "chrome.exe");
        let sped = clean_track_metadata("Nàng Thơ (Sped Up)", "Hoàng Dũng", "chrome.exe");
        let slowed = clean_track_metadata("Nàng Thơ (Slowed + Reverb)", "Hoàng Dũng", "chrome.exe");
        assert_eq!(orig.track_version, "original");
        assert_eq!(remix.track_version, "remix");
        assert_eq!(live.track_version, "live");
        assert_eq!(sped.track_version, "sped_up");
        assert_eq!(slowed.track_version, "slowed");
        assert_ne!(orig.track_key, remix.track_key);
        assert_ne!(remix.track_key, slowed.track_key);

        // Ensure words containing "live" as a substring never false-match as Live version
        assert_eq!(detect_track_version("Stayin' Alive - Bee Gees"), "original");
        assert_eq!(detect_track_version("Alive - Sia"), "original");
        assert_eq!(detect_track_version("Oliver Tree - Miss You"), "original");
        assert_eq!(detect_track_version("Deliver Me"), "original");
        assert_eq!(detect_track_version("Nàng Thơ (Live)"), "live");
        assert_eq!(detect_track_version("Nàng Thơ - Live"), "live");
    }
}
