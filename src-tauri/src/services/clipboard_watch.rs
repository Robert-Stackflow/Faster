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
use futures_util::{stream, StreamExt};
use reqwest::header::{HeaderMap, CONTENT_DISPOSITION, CONTENT_TYPE};
use reqwest::{Client, StatusCode};
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

const TICK: Duration = Duration::from_millis(800);
const MAX_CHARS: usize = 100_000;
const MAX_LINES: usize = 200;
const MAX_HEAD_PROBES: usize = 12;
const HEAD_CONCURRENCY: usize = 4;
const HEAD_TIMEOUT: Duration = Duration::from_secs(4);
static HEAD_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(HEAD_CONCURRENCY);
static DOWNLOAD_EXTENSIONS: LazyLock<HashSet<&str>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../src/shared/clipboardDownloadExtensions.json"
    ))
    .expect("valid embedded clipboard download extensions")
});
static OFFERS: Mutex<ClipboardOffers> = Mutex::new(ClipboardOffers { last: None });

struct ClipboardOffers {
    last: Option<(u64, Option<u64>)>,
}

impl ClipboardOffers {
    fn record(&mut self, text: &str, sequence: Option<u64>) -> bool {
        let mut hasher = DefaultHasher::new();
        text.trim().hash(&mut hasher);
        let next = Some((hasher.finish(), sequence));
        std::mem::replace(&mut self.last, next) != next
    }
}

fn offers() -> MutexGuard<'static, ClipboardOffers> {
    OFFERS.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn remember_current_copy(text: &str) -> bool {
    offers().record(text, change_count())
}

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
        // Keep the current contents as a baseline when watching begins (#738).
        let mut seen = change_count();
        let mut needs_text_baseline = true;
        loop {
            interval.tick().await;
            let config = app
                .state::<RuntimeConfigState>()
                .0
                .read()
                .await
                .clipboard
                .clone();
            let sequence = change_count();
            if !config.enable || !config.background {
                seen = sequence;
                needs_text_baseline = true;
                continue;
            }
            if sequence.is_some() && sequence == seen {
                continue;
            }
            let Ok(text) = app.clipboard().read_text() else {
                // Another application can briefly hold the Windows clipboard.
                // Keep this sequence pending until the data can be read.
                continue;
            };
            if sequence != change_count() {
                continue;
            }
            seen = sequence;
            if needs_text_baseline && sequence.is_none() {
                needs_text_baseline = false;
                offers().record(&text, sequence);
                continue;
            }
            // The main window handles clipboard offers when Faster has focus.
            let focused = app
                .webview_windows()
                .values()
                .any(|window| window.is_focused().unwrap_or(false));
            if focused || !offers().record(&text, sequence) {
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
    if !config.enable || !remember_current_copy(&text) {
        return Ok(());
    }
    process(&app, text, &config).await
}

#[tauri::command]
pub fn clipboard_copy_link(app: AppHandle, text: String) -> Result<(), AppError> {
    let mut recorded = offers();
    app.clipboard()
        .write_text(text.as_str())
        .map_err(|error| AppError::Io(error.to_string()))?;
    recorded.record(&text, change_count());
    Ok(())
}

async fn process(app: &AppHandle, text: String, config: &ClipboardConfig) -> Result<(), AppError> {
    let Some(resources) = resources(&text, config) else {
        return Ok(());
    };
    if config.http_files_only {
        let mut seen = HashSet::new();
        let candidates: Vec<_> = resources
            .iter()
            .flatten()
            .filter_map(|uri| http_url(uri))
            .filter(|url| !has_file_hint(url) && seen.insert(url.clone()))
            .take(MAX_HEAD_PROBES + 1)
            .collect();
        if candidates.len() > MAX_HEAD_PROBES {
            return Ok(());
        }
        if !candidates.is_empty() {
            let prefs = downloads::preferences::load(app)?;
            let verified = tokio::time::timeout(
                HEAD_TIMEOUT,
                stream::iter(candidates)
                    .map(|url| probe_file(&prefs, url))
                    .buffer_unordered(HEAD_CONCURRENCY)
                    .all(std::future::ready),
            )
            .await
            .unwrap_or(false);
            if !verified {
                return Ok(());
            }
        }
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
        log::info!("clipboard: created {} download tasks", tasks.len());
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

fn http_url(url: &str) -> Option<url::Url> {
    if url.contains(|ch: char| ch.is_whitespace() || ch == '\\') {
        return None;
    }
    let url = url::Url::parse(url).ok()?;
    matches!(url.scheme(), "http" | "https").then_some(url)
}

fn attachment(value: &str) -> bool {
    value
        .split(';')
        .next()
        .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("attachment"))
}

fn has_file_hint(url: &url::Url) -> bool {
    if url.query_pairs().any(|(key, value)| {
        (key.eq_ignore_ascii_case("response-content-disposition")
            || key.eq_ignore_ascii_case("rscd"))
            && attachment(&value)
    }) {
        return true;
    }
    let name = url.path().rsplit('/').next().unwrap_or_default();
    name.rsplit_once('.').is_some_and(|(stem, extension)| {
        !stem.is_empty() && DOWNLOAD_EXTENSIONS.contains(extension.to_ascii_lowercase().as_str())
    })
}

fn has_file_headers(status: StatusCode, headers: &HeaderMap) -> bool {
    if !status.is_success() || matches!(status, StatusCode::NO_CONTENT | StatusCode::RESET_CONTENT)
    {
        return false;
    }
    if headers
        .get(CONTENT_DISPOSITION)
        .and_then(|value| value.to_str().ok())
        .is_some_and(attachment)
    {
        return true;
    }
    let mime = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let Some((kind, subtype)) = mime.split_once('/') else {
        return false;
    };
    !subtype.is_empty()
        && (matches!(kind, "audio" | "font" | "image" | "video")
            || matches!(
                mime.as_str(),
                "text/csv"
                    | "text/calendar"
                    | "text/tab-separated-values"
                    | "application/pdf"
                    | "application/octet-stream"
                    | "application/zip"
                    | "application/gzip"
                    | "application/x-tar"
                    | "application/vnd.rar"
                    | "application/x-rar-compressed"
                    | "application/x-7z-compressed"
                    | "application/x-xz"
                    | "application/zstd"
                    | "application/x-iso9660-image"
                    | "application/x-bittorrent"
                    | "application/x-msdownload"
                    | "application/x-msi"
                    | "application/java-archive"
                    | "application/epub+zip"
                    | "application/msword"
                    | "application/postscript"
                    | "application/x-debian-package"
                    | "application/x-apple-diskimage"
            )
            || kind == "application"
                && [
                    "vnd.openxmlformats-officedocument.",
                    "vnd.oasis.opendocument.",
                    "vnd.ms-",
                    "vnd.android.package-archive",
                ]
                .iter()
                .any(|prefix| subtype.starts_with(prefix)))
}

fn has_user_info(url: &url::Url) -> bool {
    !url.username().is_empty() || url.password().is_some()
}

async fn probe_file(prefs: &downloads::preferences::Preferences, url: url::Url) -> bool {
    if has_user_info(&url) {
        return false;
    }
    let Ok(_slot) = HEAD_SLOTS.acquire().await else {
        return false;
    };
    let mut builder = Client::builder()
        .no_proxy()
        .referer(false)
        .timeout(HEAD_TIMEOUT)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > 4
                || !matches!(attempt.url().scheme(), "http" | "https")
                || has_user_info(attempt.url())
            {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }));
    if let Some(proxy) = downloads::preferences::metadata_proxy(prefs, &url) {
        let Ok(proxy) = proxy else { return false };
        builder = builder.proxy(proxy);
    }
    let Ok(client) = builder.build() else {
        return false;
    };
    client
        .head(url)
        .send()
        .await
        .is_ok_and(|response| has_file_headers(response.status(), response.headers()))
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

fn resource(line: &str, tags: &[&str], hash: bool) -> bool {
    let lower = line.to_ascii_lowercase();
    if (lower.starts_with("http://") || lower.starts_with("https://")) && http_url(line).is_none() {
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
        return resource(line, &allowed, config.bt_hash).then(|| vec![vec![line]]);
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
                .all(|uri| resource(uri, &allowed, config.bt_hash))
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

    #[test]
    fn deduplicates_one_copy_without_discarding_a_later_copy_of_the_same_link() {
        let mut offers = ClipboardOffers { last: None };
        let url = "https://example.com/a.zip";
        assert!(offers.record(url, Some(1)));
        assert!(!offers.record(" https://example.com/a.zip\n", Some(1)));
        assert!(offers.record(url, Some(2)));
        assert!(!offers.record(url, Some(2)));
        assert!(offers.record(url, None));
        assert!(!offers.record(url, None));
        assert!(offers.record("unrelated text", None));
        assert!(offers.record(url, None));
    }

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
        assert!(detect("https://example.com/page.html", &config));
        assert!(detect("https://example.com/", &config));
        assert!(!detect("https://example.com/not a link.zip", &config));
        assert!(detect("https://example.com/image.AppImage", &config));
        assert!(detect(
            "https://example.com/object?response-content-disposition=attachment%3Bfilename%3Da",
            &config
        ));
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
    }

    #[test]
    fn only_explicit_file_hints_skip_the_head_check() {
        let hinted = |url| has_file_hint(&http_url(url).unwrap());
        assert!(hinted("https://example.com/image.AppImage"));
        assert!(hinted(
            "https://example.com/object?rscd=attachment%3Bfilename%3Da"
        ));
        assert!(!hinted("https://example.com/object?rscd=inline"));
        assert!(!hinted("https://example.com/news/release.v2"));
    }

    #[tokio::test]
    async fn identifies_extensionless_files_using_only_head() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let fixture = tokio::spawn(async move {
            for (path, response) in [
                ("/redirect", "303 See Other\r\nLocation: /document\r\n"),
                ("/document", "200 OK\r\nContent-Type: application/pdf\r\n"),
                (
                    "/attachment",
                    "200 OK\r\nContent-Disposition: attachment; filename=download\r\n",
                ),
                (
                    "/page",
                    "200 OK\r\nContent-Type: text/html; charset=utf-8\r\n",
                ),
                (
                    "/unsupported",
                    "405 Method Not Allowed\r\nContent-Type: application/octet-stream\r\n",
                ),
            ] {
                let (socket, _) = listener.accept().await.unwrap();
                let mut socket = BufReader::new(socket);
                let mut line = String::new();
                socket.read_line(&mut line).await.unwrap();
                assert_eq!(line, format!("HEAD {path} HTTP/1.1\r\n"));
                while line != "\r\n" {
                    line.clear();
                    assert_ne!(socket.read_line(&mut line).await.unwrap(), 0);
                }
                socket
                    .get_mut()
                    .write_all(
                        format!(
                            "HTTP/1.1 {response}Connection: close\r\nContent-Length: 0\r\n\r\n"
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            }
        });
        let prefs =
            serde_json::from_value(serde_json::json!({"proxy": {"mode": "direct"}})).unwrap();
        for (path, expected) in [
            ("redirect", true),
            ("attachment", true),
            ("page", false),
            ("unsupported", false),
        ] {
            let url = format!("http://{address}/{path}").parse().unwrap();
            assert_eq!(probe_file(&prefs, url).await, expected, "{path}");
        }
        fixture.await.unwrap();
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
