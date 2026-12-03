use crate::services::{
    add_window::{self, ProgressTask},
    frontend_action::{self, FrontendActionChannel, FrontendActionKind},
};
use serde::Deserialize;
use tauri::AppHandle;

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum DownloadBehavior {
    Confirm,
    #[default]
    Background,
    Progress,
    Show,
}

impl DownloadBehavior {
    pub(in crate::services) fn present(
        self,
        app: &AppHandle,
        tasks: impl FnOnce() -> Vec<ProgressTask>,
        source: &'static str,
    ) {
        match self {
            Self::Progress => {
                // The download already belongs to the engine even if the window cannot open.
                if let Err(error) = add_window::open_progress(app, tasks(), false) {
                    log::warn!("downloads: progress window failed source={source}: {error}");
                }
            }
            Self::Show => frontend_action::dispatch_frontend_action(
                app,
                FrontendActionChannel::TrayMenuAction,
                FrontendActionKind::ShowDownloads,
                source,
            ),
            Self::Background | Self::Confirm => {}
        }
    }
}
