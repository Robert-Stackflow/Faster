//! The standalone add-task window.
//!
//! Every new download is confirmed in one small, movable window, the way
//! download managers confirm a browser click: links, torrent files, browser
//! handoffs and manual entry alike. It opens over the main window while that is
//! in view, and on the screen under the pointer otherwise.
//!
//! It is built, hidden, once the app has started and lives until the app exits:
//! closing it only hides it, so a download never waits for a webview to load.

use std::sync::Mutex;
use std::time::Duration;
use std::{
    collections::HashMap,
    sync::atomic::{AtomicU64, Ordering},
};

use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_store::StoreExt;

use super::external_input::ExternalDownloadInput;
use crate::error::AppError;

pub const PROGRESS_PREFIX: &str = "download-progress-";
const SIZES: &str = "download-window-sizes.json";
const PROGRESS_SIZE: &str = "progress";
const PROGRESS_MIN_HEIGHT: f64 = 188.0;

fn restore_size(app: &AppHandle, key: &str, config: &mut tauri::utils::config::WindowConfig) {
    if let Some([width, height]) = app
        .store(SIZES)
        .ok()
        .and_then(|store| store.get(key))
        .and_then(|value| serde_json::from_value::<[f64; 2]>(value).ok())
    {
        config.width = width.max(config.min_width.unwrap_or(1.0));
        config.height = height.max(config.min_height.unwrap_or(1.0));
    }
}

pub fn remember_progress_size(window: &tauri::Window) {
    if !window.is_minimized().unwrap_or(true) {
        remember_size(
            window.app_handle(),
            PROGRESS_SIZE,
            window.inner_size(),
            window.scale_factor(),
        );
    }
}

fn remember_size(
    app: &AppHandle,
    key: &str,
    size: tauri::Result<PhysicalSize<u32>>,
    scale: tauri::Result<f64>,
) {
    let (Ok(size), Ok(scale)) = (size, scale) else {
        return;
    };
    if size.width == 0 || size.height == 0 || scale <= 0.0 {
        return;
    }
    let size = size.to_logical::<f64>(scale);
    if let Ok(store) = app.store(SIZES) {
        store.set(key, serde_json::json!([size.width, size.height]));
        if let Err(error) = store.save() {
            log::warn!("download-window: save size failed key={key} error={error}");
        }
    }
}

#[derive(Clone, serde::Deserialize, serde::Serialize)]
pub struct ProgressTask {
    pub(super) gid: String,
    pub(super) name: String,
}

#[derive(Default)]
pub struct ProgressWindows {
    next: AtomicU64,
    tasks: Mutex<HashMap<String, Vec<ProgressTask>>>,
}

impl ProgressWindows {
    pub fn remove(&self, label: &str) {
        self.tasks
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(label);
    }
}

#[tauri::command]
pub async fn progress_window_open(
    app: AppHandle,
    tasks: Vec<ProgressTask>,
) -> Result<(), AppError> {
    open_progress(&app, tasks, true)
}

pub(super) fn open_progress(
    app: &AppHandle,
    tasks: Vec<ProgressTask>,
    hide_add: bool,
) -> Result<(), AppError> {
    if tasks.is_empty() {
        return Ok(());
    }
    let state = app.state::<ProgressWindows>();
    let label = format!(
        "{PROGRESS_PREFIX}{}",
        state.next.fetch_add(1, Ordering::Relaxed)
    );
    let mut config = secondary_window_config(app, &label)
        .map_err(|error| AppError::Io(format!("progress window: {error}")))?;
    config.title = "Faster".into();
    config.width = 568.0;
    config.height = 344.0;
    config.min_width = Some(340.0);
    config.min_height = Some(PROGRESS_MIN_HEIGHT);
    config.decorations = false;
    config.center = true;
    config.resizable = true;
    config.skip_taskbar = false;
    config.shadow = true;
    restore_size(app, PROGRESS_SIZE, &mut config);
    if hide_add {
        if let Some(add) = app.get_webview_window(LABEL) {
            add.hide()
                .map_err(|error| AppError::Io(format!("progress window: {error}")))?;
        }
    }
    state
        .tasks
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(label.clone(), tasks);
    let result =
        WebviewWindowBuilder::from_config(app, &config).and_then(WebviewWindowBuilder::build);
    if let Err(error) = result {
        state.remove(&label);
        return Err(AppError::Io(format!("progress window: {error}")));
    }
    Ok(())
}

#[tauri::command]
pub fn progress_window_tasks(window: WebviewWindow) -> Result<Vec<ProgressTask>, AppError> {
    window
        .state::<ProgressWindows>()
        .tasks
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(window.label())
        .cloned()
        .ok_or_else(|| AppError::NotFound("progress window".into()))
}

#[tauri::command]
pub fn progress_window_fit(window: WebviewWindow, height: f64) -> Result<(), AppError> {
    if !window.label().starts_with(PROGRESS_PREFIX) || !height.is_finite() || height < 0.0 {
        return Err(AppError::InvalidInput(
            "Invalid progress window height".into(),
        ));
    }
    let window_error = |error: tauri::Error| AppError::Io(format!("progress window: {error}"));
    if window.is_minimized().map_err(window_error)?
        || window.is_maximized().map_err(window_error)?
        || window.is_fullscreen().map_err(window_error)?
    {
        return Ok(());
    }
    let scale = window.scale_factor().map_err(window_error)?;
    let inner = window.inner_size().map_err(window_error)?;
    let outer = window.outer_size().map_err(window_error)?;
    let chrome = outer.height.saturating_sub(inner.height);
    let monitor = match window.current_monitor().map_err(window_error)? {
        Some(monitor) => Some(monitor),
        None => window.primary_monitor().map_err(window_error)?,
    };
    let maximum = monitor.as_ref().map_or(u32::MAX, |monitor| {
        monitor.work_area().size.height.saturating_sub(chrome)
    });
    let target = progress_content_height(height, scale, maximum);
    if inner.height == target {
        return Ok(());
    }
    window
        .set_size(PhysicalSize::new(inner.width, target))
        .map_err(window_error)?;
    if let (Some(monitor), Ok(position)) = (monitor, window.outer_position()) {
        let area = monitor.work_area();
        let outer = PhysicalSize::new(outer.width, target.saturating_add(chrome));
        let target = clamped(position, outer, area.position, area.size);
        if target != position {
            window.set_position(target).map_err(window_error)?;
        }
    }
    Ok(())
}

fn progress_content_height(height: f64, scale: f64, maximum: u32) -> u32 {
    ((height.max(PROGRESS_MIN_HEIGHT) * scale).ceil() as u32).min(maximum.max(1))
}

#[cfg(target_os = "macos")]
mod motion;

pub const LABEL: &str = "add";
const INPUT_EVENT: &str = "add-window:inputs";
/// How long a new window may take to load before it is given up.
const READY_TIMEOUT: Duration = Duration::from_secs(10);
/// Inputs for the add window, including clipboard text for its editable field.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AddWindowInputs {
    pub inputs: Vec<ExternalDownloadInput>,
    pub links: Vec<String>,
    pub clipboard_texts: Vec<String>,
    /// Batch items built by the main window; their shape belongs to the frontend.
    pub items: Vec<serde_json::Value>,
    /// Opens the dialog even when there is nothing to add yet.
    pub manual: bool,
}

impl AddWindowInputs {
    fn is_empty(&self) -> bool {
        self.inputs.is_empty()
            && self.links.is_empty()
            && self.clipboard_texts.is_empty()
            && self.items.is_empty()
            && !self.manual
    }

    fn append(&mut self, other: AddWindowInputs) {
        self.inputs.extend(other.inputs);
        for link in other.links {
            if !self.links.contains(&link) {
                self.links.push(link);
            }
        }
        self.clipboard_texts.extend(other.clipboard_texts);
        self.items.extend(other.items);
        self.manual |= other.manual;
    }
}

#[derive(Debug, Default)]
struct Inner {
    queue: AddWindowInputs,
    /// The window is being built; its frontend has not taken the queue yet.
    opening: bool,
    /// The frontend listens for inputs.
    ready: bool,
    /// The process lives in the tray without the main window, so losing the
    /// add window as the last window must not end it.
    resident: bool,
    /// The main window is being released into the tray (lightweight mode)
    /// rather than lost.
    releasing_main: bool,
    /// Counts openings, so a readiness check only judges its own window.
    generation: u64,
    /// The last window could not be created or never loaded; its inputs wait
    /// for the next request instead of reopening it at once.
    stalled: bool,
}

#[derive(Default)]
pub struct AddWindowState(Mutex<Inner>);

impl AddWindowState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Whether native inputs belong in the add window rather than the main window.
/// During startup, before the engine it would submit to is running, the main
/// window receives them and forwards them once it is ready.
pub fn wanted(app: &AppHandle) -> bool {
    app.get_webview_window(LABEL)
        .is_some_and(|window| window.is_visible().unwrap_or(false))
        || app
            .try_state::<crate::engine::supervisor::EngineSupervisor>()
            .is_some_and(|supervisor| supervisor.is_running())
}

/// Builds the window ahead of its first use, hidden, so it appears at once.
/// Only beside the main window: in the tray, lightweight mode keeps no
/// webview, so the add window is built when a download arrives (#735).
pub fn prepare(app: &AppHandle) {
    let Some(state) = app.try_state::<AddWindowState>() else {
        return;
    };
    let mut inner = state.lock();
    if inner.stalled
        || inner.opening
        || app.get_webview_window(LABEL).is_some()
        || app.get_webview_window("main").is_none()
    {
        return;
    }
    inner.opening = true;
    drop(inner);
    open(app, "prepare");
}

/// Shows the window, placed for this download, once its content is sized.
/// On macOS the window itself rises in unless `animate` is off; elsewhere the
/// page animates its panel. Main thread only: placing it reads work areas,
/// see [`screen_height`].
pub fn present(app: &AppHandle, animate: bool) -> Result<(), AppError> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| AppError::NotFound("add window".into()))?;
    let hidden = !window.is_visible().unwrap_or(false);
    if hidden {
        place(app, &window);
        #[cfg(target_os = "linux")]
        stack_over_main(app, &window);
    }
    #[cfg(target_os = "macos")]
    let entrance = hidden.then(|| motion::stage(&window, animate)).flatten();
    #[cfg(not(target_os = "macos"))]
    let _ = animate;
    let failed = |error: tauri::Error| AppError::Io(format!("add window: {error}"));
    window.show().map_err(failed)?;
    let _ = window.unminimize();
    // Browser handoffs can arrive while another process owns the foreground.
    // Raise the frame for this presentation only; the user can then switch away.
    #[cfg(target_os = "windows")]
    let raised =
        matches!(window.is_always_on_top(), Ok(false)) && window.set_always_on_top(true).is_ok();
    let focused = window.set_focus();
    #[cfg(target_os = "windows")]
    if raised {
        window.set_always_on_top(false).map_err(failed)?;
    }
    focused.map_err(failed)?;
    #[cfg(target_os = "macos")]
    if let Some(entrance) = entrance {
        entrance.run();
    }
    Ok(())
}

/// Keeps the window over the main window while that is shown. Mutter stacks a
/// newly shown window that it does not focus just below the focused one, and
/// on Wayland it ignores focus requests without an activation token: opened
/// from the main window, the add window stayed behind it. A transient window
/// is kept above its parent and takes focus, like a dialog. With the main
/// window put away, the add window stands alone. Main thread only.
#[cfg(target_os = "linux")]
fn stack_over_main(app: &AppHandle, window: &WebviewWindow) {
    use gtk::prelude::GtkWindowExt;
    let main = app
        .get_webview_window("main")
        .filter(|main| main.is_visible().unwrap_or(false))
        .and_then(|main| main.gtk_window().ok());
    match window.gtk_window() {
        Ok(native) => native.set_transient_for(main.as_ref()),
        Err(error) => log::warn!("add_window:transient-failed error={error}"),
    }
}

/// Gives the window's content `width` × `height` logical pixels, keeping its
/// top edge. On macOS the window frames its content without a margin and
/// follows it frame by frame, together with its entrance (`motion.rs`).
pub fn fit(app: &AppHandle, width: f64, height: f64) -> Result<(), AppError> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| AppError::NotFound("add window".into()))?;
    #[cfg(target_os = "macos")]
    motion::fit(&window, width, height);
    #[cfg(not(target_os = "macos"))]
    {
        window
            .set_size(tauri::LogicalSize::new(width, height))
            .map_err(|error| AppError::Io(format!("add window: {error}")))?;
        if window.is_visible().unwrap_or(false) {
            if let (Ok(position), Ok(size), Ok(Some(monitor))) = (
                window.outer_position(),
                window.outer_size(),
                window.current_monitor(),
            ) {
                let area = monitor.work_area();
                let target = clamped(position, size, area.position, area.size);
                if target != position {
                    window
                        .set_position(target)
                        .map_err(|error| AppError::Io(format!("add window: {error}")))?;
                }
            }
        }
    }
    Ok(())
}

/// Lets the window move away before it is put away: on macOS the window
/// fades out as it sinks, and this returns once it has. Elsewhere the page
/// animates its panel and this returns at once.
pub async fn leave(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let Some(window) = app.get_webview_window(LABEL) else {
            return;
        };
        let (done, finished) = tokio::sync::oneshot::channel();
        let dispatched = app.run_on_main_thread(move || {
            motion::leave(&window, move || {
                let _ = done.send(());
            });
        });
        match dispatched {
            Ok(()) => {
                let _ = finished.await;
            }
            Err(error) => log::warn!("add_window:leave-failed error={error}"),
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Hands inputs to the add window, opening it when needed.
pub fn route(app: &AppHandle, batch: AddWindowInputs, source: &'static str) {
    let Some(state) = app.try_state::<AddWindowState>() else {
        log::error!("add_window:state-unavailable source={source}");
        return;
    };
    let mut inner = state.lock();
    log::info!(
        "add_window:route source={source} inputs={} links={} clipboard={} items={} manual={} ready={} opening={}",
        batch.inputs.len(),
        batch.links.len(),
        batch.clipboard_texts.len(),
        batch.items.len(),
        batch.manual,
        inner.ready,
        inner.opening
    );
    if inner.ready {
        match app.emit_to(LABEL, INPUT_EVENT, &batch) {
            Ok(()) => return, // The receiving form presents the window.
            Err(error) => {
                log::warn!("add_window:emit-failed source={source} error={error}");
                inner.ready = false;
            }
        }
    }
    inner.queue.append(batch);
    inner.stalled = false;
    if !inner.opening && app.get_webview_window(LABEL).is_none() {
        inner.opening = true;
        inner.resident = app.get_webview_window("main").is_none();
        drop(inner);
        open(app, source);
    }
}

/// Marks the frontend ready and returns what arrived before it listened.
pub fn attach(state: &AddWindowState) -> AddWindowInputs {
    let mut inner = state.lock();
    inner.ready = true;
    inner.opening = false;
    std::mem::take(&mut inner.queue)
}

/// Stops delivery before the frontend closes the window; returns inputs that
/// arrived meanwhile, which keep the window open.
pub fn detach(state: &AddWindowState) -> AddWindowInputs {
    let mut inner = state.lock();
    let queue = std::mem::take(&mut inner.queue);
    inner.ready = inner.ready && !queue.is_empty();
    queue
}

/// Hides the window after a download was confirmed or dismissed, and returns
/// inputs that arrived while it was closing. Without the main window it is
/// destroyed instead: in the tray no webview stays behind (#735), and an app
/// that lost its main window ends as it would without it.
pub fn park(app: &AppHandle) -> AddWindowInputs {
    let (Some(window), Some(state)) = (
        app.get_webview_window(LABEL),
        app.try_state::<AddWindowState>(),
    ) else {
        return AddWindowInputs::default();
    };
    if !window.is_minimized().unwrap_or(true) {
        remember_size(app, LABEL, window.inner_size(), window.scale_factor());
    }
    if app.get_webview_window("main").is_some() {
        match window.hide() {
            Ok(()) => {
                let mut inner = state.lock();
                inner.ready = true;
                return std::mem::take(&mut inner.queue);
            }
            Err(error) => log::warn!("add_window:hide-failed error={error}"),
        }
    }
    if let Err(error) = window.destroy() {
        log::warn!("add_window:destroy-failed error={error}");
    }
    AddWindowInputs::default()
}

/// Marks the coming destruction of the main window as a release into the tray.
pub fn main_window_releasing(app: &AppHandle) {
    if let Some(state) = app.try_state::<AddWindowState>() {
        state.lock().releasing_main = true;
    }
}

/// The hidden add window goes with the main window. Released into the tray,
/// the process lives on without any webview (#735) and builds the add window
/// when a download arrives; lost otherwise (a compositor closing it outright),
/// the app ends or stays exactly as it would without it. A window in use
/// stays until it is closed.
pub fn main_window_destroyed(app: &AppHandle) {
    let Some(state) = app.try_state::<AddWindowState>() else {
        return;
    };
    let mut inner = state.lock();
    if std::mem::take(&mut inner.releasing_main) {
        inner.resident = true;
    }
    drop(inner);
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        return;
    }
    if let Err(error) = window.destroy() {
        log::warn!("add_window:destroy-failed error={error}");
    }
}

/// Clears the window's state once it is gone, and reopens it for inputs that
/// arrived while it was closing; not for those of a window that failed.
pub fn destroyed(app: &AppHandle) {
    let Some(state) = app.try_state::<AddWindowState>() else {
        return;
    };
    let mut inner = state.lock();
    inner.ready = false;
    inner.opening = false;
    inner.resident = inner.resident && app.get_webview_window("main").is_none();
    if !inner.queue.is_empty() && !inner.stalled {
        inner.opening = true;
        drop(inner);
        open(app, "reopen");
    }
}

/// Whether the last window to close was an add window opened from the tray,
/// so the implicit exit that follows must not end the process.
pub fn keeps_process(app: &AppHandle) -> bool {
    app.try_state::<AddWindowState>()
        .is_some_and(|state| state.lock().resident && app.get_webview_window("main").is_none())
}

/// Forgets tray residency once the main window exists again.
pub fn main_window_created(app: &AppHandle) {
    if let Some(state) = app.try_state::<AddWindowState>() {
        state.lock().resident = false;
    }
}

fn open(app: &AppHandle, source: &'static str) {
    let app = app.clone();
    let Some(generation) = app.try_state::<AddWindowState>().map(|state| {
        let mut inner = state.lock();
        inner.generation += 1;
        inner.generation
    }) else {
        return;
    };
    // Building a window waits on the event loop; never do it on that thread.
    tauri::async_runtime::spawn_blocking(move || {
        let built = window_config(&app)
            .and_then(|config| WebviewWindowBuilder::from_config(&app, &config))
            .and_then(WebviewWindowBuilder::build);
        match built {
            Ok(_) => {
                log::info!("add_window:opened source={source}");
                tauri::async_runtime::spawn(expect_ready(app, generation, source));
            }
            Err(error) => {
                log::error!("add_window:open-failed source={source} error={error}");
                if let Some(state) = app.try_state::<AddWindowState>() {
                    let mut inner = state.lock();
                    inner.opening = false;
                    inner.stalled = true;
                }
            }
        }
    });
}

/// The webview fills the window. Its title bar follows the main window preference.
fn window_config(app: &AppHandle) -> tauri::Result<tauri::utils::config::WindowConfig> {
    let mut config = secondary_window_config(app, LABEL)?;
    config.width = 640.0;
    config.height = 460.0;
    config.min_width = Some(340.0);
    config.min_height = Some(188.0);
    config.center = true;
    config.decorations = false;
    config.transparent = false;
    config.shadow = true;
    config.resizable = true;
    config.title_bar_style = tauri::TitleBarStyle::Visible;
    config.hidden_title = false;
    config.traffic_light_position = None;
    restore_size(app, LABEL, &mut config);
    Ok(config)
}

/// Secondary windows start from the main window's configuration. WebView2
/// refuses a second webview whose environment (browser arguments, proxy,
/// extensions) differs from the first one in the same data directory, so all
/// windows must share those settings.
pub(crate) fn secondary_window_config(
    app: &AppHandle,
    label: &str,
) -> tauri::Result<tauri::utils::config::WindowConfig> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == "main")
        .cloned()
        .ok_or(tauri::Error::WindowNotFound)?;
    config.label = label.to_owned();
    config.url = WebviewUrl::default();
    config.title = "Faster".to_owned();
    config.min_width = None;
    config.min_height = None;
    config.x = None;
    config.y = None;
    config.visible = false;
    config.resizable = false;
    config.maximizable = false;
    Ok(config)
}

/// Centers the window over the main window while that is in view, and on the
/// work area of the screen under the pointer otherwise, where the user just
/// clicked the download.
fn place(app: &AppHandle, window: &WebviewWindow) {
    let Ok(size) = window.outer_size() else {
        return;
    };
    let anchor = main_in_view(app)
        .and_then(|main| Some((main.outer_position().ok()?, main.outer_size().ok()?)))
        .or_else(|| {
            let area = *pointer_monitor(app)?.work_area();
            Some((area.position, area.size))
        });
    // Without an anchor (Wayland reports no positions) the window stays centered.
    let Some((origin, extent)) = anchor else {
        return;
    };
    let mut position = centered(origin, extent, size);
    // Keep the whole window on the screen it lands on.
    let center_x = f64::from(position.x) + f64::from(size.width) / 2.0;
    let center_y = f64::from(position.y) + f64::from(size.height) / 2.0;
    if let Some(monitor) = app.monitor_from_point(center_x, center_y).ok().flatten() {
        let area = monitor.work_area();
        position = clamped(position, size, area.position, area.size);
    }
    if let Err(error) = window.set_position(position) {
        log::warn!("add_window:place-failed error={error}");
    }
}

/// Logical height of the work area of the screen the window opens on, which
/// caps its height. Only for synchronous commands, which run on the main
/// thread: on X11 a work area is read from the X server, and Xlib calls from
/// another thread crash the process (#725).
pub fn screen_height(app: &AppHandle) -> Option<f64> {
    let monitor = main_in_view(app)
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| pointer_monitor(app))?;
    Some(f64::from(monitor.work_area().size.height) / monitor.scale_factor())
}

fn main_in_view(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
        .filter(|main| main.is_visible().unwrap_or(false) && !main.is_minimized().unwrap_or(true))
}

/// The screen under the pointer, where the user just clicked the download.
pub(crate) fn pointer_monitor(app: &AppHandle) -> Option<tauri::Monitor> {
    app.cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
}

fn centered(
    origin: PhysicalPosition<i32>,
    extent: PhysicalSize<u32>,
    size: PhysicalSize<u32>,
) -> PhysicalPosition<i32> {
    let offset = |outer: u32, inner: u32| (i64::from(outer) - i64::from(inner)) / 2;
    PhysicalPosition::new(
        (i64::from(origin.x) + offset(extent.width, size.width)) as i32,
        (i64::from(origin.y) + offset(extent.height, size.height)) as i32,
    )
}

fn clamped(
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    origin: PhysicalPosition<i32>,
    extent: PhysicalSize<u32>,
) -> PhysicalPosition<i32> {
    let axis = |at: i32, length: u32, start: i32, span: u32| {
        let end = i64::from(start) + i64::from(span) - i64::from(length);
        i64::from(at).min(end).max(i64::from(start)) as i32
    };
    PhysicalPosition::new(
        axis(position.x, size.width, origin.x, extent.width),
        axis(position.y, size.height, origin.y, extent.height),
    )
}

/// A built window may still fail to load its webview without reporting an
/// error. It is then destroyed, and its inputs wait for the next request.
async fn expect_ready(app: AppHandle, generation: u64, source: &'static str) {
    tokio::time::sleep(READY_TIMEOUT).await;
    let abandoned = app
        .try_state::<AddWindowState>()
        .is_some_and(|state| abandon(&state, generation));
    if !abandoned {
        return;
    }
    log::error!("add_window:not-ready source={source}");
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Err(error) = window.destroy() {
            log::warn!("add_window:destroy-failed error={error}");
        }
    }
}

/// Gives up on the window of this opening if its frontend never attached.
fn abandon(state: &AddWindowState, generation: u64) -> bool {
    let mut inner = state.lock();
    if inner.generation != generation || !inner.opening || inner.ready {
        return false;
    }
    inner.opening = false;
    inner.stalled = true;
    true
}

#[cfg(test)]
mod tests {
    use super::{
        abandon, attach, centered, clamped, detach, progress_content_height, AddWindowInputs,
        AddWindowState,
    };
    use tauri::{PhysicalPosition, PhysicalSize};

    #[test]
    fn progress_height_fits_content_and_respects_monitor_limits() {
        assert_eq!(progress_content_height(224.0, 1.25, 800), 280);
        assert_eq!(progress_content_height(162.0, 1.25, 800), 235);
        assert_eq!(progress_content_height(850.0, 1.25, 720), 720);
    }

    fn links(values: &[&str]) -> AddWindowInputs {
        AddWindowInputs {
            links: values.iter().map(ToString::to_string).collect(),
            ..AddWindowInputs::default()
        }
    }

    #[test]
    fn queued_inputs_reach_the_frontend_once() {
        let state = AddWindowState::default();
        {
            let mut inner = state.lock();
            inner.queue.append(links(&["magnet:?xt=a", "magnet:?xt=b"]));
            inner.queue.append(links(&["magnet:?xt=a"]));
        }
        assert_eq!(attach(&state), links(&["magnet:?xt=a", "magnet:?xt=b"]));
        assert!(attach(&state).is_empty());
    }

    #[test]
    fn inputs_arriving_while_closing_keep_the_window() {
        let state = AddWindowState::default();
        attach(&state);
        assert!(detach(&state).is_empty());
        assert!(!state.lock().ready);

        attach(&state);
        state.lock().queue.append(links(&["magnet:?xt=c"]));
        assert_eq!(detach(&state), links(&["magnet:?xt=c"]));
        assert!(state.lock().ready);
    }

    #[test]
    fn queued_clipboard_text_reaches_the_editable_field_as_its_own_input() {
        let state = AddWindowState::default();
        attach(&state);
        let texts = vec![
            "https://example.com/a.zip".to_owned(),
            "https://example.com/b.zip".to_owned(),
        ];
        for text in &texts {
            state.lock().queue.append(AddWindowInputs {
                clipboard_texts: vec![text.clone()],
                ..AddWindowInputs::default()
            });
        }
        let batch = detach(&state);
        assert_eq!(batch.clipboard_texts, texts);
        assert!(batch.links.is_empty());
        assert!(state.lock().ready);
    }

    #[test]
    fn a_window_that_never_loads_keeps_its_inputs_for_the_next_request() {
        let state = AddWindowState::default();
        {
            let mut inner = state.lock();
            inner.generation = 2;
            inner.opening = true;
            inner.queue.append(links(&["magnet:?xt=d"]));
        }
        assert!(!abandon(&state, 1));
        assert!(abandon(&state, 2));
        assert!(!state.lock().opening);
        assert!(state.lock().stalled);
        assert_eq!(attach(&state), links(&["magnet:?xt=d"]));

        state.lock().opening = true;
        assert!(!abandon(&state, 2));
    }

    #[test]
    fn a_request_for_an_empty_dialog_keeps_the_window() {
        let state = AddWindowState::default();
        attach(&state);
        state.lock().queue.append(AddWindowInputs {
            manual: true,
            ..AddWindowInputs::default()
        });
        assert!(detach(&state).manual);
        assert!(state.lock().ready);
    }

    #[test]
    fn the_window_lands_centered_and_inside_the_screen() {
        let window = PhysicalSize::new(600, 640);
        assert_eq!(
            centered(
                PhysicalPosition::new(100, 50),
                PhysicalSize::new(1000, 800),
                window
            ),
            PhysicalPosition::new(300, 130)
        );
        // A main window smaller than the add window near the screen edge.
        let position = centered(
            PhysicalPosition::new(-20, -10),
            PhysicalSize::new(400, 300),
            window,
        );
        assert_eq!(
            clamped(
                position,
                window,
                PhysicalPosition::new(0, 0),
                PhysicalSize::new(1920, 1040)
            ),
            PhysicalPosition::new(0, 0)
        );
        assert_eq!(
            clamped(
                PhysicalPosition::new(1800, 900),
                window,
                PhysicalPosition::new(0, 0),
                PhysicalSize::new(1920, 1040)
            ),
            PhysicalPosition::new(1320, 400)
        );
    }
}
