use super::{
    engine_unavailable, is_connector_request, read_api_secret, validate_bearer_token,
    ActionResponse, ApiContext,
};
use crate::{
    aria2::types::Aria2Task,
    commands::{open_path_normalized, show_item_in_dir},
    services::tasks::TaskServiceState,
};
use axum::{
    extract::{ConnectInfo, Path, State},
    http::{HeaderMap, StatusCode},
    Extension, Json,
};
use std::{
    ffi::OsStr,
    net::SocketAddr,
    path::{Path as FilePath, PathBuf},
    sync::Arc,
};
use tauri::Manager;

pub(super) type Peer = Option<Extension<ConnectInfo<SocketAddr>>>;
type ActionResult = Result<Json<ActionResponse>, (StatusCode, Json<serde_json::Value>)>;

pub(super) fn can_open_from(peer: &Peer, headers: &HeaderMap, secret: &str) -> bool {
    !secret.is_empty()
        && is_connector_request(headers)
        && peer
            .as_ref()
            .is_some_and(|Extension(ConnectInfo(address))| {
                address.ip().to_canonical().is_loopback()
            })
}

pub(super) fn can_open_task(task: &Aria2Task) -> bool {
    task.status == "complete"
        || (matches!(task.status.as_str(), "active" | "paused")
            && task.seeder.as_deref() == Some("true")
            && (task.bittorrent.is_some() || task.ed2k.is_some()))
}

fn target_path(task: &Aria2Task) -> PathBuf {
    // Match the main window: multi-file torrents open their root; single files
    // prefer the selected file, then fall back to the download directory.
    let folder = FilePath::new(&task.dir);
    if task.files.len() > 1 {
        if let Some(info) = task.bittorrent.as_ref().and_then(|bt| bt.info.as_ref()) {
            if FilePath::new(&info.name).file_name() == Some(OsStr::new(&info.name)) {
                return folder.join(&info.name);
            }
        }
    }
    task.files
        .iter()
        .find(|file| file.selected == "true")
        .or_else(|| task.files.first())
        .filter(|file| !file.path.is_empty())
        .map_or_else(|| folder.to_path_buf(), |file| PathBuf::from(&file.path))
}

pub(super) async fn open(
    State(ctx): State<Arc<ApiContext>>,
    peer: Peer,
    headers: HeaderMap,
    Path(gid): Path<String>,
) -> ActionResult {
    let secret = read_api_secret(&ctx.app);
    validate_bearer_token(&headers, &secret)
        .map_err(|status| (status, Json(serde_json::Value::Null)))?;
    if !can_open_from(&peer, &headers, &secret) {
        return Err((StatusCode::FORBIDDEN, Json(serde_json::Value::Null)));
    }
    run(&ctx, &gid, true).await
}

pub(super) async fn reveal(
    State(ctx): State<Arc<ApiContext>>,
    headers: HeaderMap,
    Path(gid): Path<String>,
) -> ActionResult {
    validate_bearer_token(&headers, &read_api_secret(&ctx.app))
        .map_err(|status| (status, Json(serde_json::Value::Null)))?;
    run(&ctx, &gid, false).await
}

async fn run(ctx: &ApiContext, gid: &str, open: bool) -> ActionResult {
    let engine = ctx
        .app
        .try_state::<TaskServiceState>()
        .ok_or_else(|| engine_unavailable(&ctx.app))?;
    let result = async {
        if engine.0.tasks.is_internal(gid).await {
            return Err("Task is unavailable".to_string());
        }
        let task = engine
            .0
            .tell_status(gid)
            .await
            .map_err(|error| error.to_string())?;
        if open && !can_open_task(&task) {
            return Err("The download is still in progress".to_string());
        }
        let target = target_path(&task);
        let folder = PathBuf::from(task.dir);
        let app = ctx.app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if target.is_absolute() && (target.is_file() || target.is_dir()) {
                let path = target.to_string_lossy().into_owned();
                let result = if open || (target == folder && target.is_dir()) {
                    open_path_normalized(app, path)
                } else {
                    show_item_in_dir(path)
                };
                return result.map_err(|error| error.to_string());
            }
            if !open && folder.is_absolute() && folder.is_dir() {
                return open_path_normalized(app, folder.to_string_lossy().into_owned())
                    .map_err(|error| error.to_string());
            }
            Err("The download is no longer on disk".to_string())
        })
        .await
        .map_err(|error| error.to_string())?
    }
    .await;
    Ok(Json(match result {
        Ok(()) => ActionResponse {
            status: "ok".into(),
            error: None,
        },
        Err(error) => ActionResponse {
            status: "error".into(),
            error: Some(error),
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aria2::types::{Aria2BtInfo, Aria2BtName, Aria2File};

    #[test]
    fn open_requires_a_configured_secret_and_a_local_connector() {
        let peer = |address: &str| Some(Extension(ConnectInfo(address.parse().unwrap())));
        let local = peer("127.0.0.1:15425");
        let remote = peer("192.0.2.1:15425");
        let mut headers = HeaderMap::new();
        assert!(!can_open_from(&local, &headers, "secret"));
        headers.insert("x-faster-client", "faster-connector".parse().unwrap());
        assert!(can_open_from(&local, &headers, "secret"));
        assert!(!can_open_from(&local, &headers, ""));
        assert!(!can_open_from(&remote, &headers, "secret"));
        assert!(!can_open_from(&None, &headers, "secret"));
    }

    #[test]
    fn resolves_completed_files_and_multi_file_torrent_roots() {
        let mut task = Aria2Task {
            status: "complete".into(),
            dir: "/downloads".into(),
            files: vec![
                Aria2File {
                    path: "/downloads/example/a".into(),
                    selected: "false".into(),
                    ..Default::default()
                },
                Aria2File {
                    path: "/downloads/example/b".into(),
                    selected: "true".into(),
                    ..Default::default()
                },
            ],
            bittorrent: Some(Aria2BtInfo {
                info: Some(Aria2BtName {
                    name: "example".into(),
                }),
                ..Default::default()
            }),
            ..Default::default()
        };
        assert!(can_open_task(&task));
        assert_eq!(
            target_path(&task),
            PathBuf::from("/downloads").join("example")
        );
        let info = task.bittorrent.as_mut().unwrap().info.as_mut().unwrap();
        info.name = "../outside".into();
        assert_eq!(target_path(&task), PathBuf::from("/downloads/example/b"));
        task.status = "paused".into();
        task.seeder = Some("true".into());
        assert!(can_open_task(&task));
        task.bittorrent = None;
        assert_eq!(target_path(&task), PathBuf::from("/downloads/example/b"));
        task.status = "active".to_owned();
        assert!(!can_open_task(&task));
    }
}
