//! Speed scheduler — time-based speed limit window management.
//!
//! Checks every 60 seconds whether the current time falls within the
//! configured speed-limit schedule. On state transitions, pushes limits
//! to aria2 via `changeGlobalOption`.
//!
//! Port of the frontend `startScheduler` in `useSpeedScheduler.ts`.
//!
//! **The scheduler never modifies `speedLimitEnabled`.** It is a passive
//! layer that only controls WHEN already-enabled limits are enforced.

use super::config::RuntimeConfigState;
use super::is_in_scheduled_period;
use crate::services::tasks::TaskService;
use std::sync::Arc;
use std::time::Duration;
use tauri::Manager;
use tokio::sync::watch;

/// How often the scheduler checks the current time.
const SCHEDULER_INTERVAL: Duration = Duration::from_secs(60);

/// Handle for controlling the background scheduler.
pub struct SpeedSchedulerHandle {
    stop_tx: watch::Sender<bool>,
}

impl SpeedSchedulerHandle {
    pub fn stop(&self) {
        let _ = self.stop_tx.send(true);
    }
}

/// Spawns the speed scheduler as a background tokio task.
pub fn spawn_speed_scheduler(
    app: tauri::AppHandle,
    aria2: Arc<TaskService>,
) -> SpeedSchedulerHandle {
    let (stop_tx, stop_rx) = watch::channel(false);

    tokio::spawn(async move {
        scheduler_loop(app, aria2, stop_rx).await;
    });

    SpeedSchedulerHandle { stop_tx }
}

async fn scheduler_loop(
    app: tauri::AppHandle,
    aria2: Arc<TaskService>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let settings = app.state::<RuntimeConfigState>();
    let scheduler = app.state::<SpeedSchedulerState>();
    let mut applied = None;
    loop {
        let options = limits(&settings.snapshot().await);
        if applied.as_ref() != Some(&options) {
            match aria2.change_global_option(options.clone()).await {
                Ok(_) => applied = Some(options),
                Err(error) => log::warn!("speed_scheduler: could not apply limits: {error}"),
            }
        }

        tokio::select! {
            _ = tokio::time::sleep(SCHEDULER_INTERVAL) => {},
            _ = scheduler.1.notified() => {},
            _ = stop_rx.changed() => return,
        }
    }
}

pub(super) fn limits(
    config: &super::config::RuntimeConfig,
) -> serde_json::Map<String, serde_json::Value> {
    let enabled = config.speed_limit_enabled
        && (!config.speed_schedule_enabled
            || is_in_scheduled_period(
                &config.speed_schedule_from,
                &config.speed_schedule_to,
                config.speed_schedule_days,
            ));
    [
        (
            "max-overall-download-limit",
            config.max_overall_download_limit.as_str(),
        ),
        (
            "max-overall-upload-limit",
            config.max_overall_upload_limit.as_str(),
        ),
        ("max-download-limit", config.max_download_limit.as_str()),
        ("max-upload-limit", config.max_upload_limit.as_str()),
    ]
    .into_iter()
    .map(|(key, value)| {
        let limit = if enabled && !value.is_empty() {
            value
        } else {
            "0"
        };
        (key.into(), limit.into())
    })
    .collect()
}

/// Managed state wrapper.
pub struct SpeedSchedulerState(
    pub Arc<tokio::sync::Mutex<Option<SpeedSchedulerHandle>>>,
    pub tokio::sync::Notify,
);

impl SpeedSchedulerState {
    pub fn new() -> Self {
        Self(
            Arc::new(tokio::sync::Mutex::new(None)),
            tokio::sync::Notify::new(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::config::RuntimeConfig;

    #[test]
    fn disabled_speed_limits_clear_all_four_engine_caps() {
        let config = RuntimeConfig {
            max_overall_download_limit: "1M".into(),
            max_overall_upload_limit: "512K".into(),
            max_download_limit: "256K".into(),
            max_upload_limit: "128K".into(),
            ..RuntimeConfig::default()
        };
        assert_eq!(limits(&config).len(), 4);
        assert!(limits(&config).values().all(|value| value == "0"));
        let enabled = RuntimeConfig {
            speed_limit_enabled: true,
            ..config
        };
        assert_eq!(limits(&enabled)["max-download-limit"], "256K");
        assert_eq!(limits(&enabled)["max-overall-upload-limit"], "512K");
    }

    #[test]
    fn blank_limit_is_unlimited() {
        let config = RuntimeConfig {
            speed_limit_enabled: true,
            ..RuntimeConfig::default()
        };
        assert!(limits(&config).values().all(|value| value == "0"));
    }
}
