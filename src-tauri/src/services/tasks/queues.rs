use super::{bittorrent, TaskService, TaskServiceState};
use crate::{
    aria2::types::Aria2Task,
    database::{
        task_queues::{QueueSchedule, TaskQueue, TaskQueues},
        Database, DatabaseState,
    },
    error::AppError,
};
use chrono::{DateTime, Local, TimeZone};
use std::collections::HashSet;
use tauri::{AppHandle, Manager, State};

fn can_resume(task: &Aria2Task) -> bool {
    !bittorrent::needs_selection(task)
        && !task
            .media
            .as_ref()
            .is_some_and(|media| media.state == "awaiting-selection")
}

#[derive(Debug, PartialEq, Eq)]
enum Transition {
    Pause,
    Resume,
}

fn transition(status: &str, open: bool, scheduled_pause: bool) -> Option<Transition> {
    match (status, open, scheduled_pause) {
        ("waiting" | "active", false, _) => Some(Transition::Pause),
        ("paused", true, true) => Some(Transition::Resume),
        _ => None,
    }
}

/// Apply the current local window to the visible task snapshot. A task is
/// resumed only when this scheduler owns its recorded pause.
pub async fn reconcile(
    app: &AppHandle,
    engine: &TaskService,
    tasks: &[Aria2Task],
) -> Result<(), AppError> {
    let Some(database) = app.try_state::<DatabaseState>() else {
        return Ok(());
    };
    if !database.0.is_ready().await {
        return Ok(());
    }
    reconcile_at(&database.0, engine, tasks, &Local::now()).await
}

async fn reconcile_at(
    database: &Database,
    engine: &TaskService,
    tasks: &[Aria2Task],
    now: &DateTime<impl TimeZone>,
) -> Result<(), AppError> {
    let Ok(_mutation) = engine.mutation.try_lock() else {
        return Ok(());
    };
    let queues = database.task_queues().await?;
    if queues.assignments.is_empty() {
        return Ok(());
    }
    for task in tasks {
        let Some(assignment) = queues.assignments.get(&task.gid) else {
            continue;
        };
        let open = queues.allows_task(&task.gid, now);
        let Some(expected) = transition(&task.status, open, assignment.paused_by_schedule) else {
            continue;
        };
        // Snapshot collection precedes the mutation lock. Do not claim a pause
        // the user made between collection and taking the lock.
        let current = match engine.tell_status(&task.gid).await {
            Ok(current) => current,
            Err(error) => {
                log::debug!("task queues: status unavailable for {}: {error}", task.gid);
                continue;
            }
        };
        if transition(&current.status, open, assignment.paused_by_schedule).as_ref()
            != Some(&expected)
        {
            continue;
        }
        let result = match expected {
            Transition::Pause => {
                // Journal before telling the engine to pause so a restart can
                // recover ownership even if the app exits after the RPC.
                database.set_queue_pause(&task.gid, true).await?;
                engine.force_pause(&task.gid).await
            }
            Transition::Resume if can_resume(&current) => match engine.unpause(&task.gid).await {
                Ok(result) => {
                    // Leave the pause journaled until aria2 saves the resumed state.
                    engine.save_session().await?;
                    database.set_queue_pause(&task.gid, false).await?;
                    Ok(result)
                }
                Err(error) => Err(error),
            },
            Transition::Resume => continue,
        };
        if let Err(error) = result {
            log::warn!(
                "task queues: {:?} could not be applied to {}: {error}",
                expected,
                task.gid
            );
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn list_task_queues(database: State<'_, DatabaseState>) -> Result<TaskQueues, AppError> {
    database.0.task_queues().await
}

#[tauri::command]
pub async fn save_task_queue(
    app: AppHandle,
    state: State<'_, TaskServiceState>,
    database: State<'_, DatabaseState>,
    id: Option<String>,
    name: String,
    schedule: Option<QueueSchedule>,
) -> Result<TaskQueue, AppError> {
    let _mutation = state.0.mutation.lock().await;
    let queue = database.0.save_task_queue(id, name, schedule).await?;
    crate::services::pump::wake(&app);
    Ok(queue)
}

#[tauri::command]
pub async fn move_tasks_to_queue(
    app: AppHandle,
    state: State<'_, TaskServiceState>,
    database: State<'_, DatabaseState>,
    gids: Vec<String>,
    queue_id: Option<String>,
) -> Result<(), AppError> {
    if gids.is_empty() {
        return Ok(());
    }
    let _mutation = state.0.mutation.lock().await;
    let tasks = state.0.tell_task_snapshot(false).await?;
    let eligible: HashSet<&str> = tasks
        .iter()
        .filter(|task| matches!(task.status.as_str(), "active" | "waiting" | "paused"))
        .map(|task| task.gid.as_str())
        .collect();
    if gids.iter().any(|gid| !eligible.contains(gid.as_str())) {
        return Err(AppError::Conflict(
            "Only unfinished downloads can be moved between queues".into(),
        ));
    }
    database
        .0
        .move_to_task_queue(&gids, queue_id.as_deref())
        .await?;
    crate::services::pump::wake(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn overnight_start_restores_only_the_schedulers_pause_after_restart() {
        use axum::{extract::State, routing::post, Json, Router};
        use chrono::Utc;
        use serde_json::{json, Value};
        use std::{collections::HashMap, sync::Arc};
        use tokio::{net::TcpListener, sync::Mutex};

        fn snapshot(gid: &str, status: &str) -> Value {
            json!({
                "gid": gid, "status": status, "totalLength": "100", "completedLength": "10",
                "uploadLength": "0", "downloadSpeed": "0", "uploadSpeed": "0",
                "connections": "0", "dir": "."
            })
        }

        type EngineStatuses = Arc<Mutex<HashMap<String, &'static str>>>;
        async fn rpc(
            State(statuses): State<EngineStatuses>,
            Json(request): Json<Value>,
        ) -> Json<Value> {
            let mut statuses = statuses.lock().await;
            let gid = request["params"][0].as_str().unwrap_or("");
            let result = match request["method"].as_str().unwrap() {
                "aria2.tellStatus" => snapshot(gid, statuses[gid]),
                "aria2.forcePause" => {
                    statuses.insert(gid.to_owned(), "paused");
                    json!(gid)
                }
                "aria2.unpause" => {
                    statuses.insert(gid.to_owned(), "waiting");
                    json!(gid)
                }
                "aria2.saveSession" => json!("OK"),
                method => panic!("unexpected test RPC {method}"),
            };
            Json(json!({ "id": request["id"], "jsonrpc": "2.0", "result": result }))
        }

        let statuses = Arc::new(Mutex::new(HashMap::from([
            ("scheduled".into(), "active"),
            ("manual".into(), "paused"),
        ])));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let router = Router::new()
            .route("/jsonrpc", post(rpc))
            .with_state(statuses.clone());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("history.db");
        let database = Database::open(&path).unwrap();
        let queue = database
            .save_task_queue(
                None,
                "Friday night".into(),
                Some(QueueSchedule {
                    start_minute: 23 * 60,
                    stop_minute: 4 * 60,
                    weekdays: 1 << 4,
                }),
            )
            .await
            .unwrap();
        database
            .move_to_task_queue(&["scheduled".into(), "manual".into()], Some(&queue.id))
            .await
            .unwrap();
        let engine = TaskService::new(port, String::new());
        let before_opening = Utc.with_ymd_and_hms(2026, 12, 4, 22, 59, 0).unwrap();
        let snapshots = |active_or_paused| {
            [
                snapshot("scheduled", active_or_paused),
                snapshot("manual", "active"),
            ]
            .into_iter()
            .map(|task| serde_json::from_value(task).unwrap())
            .collect::<Vec<_>>()
        };
        // The pump read the manual task before the user paused it.
        reconcile_at(&database, &engine, &snapshots("active"), &before_opening)
            .await
            .unwrap();
        assert_eq!(statuses.lock().await["scheduled"], "paused");
        database.close().await;

        let database = Database::open(&path).unwrap();
        let engine = TaskService::new(port, String::new());
        let after_midnight = Utc.with_ymd_and_hms(2026, 12, 5, 1, 0, 0).unwrap();
        reconcile_at(&database, &engine, &snapshots("paused"), &after_midnight)
            .await
            .unwrap();
        let statuses = statuses.lock().await;
        assert_eq!(statuses["scheduled"], "waiting");
        assert_eq!(statuses["manual"], "paused");
        let loaded = database.task_queues().await.unwrap();
        assert!(!loaded
            .assignments
            .values()
            .any(|assignment| assignment.paused_by_schedule));
        server.abort();
    }

    #[tokio::test]
    #[ignore = "starts the bundled aria2 binary"]
    async fn queue_window_recovers_across_an_actual_engine_restart() {
        use axum::{body::Body, routing::get, Router};
        use chrono::Utc;
        use serde_json::json;
        use std::{
            path::Path,
            process::{Child, Command, Stdio},
            time::Duration,
        };
        use tokio::net::TcpListener;

        struct EngineProcess(Child);
        impl Drop for EngineProcess {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }

        async fn launch(root: &Path) -> (EngineProcess, TaskService) {
            let port = std::net::TcpListener::bind("127.0.0.1:0")
                .unwrap()
                .local_addr()
                .unwrap()
                .port();
            let session = root.join("aria2.session");
            let child = Command::new(crate::services::engine_fetch::e2e::binary())
                .args([
                    "--no-conf=true".to_owned(),
                    "--enable-rpc=true".into(),
                    "--rpc-listen-all=false".into(),
                    "--rpc-secret=queue-schedule-test".into(),
                    "--enable-dht=false".into(),
                    "--bt-port-mapping=false".into(),
                    format!("--rpc-listen-port={port}"),
                    format!("--dir={}", root.join("downloads").display()),
                    format!("--state-dir={}", root.join("engine").display()),
                    format!("--input-file={}", session.display()),
                    format!("--save-session={}", session.display()),
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let process = EngineProcess(child);
            let engine = TaskService::new(port, "queue-schedule-test".into());
            for _ in 0..100 {
                if engine.get_version().await.is_ok() {
                    return (process, engine);
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("bundled aria2 did not answer");
        }

        async fn wait_for_status(engine: &TaskService, gid: &str, statuses: &[&str]) {
            for _ in 0..100 {
                if engine
                    .tell_status(gid)
                    .await
                    .is_ok_and(|task| statuses.contains(&task.status.as_str()))
                {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("task {gid} did not enter {statuses:?}");
        }

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/slow", listener.local_addr().unwrap());
        let router = Router::new().route(
            "/slow",
            get(|| async {
                Body::from_stream(futures_util::stream::unfold(0u32, |index| async move {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    (index < 180).then(|| (Ok::<_, std::io::Error>(vec![0u8; 8192]), index + 1))
                }))
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        std::fs::write(root.join("aria2.session"), "").unwrap();
        let db_path = root.join("history.db");
        let database = Database::open(&db_path).unwrap();
        let queue = database
            .save_task_queue(
                None,
                "Friday nights".into(),
                Some(QueueSchedule {
                    start_minute: 23 * 60,
                    stop_minute: 4 * 60,
                    weekdays: 1 << 4,
                }),
            )
            .await
            .unwrap();
        let (process, engine) = launch(root).await;
        let scheduled = engine
            .add_uri(vec![url.clone()], json!({"out": "scheduled.bin"}))
            .await
            .unwrap();
        let manual = engine
            .add_uri(vec![url], json!({"out": "manual.bin", "pause": "true"}))
            .await
            .unwrap();
        database
            .move_to_task_queue(&[scheduled.clone(), manual.clone()], Some(&queue.id))
            .await
            .unwrap();
        wait_for_status(&engine, &scheduled, &["waiting", "active"]).await;

        let before_open = Utc.with_ymd_and_hms(2026, 12, 4, 22, 59, 0).unwrap();
        reconcile_at(
            &database,
            &engine,
            &engine.tell_task_snapshot(false).await.unwrap(),
            &before_open,
        )
        .await
        .unwrap();
        wait_for_status(&engine, &scheduled, &["paused"]).await;
        wait_for_status(&engine, &manual, &["paused"]).await;
        engine.save_session().await.unwrap();
        drop(process);
        database.close().await;

        let (_process, engine) = launch(root).await;
        let database = Database::open(&db_path).unwrap();
        wait_for_status(&engine, &scheduled, &["paused"]).await;
        wait_for_status(&engine, &manual, &["paused"]).await;
        let after_midnight = Utc.with_ymd_and_hms(2026, 12, 5, 1, 0, 0).unwrap();
        reconcile_at(
            &database,
            &engine,
            &engine.tell_task_snapshot(false).await.unwrap(),
            &after_midnight,
        )
        .await
        .unwrap();
        wait_for_status(&engine, &scheduled, &["waiting", "active"]).await;
        assert_eq!(engine.tell_status(&manual).await.unwrap().status, "paused");
        server.abort();
    }
    #[test]
    fn a_window_only_resumes_pauses_owned_by_the_scheduler() {
        assert_eq!(transition("paused", true, false), None);
        assert_eq!(transition("paused", true, true), Some(Transition::Resume));
        assert_eq!(transition("paused", false, false), None);
        assert_eq!(transition("waiting", false, false), Some(Transition::Pause));
        assert_eq!(transition("active", false, true), Some(Transition::Pause));
        assert_eq!(transition("complete", true, true), None);
    }
}
