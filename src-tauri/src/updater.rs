use crate::models::UpdateCheckResult;
use reqwest::Client;
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const USER_AGENT: &str = concat!("LyricPulse/", env!("CARGO_PKG_VERSION"));

fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn download_client() -> &'static Client {
    static DL_CLIENT: OnceLock<Client> = OnceLock::new();
    DL_CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    assets: Option<Vec<GhAsset>>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

/// Accepts either `owner/repo` or a full GitHub URL like `https://github.com/owner/repo`.
pub fn normalize_repo_slug(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Vui lòng nhập GitHub repo (ví dụ: ten-ban/lyric-pulse).".to_string());
    }
    let stripped = trimmed
        .strip_prefix("https://github.com/")
        .or_else(|| trimmed.strip_prefix("http://github.com/"))
        .or_else(|| trimmed.strip_prefix("github.com/"))
        .unwrap_or(trimmed)
        .trim_end_matches(".git");

    let parts: Vec<&str> = stripped.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() < 2 {
        return Err("Định dạng repo chưa đúng. Hãy nhập dạng: username/ten-repo".to_string());
    }
    let owner = parts[0];
    let repo = parts[1];
    let valid = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    };
    if !valid(owner) || !valid(repo) {
        return Err("Tên repo chứa ký tự không hợp lệ.".to_string());
    }
    Ok(format!("{}/{}", owner, repo))
}

pub fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()
        .unwrap_or("");
    let mut nums = clean
        .split('.')
        .map(|s| s.parse::<u64>().unwrap_or(0));
    (
        nums.next().unwrap_or(0),
        nums.next().unwrap_or(0),
        nums.next().unwrap_or(0),
    )
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

pub async fn check_github_release(raw_repo: &str) -> Result<UpdateCheckResult, String> {
    let effective_repo = if raw_repo.trim().is_empty() {
        "dthangitdev/lyric-pulse"
    } else {
        raw_repo
    };
    let slug = normalize_repo_slug(effective_repo)?;
    let url = format!("https://api.github.com/repos/{}/releases/latest", slug);

    let resp = http_client()
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Không thể kết nối GitHub: {}", e))?;

    if resp.status().as_u16() == 404 {
        return Err(format!(
            "Chưa tìm thấy Release nào tại github.com/{}. Hãy tạo Release đầu tiên trên GitHub.",
            slug
        ));
    }
    if !resp.status().is_success() {
        return Err(format!("GitHub API trả về mã lỗi {}", resp.status()));
    }

    let rel: GhRelease = resp
        .json()
        .await
        .map_err(|e| format!("Lỗi đọc dữ liệu Release: {}", e))?;

    let latest_clean = rel.tag_name.trim_start_matches(['v', 'V']).to_string();
    let has_update = is_newer_version(&latest_clean, CURRENT_VERSION);

    let assets = rel.assets.unwrap_or_default();
    let chosen_asset = assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        });

    Ok(UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest_clean,
        has_update,
        release_notes: rel.body.unwrap_or_default(),
        release_url: rel.html_url,
        download_url: chosen_asset.map(|a| a.browser_download_url.clone()),
        asset_name: chosen_asset.map(|a| a.name.clone()),
    })
}

pub async fn download_and_launch_installer(
    download_url: &str,
    asset_name: &str,
) -> Result<PathBuf, String> {
    let lower = download_url.to_lowercase();
    if !lower.starts_with("https://github.com/")
        && !lower.starts_with("https://objects.githubusercontent.com/")
        && !lower.starts_with("https://release-assets.githubusercontent.com/")
    {
        return Err("URL tải bản cập nhật không hợp lệ (chỉ hỗ trợ GitHub Releases).".to_string());
    }

    let safe_name: String = asset_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    let file_name = if safe_name.to_lowercase().ends_with(".exe") {
        format!("LyricPulse_Update_{}", safe_name)
    } else {
        "LyricPulse_Update_setup.exe".to_string()
    };

    let dest = std::env::temp_dir().join(file_name);

    let resp = download_client()
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Tải bản cập nhật thất bại: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Không tải được file cài đặt (HTTP {}).", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lỗi khi nhận dữ liệu cài đặt: {}", e))?;

    fs::write(&dest, &bytes).map_err(|e| format!("Không thể lưu file tạm: {}", e))?;

    Command::new(&dest)
        .spawn()
        .map_err(|e| format!("Không thể khởi chạy bộ cài đặt: {}", e))?;

    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_github_repo_inputs() {
        assert_eq!(
            normalize_repo_slug("dthang/lyric-pulse").unwrap(),
            "dthang/lyric-pulse"
        );
        assert_eq!(
            normalize_repo_slug("https://github.com/dthang/lyric-pulse.git").unwrap(),
            "dthang/lyric-pulse"
        );
        assert!(normalize_repo_slug("invalid").is_err());
    }

    #[test]
    fn compares_semver_versions() {
        assert!(is_newer_version("v0.1.1", "0.1.0"));
        assert!(is_newer_version("0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.0.9", "0.1.0"));
    }
}
