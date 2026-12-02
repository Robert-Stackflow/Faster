use crate::database::{DatabaseState, HistoryRecord};
use crate::engine::supervisor::EngineSupervisor;
use crate::error::AppError;
use crate::services::tasks::{files, TaskService, TaskServiceState};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_store::StoreExt;

const CHECK_INTERVAL: Duration = Duration::from_secs(60);
const RETRY_INTERVAL: Duration = Duration::from_secs(15 * 60);

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    bt_tracker: String,
    tracker_source: Vec<String>,
    custom_tracker_urls: Vec<String>,
    bt_tracker_auto_sync: bool,
    bt_tracker_sync_interval_hours: u32,
    ed2k_server_met_url: String,
    ed2k_nodes_dat_url: String,
    ed2k_bootstrap_auto_sync: bool,
    ed2k_bootstrap_sync_interval_hours: u32,
    completed_record_retention_days: u32,
    auto_delete_stale_records: bool,
    proxy: ListProxy,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct ListProxy {
    mode: String,
    server: String,
    username: String,
    password: String,
    scope: Option<Vec<String>>,
}

impl ListProxy {
    fn url(&self) -> Option<String> {
        if self
            .scope
            .as_ref()
            .is_some_and(|scope| !scope.iter().any(|item| item == "update-trackers"))
        {
            return None;
        }
        match self.mode.as_str() {
            "system" => Some(crate::commands::proxy::SYSTEM.into()),
            "manual" => {
                let mut url = url::Url::parse(&self.server).ok()?;
                if !self.username.is_empty() || !self.password.is_empty() {
                    url.set_username(&self.username).ok()?;
                    url.set_password(Some(&self.password)).ok()?;
                }
                Some(url.into())
            }
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Cache {
    sources: Vec<String>,
    updated: i64,
    trackers: Vec<String>,
}

fn due(cache: Option<&Cache>, sources: &[String], hours: u32) -> bool {
    cache.is_none_or(|cache| {
        cache.sources != sources
            || chrono::Utc::now().timestamp().saturating_sub(cache.updated)
                >= i64::from(hours.max(1)) * 3600
    })
}

fn trackers(sources: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    sources
        .into_iter()
        .flat_map(|source| {
            source
                .split([',', '\n', '\r'])
                .map(str::trim)
                .filter(|entry| {
                    url::Url::parse(entry).is_ok_and(|url| {
                        url.has_host() && matches!(url.scheme(), "http" | "https" | "udp")
                    })
                })
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .filter(|entry| seen.insert(entry.clone()))
        .collect()
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut tracker_retry = None;
        let mut ed2k_retry = None;
        let mut last_history = None;
        let mut applied_trackers = None;
        loop {
            tokio::time::sleep(CHECK_INTERVAL).await;
            if !app.state::<EngineSupervisor>().is_running() {
                continue;
            }
            let Ok(preferences) = app.store("config.json") else {
                continue;
            };
            let Some(settings) = preferences
                .get("preferences")
                .and_then(|value| serde_json::from_value::<Settings>(value).ok())
            else {
                continue;
            };
            let engine = app.state::<TaskServiceState>().0.clone();
            tokio::join!(
                update_lists(
                    &app,
                    &engine,
                    &settings,
                    &mut tracker_retry,
                    &mut applied_trackers
                ),
                update_ed2k(&app, &settings, &mut ed2k_retry),
                cleanup_history(&app, &engine, &settings, &mut last_history),
            );
        }
    });
}

async fn update_lists(
    app: &AppHandle,
    engine: &TaskService,
    settings: &Settings,
    retry: &mut Option<std::time::Instant>,
    applied: &mut Option<(u64, String)>,
) {
    let Ok(store) = app.store("maintenance.json") else {
        return;
    };
    let sources: Vec<_> = settings
        .tracker_source
        .iter()
        .chain(&settings.custom_tracker_urls)
        .map(|source| source.trim())
        .filter(|source| {
            url::Url::parse(source).is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
        })
        .map(str::to_owned)
        .collect();
    let mut cache = store
        .get("trackers")
        .and_then(|value| serde_json::from_value::<Cache>(value).ok());
    if settings.bt_tracker_auto_sync
        && !sources.is_empty()
        && due(
            cache.as_ref(),
            &sources,
            settings.bt_tracker_sync_interval_hours,
        )
        && retry.is_none_or(|attempt| attempt.elapsed() >= RETRY_INTERVAL)
    {
        *retry = Some(std::time::Instant::now());
        if let Ok(result) = crate::commands::fetch_tracker_sources(
            app.clone(),
            sources.clone(),
            settings.proxy.url(),
        )
        .await
        {
            let entries = trackers(result.data);
            if !entries.is_empty() {
                save_cache(&store, "trackers", &sources, &entries);
                cache = store
                    .get("trackers")
                    .and_then(|value| serde_json::from_value::<Cache>(value).ok());
            }
        }
    }
    let downloaded = cache
        .filter(|cache| settings.bt_tracker_auto_sync && cache.sources == sources)
        .map_or_else(Vec::new, |cache| cache.trackers);
    let merged = trackers(std::iter::once(settings.bt_tracker.clone()).chain(downloaded)).join(",");
    let next = (engine.generation(), merged);
    if applied.as_ref() != Some(&next) {
        let options = [("bt-tracker".into(), next.1.clone().into())]
            .into_iter()
            .collect();
        match engine.change_global_option(options).await {
            Ok(_) => *applied = Some(next),
            Err(error) => log::warn!("maintenance: could not apply tracker list: {error}"),
        }
    }
}

async fn update_ed2k(app: &AppHandle, settings: &Settings, retry: &mut Option<std::time::Instant>) {
    if !settings.ed2k_bootstrap_auto_sync
        || retry.is_some_and(|attempt| attempt.elapsed() < RETRY_INTERVAL)
    {
        return;
    }
    let sources = [
        settings.ed2k_server_met_url.clone(),
        settings.ed2k_nodes_dat_url.clone(),
    ];
    if sources.iter().any(|source| source.trim().is_empty()) {
        return;
    }
    let Ok(store) = app.store("maintenance.json") else {
        return;
    };
    let cache = store
        .get("ed2k")
        .and_then(|value| serde_json::from_value::<Cache>(value).ok());
    if !due(
        cache.as_ref(),
        &sources,
        settings.ed2k_bootstrap_sync_interval_hours,
    ) {
        return;
    }
    *retry = Some(std::time::Instant::now());
    match crate::commands::sync_ed2k_bootstrap_files(
        app.clone(),
        sources[0].clone(),
        sources[1].clone(),
        settings.proxy.url(),
    )
    .await
    {
        Ok(_) => save_cache(&store, "ed2k", &sources, &[]),
        Err(error) => log::warn!("maintenance: ED2K bootstrap sync failed: {error}"),
    }
}

fn save_cache(
    store: &tauri_plugin_store::Store<tauri::Wry>,
    key: &str,
    sources: &[String],
    trackers: &[String],
) {
    store.set(
        key,
        serde_json::json!({
            "sources": sources,
            "updated": chrono::Utc::now().timestamp(),
            "trackers": trackers,
        }),
    );
    if let Err(error) = store.save() {
        log::warn!("maintenance: failed to persist sync state: {error}");
    }
}

async fn cleanup_history(
    app: &AppHandle,
    engine: &std::sync::Arc<TaskService>,
    settings: &Settings,
    last: &mut Option<((bool, u32), std::time::Instant)>,
) {
    let policy = (
        settings.auto_delete_stale_records,
        settings.completed_record_retention_days,
    );
    if policy == (false, 0)
        || last.is_some_and(|(previous, ran)| {
            previous == policy && ran.elapsed() < Duration::from_secs(3600)
        })
    {
        return;
    }
    *last = Some((policy, std::time::Instant::now()));
    if let Err(error) = prune_history(app, engine, policy).await {
        log::warn!("maintenance: history cleanup failed: {error}");
    }
}

async fn prune_history(
    app: &AppHandle,
    engine: &std::sync::Arc<TaskService>,
    (missing, days): (bool, u32),
) -> Result<(), AppError> {
    let database = &app.state::<DatabaseState>().0;
    let records = database.get_records(Some("complete")).await?;
    if records.is_empty() {
        return Ok(());
    }
    let running: HashSet<_> = engine
        .tell_task_snapshot(true)
        .await?
        .into_iter()
        .filter(|task| task.status != "complete" && task.status != "removed")
        .map(|task| task.gid)
        .collect();
    let cutoff = chrono::Utc::now() - chrono::Duration::days(i64::from(days.min(3650)));
    let mut removed = false;
    for record in records {
        if running.contains(&record.gid) {
            continue;
        }
        let expired = days != 0
            && record
                .completed_at
                .as_deref()
                .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
                .is_some_and(|time| time < cutoff);
        if expired || missing && missing_content(&record).await {
            crate::commands::aria2::delete_task(
                engine,
                database,
                &record.gid,
                None,
                &HashSet::new(),
            )
            .await?;
            removed = true;
        }
    }
    if removed {
        super::pump::wake(app);
        let _ = app.emit("history:maintenance", ());
    }
    Ok(())
}

async fn missing_content(record: &HistoryRecord) -> bool {
    if let Some(dir) = record
        .dir
        .as_deref()
        .filter(|dir| Path::new(dir).is_absolute())
    {
        if tokio::fs::metadata(dir)
            .await
            .is_ok_and(|metadata| metadata.is_dir())
        {
            let paths = files::content_paths(&files::history_task(record).files, true);
            for path in paths {
                match tokio::fs::metadata(path).await {
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => return true,
                    _ => {}
                }
            }
        }
    }
    false
}
