//! Offers links copied in other applications while Faster stays in the
//! background (#793, #797). The main window otherwise reads the clipboard
//! when it gains focus. Both paths use this service to submit the copied
//! resources or pass the original snapshot to the add window.
use super::{
    add_window::{self, AddWindowInputs, ProgressTask},
    config::{ClipboardConfig, RuntimeConfigState},
    downloads,
};
use crate::{engine::supervisor::EngineOperationCause, error::AppError};
use std::collections::HashSet;
use std::sync::LazyLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

const TICK: Duration = Duration::from_millis(800);
const MAX_CHARS: usize = 100_000;
const MAX_LINES: usize = 200;
static DOWNLOAD_EXTENSIONS: LazyLock<HashSet<&str>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../src/shared/clipboardDownloadExtensions.json"
    ))
    .expect("valid embedded clipboard download extensions")
});

/// A number that changes with every copy, where the system keeps one; reading
/// it is far cheaper than reading the text.
#[cfg(windows)]
fn change_count() -> Option<u64> {
    // SAFETY: takes no arguments and only reads a counter.
    Some(unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() }.into())
}

#[cfg(target_os = "macos")]
fn change_count() -> Option<u64> {
    let board = objc2_app_kit::NSPasteboard::generalPasteboard();
    u64::try_from(board.changeCount()).ok()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn change_count() -> Option<u64> {
    None
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(TICK);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        // What the clipboard held when watching began is not offered (#738).
        let mut watching = false;
        let mut count = None;
        loop {
            interval.tick().await;
            let config = app
                .state::<RuntimeConfigState>()
                .0
                .read()
                .await
                .clipboard
                .clone();
            if !config.enable || !config.background {
                watching = false;
                continue;
            }
            let now = change_count();
            if watching && now.is_some() && now == count {
                continue;
            }
            count = now;
            let Ok(text) = app.clipboard().read_text() else {
                watching = true;
                continue;
            };
            if !watching {
                watching = true;
                crate::commands::clipboard_offer(text);
                continue;
            }
            // The main window handles clipboard offers when Faster has focus.
            let focused = app
                .webview_windows()
                .values()
                .any(|window| window.is_focused().unwrap_or(false));
            if focused {
                continue;
            }
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = process(&app, text, &config).await {
                    log::warn!("clipboard: download failed: {error}");
                }
            });
        }
    });
}

#[tauri::command]
pub async fn clipboard_process(app: AppHandle, text: String) -> Result<(), AppError> {
    let config = app.state::<RuntimeConfigState>().snapshot().await.clipboard;
    process(&app, text, &config).await
}

async fn process(app: &AppHandle, text: String, config: &ClipboardConfig) -> Result<(), AppError> {
    let Some(resources) = resources(&text, config) else {
        return Ok(());
    };
    if !crate::commands::clipboard_offer(text.clone()) {
        return Ok(());
    }
    if !config.auto_download {
        add_window::route(
            app,
            AddWindowInputs {
                clipboard_texts: vec![text],
                ..Default::default()
            },
            "clipboard",
        );
        return Ok(());
    }

    crate::commands::database_initialize(app.clone()).await?;
    crate::commands::engine_ensure_running(app.clone(), EngineOperationCause::Startup).await?;
    let prefs = downloads::preferences::load(app)?;
    let mut tasks = Vec::new();
    let mut first_error = None;
    let mut seen = HashSet::new();
    for group in resources {
        let uris: Vec<_> = group.iter().map(|uri| normalize_uri(uri)).collect();
        if !seen.insert(uris[0].clone()) {
            continue;
        }
        let name = url::Url::parse(group[0])
            .ok()
            .and_then(|url| url.path_segments()?.next_back().map(str::to_owned))
            .filter(|name| !name.is_empty())
            .map(|name| {
                urlencoding::decode(&name)
                    .map_or_else(|_| name.clone(), std::borrow::Cow::into_owned)
            });
        match downloads::submit_clipboard(app, &prefs, uris).await {
            Ok(gid) => tasks.push(ProgressTask {
                name: name.unwrap_or_else(|| gid.clone()),
                gid,
            }),
            Err(error) => {
                first_error.get_or_insert(error);
            }
        }
    }
    if !tasks.is_empty() {
        let _ = app.emit("add-window:submitted", ());
        add_window::open_progress(app, tasks, false)?;
    }
    first_error.map_or(Ok(()), Err)
}

fn normalize_uri(uri: &str) -> String {
    match (info_hash(uri), uri.len()) {
        (true, 64) => format!("magnet:?xt=urn:btmh:1220{uri}"),
        (true, _) => format!("magnet:?xt=urn:btih:{uri}"),
        _ => uri.to_owned(),
    }
}

fn is_file_url(url: &str) -> bool {
    if url.contains(|ch: char| ch.is_whitespace() || ch == '\\') {
        return false;
    }
    let Ok(url) = url::Url::parse(url) else {
        return false;
    };
    if url.query_pairs().any(|(key, value)| {
        (key.eq_ignore_ascii_case("response-content-disposition")
            || key.eq_ignore_ascii_case("rscd"))
            && value
                .split(';')
                .next()
                .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("attachment"))
    }) {
        return true;
    }
    let name = url.path().rsplit('/').next().unwrap_or_default();
    name.rsplit_once('.').is_some_and(|(stem, extension)| {
        !stem.is_empty() && DOWNLOAD_EXTENSIONS.contains(extension.to_ascii_lowercase().as_str())
    })
}

fn info_hash(line: &str) -> bool {
    match line.len() {
        40 | 64 => line.chars().all(|ch| ch.is_ascii_hexdigit()),
        32 => line
            .chars()
            .all(|ch| ch.is_ascii_uppercase() || ('2'..='7').contains(&ch)),
        _ => false,
    }
}

fn allowed_tags(config: &ClipboardConfig) -> Vec<&'static str> {
    [
        (config.http, &["http://", "https://"][..]),
        (config.sftp, &["sftp://"]),
        (config.magnet, &["magnet:"]),
        (config.ed2k, &["ed2k://"]),
        (config.thunder, &["thunder://"]),
    ]
    .into_iter()
    .filter(|(on, _)| *on)
    .flat_map(|(_, tags)| tags.iter().copied())
    .collect()
}

fn resource(line: &str, tags: &[&str], hash: bool, files_only: bool) -> bool {
    let lower = line.to_ascii_lowercase();
    if files_only
        && (lower.starts_with("http://") || lower.starts_with("https://"))
        && !is_file_url(line)
    {
        return false;
    }
    tags.iter()
        .any(|tag| lower.starts_with(tag) && line.len() > tag.len())
        || (hash && info_hash(line))
}

/// Parses copied resources into separate tasks or tab-separated mirrors.
/// Indented options are accepted as aria2 input syntax but never executed.
fn resources<'a>(text: &'a str, config: &ClipboardConfig) -> Option<Vec<Vec<&'a str>>> {
    if !config.enable || text.is_empty() || text.chars().count() > MAX_CHARS {
        return None;
    }
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.is_empty() || lines.len() > MAX_LINES {
        return None;
    }
    let allowed = allowed_tags(config);
    if let [line] = lines[..] {
        return resource(line, &allowed, config.bt_hash, config.http_files_only)
            .then(|| vec![vec![line]]);
    }
    let mut entries = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let indented = raw.starts_with([' ', '\t']);
        let option = line.split_once('=').is_some_and(|(key, _)| {
            !key.is_empty()
                && key
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
        });
        if indented && option && !entries.is_empty() {
            continue;
        }
        let uris: Vec<&str> = line
            .split('\t')
            .map(str::trim)
            .filter(|uri| !uri.is_empty())
            .collect();
        if uris.is_empty()
            || !uris
                .iter()
                .all(|uri| resource(uri, &allowed, config.bt_hash, config.http_files_only))
        {
            return None;
        }
        entries.push(uris);
    }
    (!entries.is_empty()).then_some(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detect(text: &str, config: &ClipboardConfig) -> bool {
        resources(text, config).is_some()
    }

    fn config() -> ClipboardConfig {
        ClipboardConfig {
            background: true,
            ..ClipboardConfig::default()
        }
    }

    #[test]
    fn detects_links_like_the_add_window() {
        let config = config();
        assert!(detect("https://example.com/a.zip", &config));
        assert!(!detect("https://example.com/page.html", &config));
        assert!(!detect("https://example.com/", &config));
        assert!(!detect("https://example.com/news/release.v2", &config));
        assert!(!detect("https://example.com/not a link.zip", &config));
        assert!(detect("https://example.com/image.AppImage", &config));
        assert!(detect(
            "https://example.com/object?response-content-disposition=attachment%3Bfilename%3Da",
            &config
        ));
        assert!(!detect("https://example.com/object?rscd=inline", &config));
        assert!(detect("magnet:?xt=urn:btih:abc", &config));
        assert!(detect(&"a".repeat(40), &config));
        assert!(!detect("see https://example.com/a.zip", &config));
        assert!(detect(
            "https://example.com/a.zip\n  out=dir/a.zip\nhttps://example.com/b.zip\thttps://mirror.example/b.zip\n",
            &config
        ));
        assert!(!detect("https://example.com/a.zip\nhello", &config));
        let off = ClipboardConfig {
            http: false,
            ..config.clone()
        };
        assert!(!detect("https://example.com/a.zip", &off));
        let pages = ClipboardConfig {
            http_files_only: false,
            ..config
        };
        assert!(detect("https://example.com/", &pages));
    }

    #[test]
    fn copied_batches_keep_mirrors_but_never_apply_copied_options() {
        let text = "https://example.com/a.zip\thttps://mirror.example/a.zip\n  out=a.zip\nhttps://example.com/b.zip";
        assert_eq!(
            resources(text, &config()),
            Some(vec![
                vec!["https://example.com/a.zip", "https://mirror.example/a.zip"],
                vec!["https://example.com/b.zip"],
            ]),
        );
        let no_http = ClipboardConfig {
            http: false,
            ..config()
        };
        assert!(!detect(text, &no_http));
    }

    #[test]
    fn wraps_bare_hashes_for_native_task_creation() {
        let v1 = "a".repeat(40);
        let v2 = "b".repeat(64);
        assert_eq!(normalize_uri(&v1), format!("magnet:?xt=urn:btih:{v1}"));
        assert_eq!(normalize_uri(&v2), format!("magnet:?xt=urn:btmh:1220{v2}"));
        assert_eq!(
            normalize_uri("https://example.com/a.zip"),
            "https://example.com/a.zip"
        );
    }
}
