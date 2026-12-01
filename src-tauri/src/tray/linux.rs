//! Native StatusNotifierItem activation, menus and panel reconnection.
use ksni::TrayMethods;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::AppHandle;
use zbus::names::InterfaceName;

#[derive(Default)]
struct Model {
    title: String,
    tooltip: String,
    active: bool,
    hidden: bool,
    labels: HashMap<String, String>,
}

/// A panel restarting, after resume or unlock, brings the watcher back within
/// moments; only a tray that stays gone leaves the window as the way back in.
const WATCHER_GRACE: Duration = Duration::from_secs(10);

/// Whether logind reports the user's session as locked; `None` when it cannot
/// be asked, which leaves the grace as the only wait.
async fn session_locked() -> Option<bool> {
    let read = async {
        let bus = zbus::Connection::system().await?;
        // `session/auto` is this process's session or, for a process started
        // outside one, the user's graphical session.
        let properties = zbus::fdo::PropertiesProxy::builder(&bus)
            .destination("org.freedesktop.login1")?
            .path("/org/freedesktop/login1/session/auto")?
            .build()
            .await?;
        let session = InterfaceName::from_static_str_unchecked("org.freedesktop.login1.Session");
        let value = properties.get(session, "LockedHint").await?;
        zbus::Result::Ok(bool::try_from(value)?)
    };
    read.await
        .inspect_err(|error| log::warn!("tray:lock-state-unavailable error={error}"))
        .ok()
}

struct NativeTray {
    app: AppHandle,
    model: Arc<Mutex<Model>>,
    /// Counts watcher changes, so a return cancels a pending window.
    watcher: Arc<AtomicU64>,
}

impl ksni::Tray for NativeTray {
    fn id(&self) -> String {
        crate::APP_ID.into()
    }
    fn title(&self) -> String {
        let model = self
            .model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if model.title.is_empty() {
            "Faster".into()
        } else {
            model.title.clone()
        }
    }
    fn tool_tip(&self) -> ksni::ToolTip {
        let description = self
            .model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .tooltip
            .clone();
        ksni::ToolTip {
            title: self.title(),
            description,
            ..Default::default()
        }
    }
    fn status(&self) -> ksni::Status {
        let hidden = self
            .model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .hidden;
        // Hosts leave passive items out of the panel.
        if hidden {
            ksni::Status::Passive
        } else {
            ksni::Status::Active
        }
    }
    fn activate(&mut self, _: i32, _: i32) {
        super::request_main_window(&self.app, "tray-activate", true);
    }
    fn watcher_online(&self) {
        self.watcher.fetch_add(1, Ordering::SeqCst);
        log::info!("tray:watcher-online");
    }
    fn watcher_offline(&self, reason: ksni::OfflineReason) -> bool {
        log::warn!("tray:watcher-offline reason={reason:?}");
        let change = self.watcher.fetch_add(1, Ordering::SeqCst) + 1;
        let (app, watcher) = (self.app.clone(), self.watcher.clone());
        tauri::async_runtime::spawn(async move {
            // GNOME drops the watcher while the screen is locked, so a locked
            // session keeps the window hidden and the grace restarts on unlock.
            let mut locked = false;
            loop {
                tokio::time::sleep(WATCHER_GRACE).await;
                if watcher.load(Ordering::SeqCst) != change {
                    return;
                }
                match (session_locked().await, locked) {
                    (Some(true), false) => {
                        log::info!("tray:watcher-offline-locked");
                        locked = true;
                    }
                    (Some(true), true) => {}
                    (_, true) => locked = false,
                    (_, false) => break,
                }
            }
            super::request_main_window(&app, "tray-watcher-offline", true);
        });
        true
    }
    fn icon_pixmap(&self) -> Vec<ksni::Icon> {
        let active = self
            .model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .active;
        let image = super::tray_icon_image_with_activity(active);
        let data = image
            .rgba()
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|&[r, g, b, a]| [a, r, g, b])
            .collect();
        vec![ksni::Icon {
            width: image.width() as i32,
            height: image.height() as i32,
            data,
        }]
    }
    fn menu(&self) -> Vec<ksni::MenuItem<Self>> {
        let model = self
            .model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut menu: Vec<ksni::MenuItem<Self>> = Vec::new();
        for (index, group) in super::ACTION_GROUPS.iter().enumerate() {
            if index > 0 {
                menu.push(ksni::MenuItem::Separator);
            }
            for &(id, key) in *group {
                menu.push(
                    ksni::menu::StandardItem {
                        label: model.labels.get(id).cloned().unwrap_or_else(|| key.into()),
                        activate: Box::new(move |tray: &mut Self| {
                            super::dispatch_menu_action(&tray.app, id)
                        }),
                        ..Default::default()
                    }
                    .into(),
                );
            }
        }
        menu
    }
}

pub struct TrayMenuState {
    model: Arc<Mutex<Model>>,
    handle: Arc<Mutex<Option<ksni::Handle<NativeTray>>>>,
}

impl TrayMenuState {
    fn refresh(&self) {
        let handle = self
            .handle
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some(handle) = handle {
            tauri::async_runtime::spawn(async move {
                let _ = handle.update(|_| {}).await;
            });
        }
    }
    pub fn set_title(&self, title: &str) {
        self.model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .title = title.into();
        self.refresh();
    }
    pub fn set_visible(&self, visible: bool) {
        self.model
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .hidden = !visible;
        self.refresh();
    }
    pub fn set_activity(&self, active: bool, tooltip: &str) {
        {
            let mut model = self
                .model
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            model.active = active;
            model.tooltip = tooltip.into();
        }
        self.refresh();
    }
    pub fn set_labels(&self, labels: &serde_json::Value) {
        if let Some(labels) = labels.as_object() {
            let mut model = self
                .model
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            for (id, text) in labels {
                if let Some(text) = text.as_str() {
                    model.labels.insert(id.clone(), text.into());
                }
            }
        }
        self.refresh();
    }
}

pub fn setup_tray(app: &AppHandle) -> Result<TrayMenuState, Box<dyn std::error::Error>> {
    let state = TrayMenuState {
        model: Arc::new(Mutex::new(Model {
            hidden: !crate::read_pref_bool(app, "showTrayIcon", true),
            labels: super::initial_labels(app),
            ..Model::default()
        })),
        handle: Arc::default(),
    };
    let tray = NativeTray {
        app: app.clone(),
        model: state.model.clone(),
        watcher: Arc::default(),
    };
    let destination = state.handle.clone();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match tray
            .assume_sni_available(true)
            .disable_dbus_name(sandboxed())
            .spawn()
            .await
        {
            Ok(handle) => {
                *destination
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(handle);
            }
            Err(error) => {
                log::error!("tray:registration-failed error={error}");
                super::request_main_window(&app, "tray-unavailable", true);
            }
        }
    });
    Ok(state)
}

/// Flatpak and Snap sandboxes give every app the same PID, so the
/// `org.kde.StatusNotifierItem-<pid>-<id>` name collides between apps and
/// needs an extra permission; the item registers under its unique connection
/// name instead, as ksni and Chromium do (#825).
fn sandboxed() -> bool {
    std::path::Path::new("/.flatpak-info").exists() || std::env::var_os("SNAP").is_some()
}
