//! Host-side orchestration: one transparent always-on-top stage window per
//! display, archive pinning, cross-display carry/drop, Ctrl-through hit
//! testing, reminder snapshots and the pointer sensor thread. This port
//! mirrors the state machine in `electron/main/index.ts`.
//!
//! Threading notes for Tauri on Windows:
//! - Sync commands and window callbacks run on the main thread. Blocking
//!   window getters (`hwnd`, `outer_position`, ...) must not be called there
//!   from inside a callback that Tauri is servicing, and `build()` deadlocks
//!   on the main thread, so stage windows are always created on a worker
//!   thread (`tauri::async_runtime::spawn_blocking`).
//! - All mutable state lives behind one mutex; window operations are issued
//!   after the lock is released.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use serde_json::Value;
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::displays::{
    nearest_display, resolve_beast_drop, stage_outer_edges, BeastDropInput,
    BeastDropResolution, DisplayRect, DropDisplay, Point, DRAG_OUT_EDGE_PX,
};
use crate::protocol::*;
use crate::window_ops;

pub const MAIN_LABEL: &str = "main";
static STAGE_COUNTER: AtomicU64 = AtomicU64::new(1);
const HIDE_DELAY_MS: u64 = 320;
const UNPIN_RESTORE_DELAY_MS: u64 = 30;

#[derive(Debug, Clone)]
pub struct DisplayInfo {
    pub id: i64,
    /// Full display bounds in DIPs (what Electron calls `display.bounds`).
    pub bounds: DisplayRect,
    /// Work area in DIPs (what Electron calls `display.workArea`); stages are
    /// placed here, exactly as `stageBounds()` in the Electron host did.
    pub work: DisplayRect,
    pub scale: f64,
}

fn monitor_id(position: tauri::PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>) -> i64 {
    // Stable within a session: derive from physical geometry.
    let x = position.x as i64;
    let y = position.y as i64;
    let w = size.width as i64;
    let h = size.height as i64;
    ((x & 0xffff) << 48) ^ ((y & 0xffff) << 32) ^ ((w & 0xffff) << 16) ^ (h & 0xffff)
}

impl crate::displays::HasBounds for DisplayInfo {
    fn bounds(&self) -> DisplayRect {
        self.bounds
    }
    fn display_id(&self) -> i64 {
        self.id
    }
}

fn physical_rect_to_dip(rect: DisplayRect, scale: f64) -> DisplayRect {
    // Chromium's `ScaleToEnclosingRect(rect, 1 / scale)`: floor the origin,
    // ceil the exclusive far edge, then subtract. This is the conversion
    // Electron's `screen` API uses, so stage/pointer coordinates match the
    // Electron build exactly.
    let left = (rect.x / scale).floor();
    let top = (rect.y / scale).floor();
    let right = ((rect.x + rect.width) / scale).ceil();
    let bottom = ((rect.y + rect.height) / scale).ceil();
    DisplayRect {
        x: left,
        y: top,
        width: (right - left).max(0.0),
        height: (bottom - top).max(0.0),
    }
}

impl DisplayInfo {
    fn from_monitor(monitor: &tauri::Monitor) -> Self {
        let position = *monitor.position();
        let size = *monitor.size();
        let scale = monitor.scale_factor();
        let bounds_phys = DisplayRect {
            x: position.x as f64,
            y: position.y as f64,
            width: size.width as f64,
            height: size.height as f64,
        };
        let work = monitor.work_area();
        let work_phys = DisplayRect {
            x: work.position.x as f64,
            y: work.position.y as f64,
            width: work.size.width as f64,
            height: work.size.height as f64,
        };
        Self {
            id: monitor_id(position, size),
            bounds: physical_rect_to_dip(bounds_phys, scale),
            work: physical_rect_to_dip(work_phys, scale),
            scale,
        }
    }
}

#[derive(Clone)]
struct Stage {
    label: String,
    display_id: i64,
    ready: bool,
    loaded: bool,
    /// True once the page has finished loading at least once. Only a reload
    /// of an already-loaded page may drop its papers; the initial load must
    /// keep papers registered while the stage was still starting up.
    loaded_once: bool,
    interactive: bool,
    busy: bool,
    hide_generation: u64,
    /// DIP origin of the stage window (display work-area top-left); the
    /// pointer sensor subtracts it from the screen DIP cursor to obtain
    /// stage-local CSS pixels.
    work_origin: (f64, f64),
    pointer_channel: Option<tauri::ipc::Channel<PointerSample>>,
}

#[derive(Default)]
struct Inner {
    stages: HashMap<i64, Stage>,
    current_reminders: Vec<ReminderView>,
    sound_enabled: bool,
    control_through: bool,
    archive_open_id: Option<String>,
    archive_open_display_id: Option<i64>,
    pinned_archive_ids: Vec<String>,
    pinned_archive_display: HashMap<String, i64>,
    /// Screen-DIP centre for a paper pinned from the pasture's in-app
    /// archive, so the floating paper appears where the modal was. Absent
    /// for papers pinned on the stage itself.
    pinned_archive_position: HashMap<String, ScreenPoint>,
    archive_states: HashMap<String, ArchiveStatePayload>,
    drag_preview: Option<DragPreviewBeast>,
    carried_beast: Option<CarriedBeastPose>,
    carried_source_display_id: Option<i64>,
    beast_display: HashMap<String, i64>,
    spawn_overrides: HashMap<String, SpawnPoint>,
    displays_cache: Vec<DisplayInfo>,
    /// Set once the pasture window is closing; suppresses new stages and
    /// rehoming while the stages are torn down.
    closing: bool,
}

pub struct Host {
    inner: Mutex<Inner>,
    repository: crate::repository::RanchRepository,
    app: Mutex<Option<AppHandle>>,
    version: String,
    boot_document: Mutex<Option<crate::ranch::RanchDocument>>,
    boot_warning: Mutex<Option<String>>,
}

impl Host {
    /// Convert a physical screen point to the DIP point Chromium would
    /// report for it: find the display that contains it (physical), then
    /// scale relative to that display's physical origin.
    fn physical_to_dip(&self, displays: &[DisplayInfo], x: f64, y: f64) -> (f64, f64, Option<i64>) {
        for d in displays {
            let px = d.bounds.x * d.scale;
            let py = d.bounds.y * d.scale;
            let pw = d.bounds.width * d.scale;
            let ph = d.bounds.height * d.scale;
            if x >= px && x < px + pw && y >= py && y < py + ph {
                return (
                    d.bounds.x + (x - px) / d.scale,
                    d.bounds.y + (y - py) / d.scale,
                    Some(d.id),
                );
            }
        }
        (x, y, None)
    }

    pub fn new(
        repository: crate::repository::RanchRepository,
        version: String,
        document: crate::ranch::RanchDocument,
        warning: Option<String>,
    ) -> Arc<Self> {
        Arc::new(Self {
            inner: Mutex::new(Inner {
                sound_enabled: document.settings.sound_enabled,
                ..Inner::default()
            }),
            repository,
            app: Mutex::new(None),
            version,
            boot_document: Mutex::new(Some(document)),
            boot_warning: Mutex::new(warning),
        })
    }

    pub fn set_app(&self, app: AppHandle) {
        *self.app.lock().unwrap_or_else(|e| e.into_inner()) = Some(app);
    }

    pub fn app(&self) -> Option<AppHandle> {
        self.app.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    pub fn repository(&self) -> &crate::repository::RanchRepository {
        &self.repository
    }

    /// The document read at startup (or recovered). Kept for the lifetime of
    /// the run so a renderer reload receives the same startup snapshot.
    pub fn bootstrap_document(&self) -> (crate::ranch::RanchDocument, Option<String>) {
        let document = self
            .boot_document
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .unwrap_or_else(crate::ranch::empty_document);
        let warning = self
            .boot_warning
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        (document, warning)
    }

    fn display_list(&self) -> Vec<DisplayInfo> {
        let Some(app) = self.app() else {
            return Vec::new();
        };
        let Some(anchor) = app.get_webview_window(MAIN_LABEL) else {
            return Vec::new();
        };
        let monitors = anchor.available_monitors().unwrap_or_default();
        let mut seen: HashSet<i64> = HashSet::new();
        let mut list = Vec::new();
        for monitor in &monitors {
            let info = DisplayInfo::from_monitor(monitor);
            if seen.insert(info.id) {
                list.push(info);
            }
        }
        if let Ok(mut inner) = self.inner.lock() {
            inner.displays_cache = list.clone();
        }
        list
    }

    fn display_for_point(&self, x: f64, y: f64) -> Option<DisplayInfo> {
        let displays = self.display_list();
        nearest_display(&displays, Point { x, y }).cloned()
    }

    fn display_containing_physical(&self, displays: &[DisplayInfo], x: f64, y: f64) -> Option<i64> {
        for d in displays {
            let rect = DisplayRect {
                x: d.bounds.x * d.scale,
                y: d.bounds.y * d.scale,
                width: d.bounds.width * d.scale,
                height: d.bounds.height * d.scale,
            };
            if crate::displays::rect_contains_point(&rect, x, y) {
                return Some(d.id);
            }
        }
        displays.first().map(|d| d.id)
    }

    fn cursor_display_id(&self) -> Option<i64> {
        let sample = crate::win32::sample_pointer();
        let displays = self.display_list();
        self.display_containing_physical(&displays, sample.x, sample.y)
    }

    fn stage_info_for(&self, display: &DisplayInfo, displays: &[DisplayInfo]) -> OverlayStageInfo {
        let others: Vec<DisplayRect> = displays
            .iter()
            .filter(|d| d.id != display.id)
            .map(|d| d.bounds)
            .collect();
        OverlayStageInfo {
            bounds: StageBounds {
                x: display.bounds.x,
                y: display.bounds.y,
                width: display.bounds.width,
                height: display.bounds.height,
            },
            outer_edges: stage_outer_edges(&display.bounds, &others),
        }
    }

    // ------------------------------------------------------------------
    // Stage lifecycle
    // ------------------------------------------------------------------

    /// Ensure a stage exists for `display_id`. The window itself is built on
    /// a worker thread; the stage entry appears immediately with
    /// `ready = false` and the page-load callback drives the rest.
    fn ensure_stage(self: &Arc<Self>, display_id: i64) -> Option<String> {
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closing {
                return None;
            }
            if let Some(stage) = inner.stages.get(&display_id) {
                return Some(stage.label.clone());
            }
        }
        let displays = self.display_list();
        let display = displays.iter().find(|d| d.id == display_id)?.clone();
        let app = self.app()?;
        let counter = STAGE_COUNTER.fetch_add(1, Ordering::Relaxed);
        let label = format!("stage-{counter}");
        let work = display.work;
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.stages.insert(
                display_id,
                Stage {
                    label: label.clone(),
                    display_id,
                    ready: false,
                    loaded: false,
                    loaded_once: false,
                    interactive: false,
                    busy: false,
                    hide_generation: 0,
                    work_origin: (work.x, work.y),
                    pointer_channel: None,
                },
            );
        }
        let host = Arc::downgrade(self);
        let spawn_label = label.clone();
        let app_for_thread = app.clone();
        // Window creation blocks on the event loop; never do it on the main
        // thread (Tauri/WebView2 deadlock documented on Windows).
        std::thread::spawn(move || {
            let label_for_load = spawn_label.clone();
            let weak_for_load: Weak<Host> = host.clone();
            let label_for_destroy = spawn_label.clone();
            let weak_for_destroy: Weak<Host> = host.clone();
            let weak_for_fail: Weak<Host> = host.clone();
            let label_for_fail = spawn_label.clone();
            let builder = WebviewWindowBuilder::new(
                &app_for_thread,
                &spawn_label,
                WebviewUrl::App("overlay.html".into()),
            )
            .title("Pen Reminder")
            .inner_size(work.width, work.height)
            .position(work.x, work.y)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .additional_browser_args(window_ops::STAGE_BROWSER_ARGS)
            .disable_drag_drop_handler()
            .on_navigation(|url| is_allowed_navigation(url.as_str()))
            .on_page_load(move |_window, payload| {
                let Some(host) = weak_for_load.upgrade() else {
                    return;
                };
                match payload.event() {
                    PageLoadEvent::Started => host.stage_did_start_loading(&label_for_load),
                    PageLoadEvent::Finished => host.stage_did_finish_loading(&label_for_load),
                }
            });
            let window = match builder.build() {
                Ok(window) => window,
                Err(error) => {
                    eprintln!("[pen] failed to create stage window: {error}");
                    if let Some(host) = weak_for_fail.upgrade() {
                        host.stage_creation_failed(&label_for_fail);
                    }
                    return;
                }
            };
            let _ = window.set_ignore_cursor_events(true);
            window_ops::keep_off_taskbar(&window);
            window_ops::disable_context_menu(&window);
            window_ops::disable_browser_accelerators(&window);
            let _ = window.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    if let Some(host) = weak_for_destroy.upgrade() {
                        host.stage_destroyed(&label_for_destroy);
                    }
                }
            });
        });
        Some(label)
    }

    fn stage_creation_failed(self: &Arc<Self>, label: &str) {
        let display_id = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(id) = inner
                .stages
                .iter()
                .find(|(_, s)| s.label == label)
                .map(|(id, _)| *id)
            else {
                return;
            };
            inner.stages.remove(&id);
            id
        };
        self.cleanup_stage_state(display_id);
    }

    fn stage_did_start_loading(self: &Arc<Self>, label: &str) {
        let app = self.app();
        let mut broadcast_null = false;
        let (display_id, clear_papers) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.values_mut().find(|s| s.label == label) else {
                return;
            };
            let stage_display = stage.display_id;
            // A first load has nothing to lose: papers pinned before the
            // stage finished loading (e.g. pinned from the pasture, which
            // created this stage) are still waiting to be replayed. Only a
            // reload of an already-loaded page drops them.
            let clear_papers = stage.loaded_once;
            stage.ready = false;
            stage.loaded = false;
            stage.interactive = false;
            stage.busy = false;
            stage.pointer_channel = None;
            if inner.carried_source_display_id == Some(stage_display) {
                inner.carried_beast = None;
                inner.carried_source_display_id = None;
                broadcast_null = true;
            }
            (stage_display, clear_papers)
        };
        if broadcast_null {
            if let Some(app) = app {
                let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                for stage in inner.stages.values() {
                    emit_to(&app, &stage.label, events::OVERLAY_CARRY_STATE, Value::Null);
                }
            }
        }
        if let Some(window) = self.stage_window(label) {
            window_ops::restore_stage_passive(&window);
        }
        if clear_papers {
            self.clear_stage_papers(display_id);
        }
        self.apply_stage_hit_test(display_id);
    }

    fn stage_did_finish_loading(self: &Arc<Self>, label: &str) {
        // The document finished loading, but the renderer registers its
        // event listeners asynchronously; the host replays state once both
        // the load finished and the renderer registered its pointer channel.
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(stage) = inner.stages.values_mut().find(|s| s.label == label) {
                stage.loaded = true;
                stage.loaded_once = true;
            }
        }
        self.maybe_complete_stage(label);
    }

    /// Called when the renderer has armed its listeners: complete the stage
    /// startup exactly once, once the page load has also finished.
    pub fn overlay_ready(self: &Arc<Self>, label: &str) {
        self.maybe_complete_stage(label);
    }

    fn maybe_complete_stage(self: &Arc<Self>, label: &str) {
        let complete = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            match inner.stages.values().find(|s| s.label == label) {
                Some(stage) => stage.loaded && stage.pointer_channel.is_some() && !stage.ready,
                None => false,
            }
        };
        if !complete {
            return;
        }
        let Some(app) = self.app() else { return };
        let displays = self.display_list();
        let (
            display_id,
            info,
            archive_states,
            pinned,
            reminders,
            sound,
            control,
            drag,
            carried,
            source_here,
            focusable,
            occupants,
        ) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.values_mut().find(|s| s.label == label) else {
                return;
            };
            if stage.ready || !stage.loaded || stage.pointer_channel.is_none() {
                return;
            }
            stage.ready = true;
            stage.interactive = false;
            stage.busy = false;
            let display_id = stage.display_id;
            let info = displays
                .iter()
                .find(|d| d.id == display_id)
                .map(|d| self.stage_info_for(d, &displays));
            let archive_ids = stage_archive_ids_locked(&inner, display_id);
            let archive_states: Vec<ArchiveStatePayload> = archive_ids
                .iter()
                .filter_map(|id| inner.archive_states.get(id).cloned())
                .collect();
            let pinned = pinned_ids_on_locked(&inner, display_id);
            let reminders = reminders_for_display_locked(&inner, display_id);
            let sound = inner.sound_enabled;
            let control = inner.control_through;
            let drag = inner.drag_preview.clone();
            let source_here = inner.carried_source_display_id == Some(display_id);
            let carried = inner.carried_beast.clone();
            let focusable = (inner.archive_open_id.is_some()
                && inner.archive_open_display_id == Some(display_id))
                || !pinned.is_empty();
            let occupants = stage_has_occupants_locked(&inner, display_id, &displays);
            (
                display_id,
                info,
                archive_states,
                pinned,
                reminders,
                sound,
                control,
                drag,
                carried,
                source_here,
                focusable,
                occupants,
            )
        };
        if let Some(info) = info {
            emit_to(&app, label, events::OVERLAY_STAGE_INFO, info);
        }
        emit_to(&app, label, events::OVERLAY_SOUND_STATE, sound);
        emit_to(&app, label, events::OVERLAY_CONTROL_STATE, control);
        for state in &archive_states {
            notify_archive_opened(&app, &state.animal_id);
        }
        emit_to(&app, label, events::OVERLAY_PINNED_ARCHIVES, pinned);
        emit_to(&app, label, events::OVERLAY_STATE, reminders);
        emit_to(
            &app,
            label,
            events::OVERLAY_DRAG_PREVIEW,
            drag.unwrap_or_else(DragPreviewBeast::inactive),
        );
        if source_here {
            emit_to(&app, label, events::OVERLAY_CARRY_STATE, Value::Null);
        } else if let Some(beast) = carried {
            emit_to(&app, label, events::OVERLAY_CARRY_STATE, beast);
        }
        if let Some(window) = self.stage_window(label) {
            window_ops::set_stage_focusable(&window, focusable);
        }
        if !occupants {
            self.schedule_stage_teardown(display_id);
            return;
        }
        if let Some(window) = self.stage_window(label) {
            if window.is_visible().unwrap_or(false) {
                self.apply_stage_hit_test(display_id);
                return;
            }
        }
        self.present_stage(display_id);
        // Archive contents are replayed after the opened notices so a paper
        // that mounts late still receives its state (the renderer buffers
        // both events).
        for state in &archive_states {
            self.send_overlay_archive_state(state);
        }
    }

    fn stage_destroyed(self: &Arc<Self>, label: &str) {
        let display_id = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(id) = inner
                .stages
                .iter()
                .find(|(_, s)| s.label == label)
                .map(|(id, _)| *id)
            else {
                return;
            };
            inner.stages.remove(&id);
            id
        };
        self.cleanup_stage_state(display_id);
    }

    fn stage_window(&self, label: &str) -> Option<WebviewWindow> {
        let app = self.app()?;
        app.get_webview_window(label)
    }

    fn stage_window_by_display(&self, display_id: i64) -> Option<WebviewWindow> {
        let label = self.stage_label(display_id)?;
        self.stage_window(&label)
    }

    fn stage_label(&self, display_id: i64) -> Option<String> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.stages.get(&display_id).map(|s| s.label.clone())
    }

    fn stage_label_of(&self, label: &str) -> Option<i64> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner
            .stages
            .values()
            .find(|s| s.label == label)
            .map(|s| s.display_id)
    }

    pub fn has_ready_stage(&self) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.stages.values().any(|s| s.ready && s.pointer_channel.is_some())
    }

    fn present_stage(&self, display_id: i64) {
        let Some(window) = self.stage_window_by_display(display_id) else {
            return;
        };
        let visible = window.is_visible().unwrap_or(false);
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.get_mut(&display_id) else {
                return;
            };
            if !stage.ready {
                return;
            }
            stage.hide_generation = stage.hide_generation.wrapping_add(1);
            if visible {
                return;
            }
            stage.interactive = false;
            stage.busy = false;
        }
        window_ops::present_stage(&window);
    }

    fn restore_stage_passive(&self, display_id: i64) {
        let Some(window) = self.stage_window_by_display(display_id) else {
            return;
        };
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(stage) = inner.stages.get_mut(&display_id) {
                stage.interactive = false;
                stage.busy = false;
            }
        }
        window_ops::restore_stage_passive(&window);
    }

    fn schedule_stage_teardown(self: &Arc<Self>, display_id: i64) {
        let generation = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.get_mut(&display_id) else {
                return;
            };
            if stage.hide_generation >> 63 == 1 {
                // A teardown timer is already armed for this stage; the top
                // bit marks that.
                return;
            }
            stage.hide_generation |= 1 << 63;
            stage.hide_generation
        };
        let weak: Weak<Host> = Arc::downgrade(self);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(HIDE_DELAY_MS));
            let Some(host) = weak.upgrade() else { return };
            let displays = host.display_list();
            let should_destroy = {
                let mut inner = host.inner.lock().unwrap_or_else(|e| e.into_inner());
                match inner.stages.get_mut(&display_id) {
                    Some(stage) if stage.hide_generation == generation => {
                        !stage_has_occupants_locked(&inner, display_id, &displays)
                    }
                    _ => false,
                }
            };
            if should_destroy {
                host.destroy_stage_now(display_id);
            }
        });
    }

    fn destroy_stage_now(self: &Arc<Self>, display_id: i64) {
        let label = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.remove(&display_id) else {
                return;
            };
            stage.label
        };
        self.cleanup_stage_state(display_id);
        if let Some(window) = self.stage_window(&label) {
            // `destroy` cannot run from the main thread through Tauri's user
            // message path; it posts directly to the event loop proxy.
            window_ops::destroy(&window);
        }
    }

    fn cleanup_stage_state(self: &Arc<Self>, display_id: i64) {
        self.clear_stage_papers(display_id);
        let app = self.app();
        let broadcast = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.carried_source_display_id == Some(display_id) {
                inner.carried_beast = None;
                inner.carried_source_display_id = None;
                true
            } else {
                false
            }
        };
        if broadcast {
            if let Some(app) = app {
                let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                for stage in inner.stages.values() {
                    emit_to(&app, &stage.label, events::OVERLAY_CARRY_STATE, Value::Null);
                }
            }
        }
        self.rehome_beasts(display_id);
    }

    fn rehome_beasts(self: &Arc<Self>, removed_display_id: i64) {
        if self.app().is_none() {
            return;
        }
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closing {
                return;
            }
        }
        let Some(fallback_id) = self.cursor_display_id() else {
            return;
        };
        let changed = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let keys: Vec<String> = inner
                .beast_display
                .iter()
                .filter(|(_, d)| **d == removed_display_id)
                .map(|(k, _)| k.clone())
                .collect();
            if keys.is_empty() {
                false
            } else {
                for key in keys {
                    inner.beast_display.insert(key.clone(), fallback_id);
                    inner.spawn_overrides.remove(&key);
                }
                true
            }
        };
        if !changed {
            return;
        }
        self.ensure_stage(fallback_id);
        self.broadcast_reminders();
        self.present_stage(fallback_id);
        self.reconcile_stages();
    }

    fn reconcile_stages(self: &Arc<Self>) {
        let displays = self.display_list();
        let ids: Vec<i64> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.stages.keys().copied().collect()
        };
        for display_id in ids {
            let (occupants, ready) = {
                let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                let ready = inner
                    .stages
                    .get(&display_id)
                    .map(|s| s.ready)
                    .unwrap_or(false);
                (
                    stage_has_occupants_locked(&inner, display_id, &displays),
                    ready,
                )
            };
            if occupants && ready {
                self.present_stage(display_id);
            } else if !occupants {
                self.schedule_stage_teardown(display_id);
            }
        }
    }

    // ------------------------------------------------------------------
    // Hit testing and Ctrl-through
    // ------------------------------------------------------------------

    fn stage_ctrl_gate_locked(inner: &Inner, display_id: i64, busy: bool) -> bool {
        if !inner.control_through || busy {
            return false;
        }
        if pinned_ids_on_locked(inner, display_id).is_empty() {
            return false;
        }
        if inner.archive_open_id.is_some() && inner.archive_open_display_id == Some(display_id) {
            return false;
        }
        true
    }

    fn apply_stage_hit_test(&self, display_id: i64) {
        let Some(window) = self.stage_window_by_display(display_id) else {
            return;
        };
        let ignore = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.get(&display_id) else {
                return;
            };
            let gate = Self::stage_ctrl_gate_locked(&inner, display_id, stage.busy);
            !stage.interactive || gate
        };
        window_ops::set_stage_ignore_cursor(&window, ignore);
    }

    pub fn set_global_control_through(&self, value: bool) {
        let app = self.app();
        let (labels, ids) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.control_through == value {
                return;
            }
            inner.control_through = value;
            (
                inner.stages.values().map(|s| s.label.clone()).collect::<Vec<_>>(),
                inner.stages.keys().copied().collect::<Vec<_>>(),
            )
        };
        if let Some(app) = app {
            for label in &labels {
                emit_to(&app, label, events::OVERLAY_CONTROL_STATE, value);
            }
        }
        for id in ids {
            self.apply_stage_hit_test(id);
        }
    }

    pub fn set_stage_interactive(&self, label: &str, interactive: bool) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.get_mut(&display_id) else {
                return;
            };
            stage.interactive = interactive;
        }
        self.apply_stage_hit_test(display_id);
    }

    pub fn set_stage_busy(&self, label: &str, busy: bool) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(stage) = inner.stages.get_mut(&display_id) else {
                return;
            };
            stage.busy = busy;
        }
        self.apply_stage_hit_test(display_id);
    }

    /// A stage renderer registers its pointer channel; the sensor thread
    /// publishes samples to every registered channel while any stage is
    /// showing.
    pub fn register_pointer_channel(
        &self,
        label: &str,
        channel: tauri::ipc::Channel<PointerSample>,
    ) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(stage) = inner.stages.get_mut(&display_id) {
            stage.pointer_channel = Some(channel);
        }
    }

    /// Feed one pointer sample to every stage that has a pointer channel.
    /// `(x, y)` and `buttons`/`ctrl` are in physical screen pixels.
    pub fn push_pointer_sample(&self, x: f64, y: f64, buttons: u32, ctrl: bool) {
        let mut sends: Vec<(tauri::ipc::Channel<PointerSample>, PointerSample)> = Vec::new();
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let displays = &inner.displays_cache;
            let (screen_x, screen_y, hit_id) = self.physical_to_dip(displays, x, y);
            for stage in inner.stages.values() {
                let Some(channel) = &stage.pointer_channel else {
                    continue;
                };
                if !stage.ready {
                    continue;
                }
                let (width, height) = displays
                    .iter()
                    .find(|d| d.id == stage.display_id)
                    .map(|d| (d.work.width, d.work.height))
                    .unwrap_or((1920.0, 1080.0));
                let local_x = screen_x - stage.work_origin.0;
                let local_y = screen_y - stage.work_origin.1;
                // A stage only sees the pointer while it is on its own
                // display, so a neighbouring monitor never reacts to it.
                let inside = hit_id == Some(stage.display_id)
                    && local_x >= 0.0
                    && local_y >= 0.0
                    && local_x < width
                    && local_y < height;
                let sample = if inside {
                    PointerSample {
                        screen_x,
                        screen_y,
                        client_x: local_x,
                        client_y: local_y,
                        buttons,
                        ctrl,
                        inside: true,
                    }
                } else {
                    PointerSample::inactive(screen_x, screen_y, buttons, ctrl)
                };
                sends.push((channel.clone(), sample));
            }
        }
        for (channel, sample) in sends {
            let _ = channel.send(sample);
        }
    }

    // ------------------------------------------------------------------
    // Archive papers
    // ------------------------------------------------------------------

    fn send_overlay_archive_state(&self, state: &ArchiveStatePayload) {
        let target = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.archive_open_id.as_deref() == Some(state.animal_id.as_str()) {
                inner.archive_open_display_id
            } else {
                inner.pinned_archive_display.get(&state.animal_id).copied()
            }
        };
        let Some(display_id) = target else {
            return;
        };
        let Some(label) = self.stage_label(display_id) else {
            return;
        };
        let ready = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stages
                .get(&display_id)
                .map(|s| s.ready)
                .unwrap_or(false)
        };
        if !ready {
            return;
        }
        if let Some(app) = self.app() {
            emit_to(&app, &label, events::OVERLAY_ARCHIVE_STATE, state);
        }
    }

    fn forget_archive(&self, animal_id: &str) {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_states.remove(animal_id);
        }
        if let Some(app) = self.app() {
            notify_archive_closed(&app, animal_id);
        }
    }

    fn clear_stage_papers(&self, display_id: i64) -> Vec<String> {
        let (closed, label) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let mut closed: Vec<String> = Vec::new();
            if inner.archive_open_display_id == Some(display_id) {
                if let Some(id) = inner.archive_open_id.take() {
                    closed.push(id);
                }
                inner.archive_open_display_id = None;
            }
            let ids: Vec<String> = inner
                .pinned_archive_display
                .iter()
                .filter(|(_, d)| **d == display_id)
                .map(|(id, _)| id.clone())
                .collect();
            for animal_id in ids {
                inner.pinned_archive_display.remove(&animal_id);
                inner.pinned_archive_position.remove(&animal_id);
                inner.pinned_archive_ids.retain(|x| x != &animal_id);
                if !closed.contains(&animal_id) {
                    closed.push(animal_id);
                }
            }
            for animal_id in &closed {
                inner.archive_states.remove(animal_id);
            }
            let label = inner.stages.get(&display_id).map(|s| s.label.clone());
            (closed, label)
        };
        if let Some(app) = self.app() {
            for animal_id in &closed {
                notify_archive_closed(&app, animal_id);
            }
            if let Some(label) = &label {
                let pinned = {
                    let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    pinned_ids_on_locked(&inner, display_id)
                };
                emit_to(&app, label, events::OVERLAY_PINNED_ARCHIVES, pinned);
            }
        }
        self.apply_stage_hit_test(display_id);
        closed
    }

    pub fn open_overlay_archive(self: &Arc<Self>, animal_id: String, label: &str) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        let Some(app) = self.app() else { return };
        let ready = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stages
                .get(&display_id)
                .map(|s| s.ready)
                .unwrap_or(false)
        };
        if !ready {
            return;
        }
        // A pinned paper already owns this animal; keep it where it is.
        let pinned_display = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.pinned_archive_display.get(&animal_id).copied()
        };
        if let Some(pinned_display) = pinned_display {
            if pinned_display != display_id {
                emit_to(
                    &app,
                    label,
                    events::OVERLAY_ARCHIVE_DISMISS,
                    ArchiveNotice {
                        animal_id: animal_id.clone(),
                    },
                );
            }
            if let Some(window) = self.stage_window_by_display(pinned_display) {
                window_ops::set_stage_focusable(&window, true);
                self.present_stage(pinned_display);
                window_ops::focus_stage(&window);
                if let Some(pinned_label) = self.stage_label(pinned_display) {
                    let pinned = {
                        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                        pinned_ids_on_locked(&inner, pinned_display)
                    };
                    emit_to(&app, &pinned_label, events::OVERLAY_PINNED_ARCHIVES, pinned);
                }
                self.apply_stage_hit_test(pinned_display);
            }
            return;
        }
        let previous = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.archive_open_id.is_some()
                && inner.archive_open_id.as_deref() != Some(animal_id.as_str())
            {
                Some((inner.archive_open_id.clone(), inner.archive_open_display_id))
            } else {
                None
            }
        };
        if let Some((prev_animal, prev_display)) = previous {
            {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.archive_open_id = None;
                inner.archive_open_display_id = None;
                if let Some(id) = &prev_animal {
                    inner.archive_states.remove(id);
                }
            }
            if let Some(prev_id) = &prev_animal {
                notify_archive_closed(&app, prev_id);
                if let Some(prev_display) = prev_display {
                    if let Some(prev_label) = self.stage_label(prev_display) {
                        emit_to(
                            &app,
                            &prev_label,
                            events::OVERLAY_ARCHIVE_DISMISS,
                            ArchiveNotice {
                                animal_id: prev_id.clone(),
                            },
                        );
                        let (pinned, pinned_empty) = {
                            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                            (
                                pinned_ids_on_locked(&inner, prev_display),
                                pinned_ids_on_locked(&inner, prev_display).is_empty(),
                            )
                        };
                        emit_to(&app, &prev_label, events::OVERLAY_PINNED_ARCHIVES, pinned);
                        if pinned_empty {
                            self.restore_stage_passive(prev_display);
                        }
                    }
                    self.apply_stage_hit_test(prev_display);
                }
            }
        }
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_open_id = Some(animal_id.clone());
            inner.archive_open_display_id = Some(display_id);
        }
        if let Some(window) = self.stage_window_by_display(display_id) {
            window_ops::set_stage_focusable(&window, true);
        }
        self.present_stage(display_id);
        if let Some(window) = self.stage_window_by_display(display_id) {
            window_ops::focus_stage(&window);
        }
        self.apply_stage_hit_test(display_id);
        notify_archive_opened(&app, &animal_id);
        self.reconcile_stages();
    }

    pub fn close_overlay_archive(self: &Arc<Self>) {
        let animal_id = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(id) = inner.archive_open_id.take() else {
                return;
            };
            inner.archive_open_display_id = None;
            id
        };
        self.forget_archive(&animal_id);
        self.reconcile_stages();
    }

    pub fn close_overlay_archive_from_stage(self: &Arc<Self>, label: &str) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        let matches = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_open_id.is_some() && inner.archive_open_display_id == Some(display_id)
        };
        if matches {
            self.close_overlay_archive();
        }
    }

    pub fn pin_by_overlay(self: &Arc<Self>, label: &str, animal_id: &str) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        let matches = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_open_id.as_deref() == Some(animal_id)
                && inner.archive_open_display_id == Some(display_id)
        };
        if matches {
            self.pin_archive(animal_id.to_string(), true, None, Some(display_id), None);
        }
    }

    pub fn unpin_by_overlay(self: &Arc<Self>, label: &str, animal_id: &str) {
        let Some(display_id) = self.stage_label_of(label) else {
            return;
        };
        let matches = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.pinned_archive_display.get(animal_id).copied() == Some(display_id)
        };
        if matches {
            self.unpin_overlay_archive(animal_id);
        }
    }

    pub fn close_archive_from_pasture(self: &Arc<Self>, animal_id: &str) {
        let open_id = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_open_id.clone()
        };
        if open_id.as_deref() == Some(animal_id) {
            self.close_overlay_archive();
        }
    }

    pub fn pin_archive(
        self: &Arc<Self>,
        animal_id: String,
        focus: bool,
        initial_archive: Option<Option<AnimalArchive>>,
        requested_display_id: Option<i64>,
        position: Option<ScreenPoint>,
    ) {
        let Some(app) = self.app() else { return };
        let target_display_id = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .pinned_archive_display
                .get(&animal_id)
                .copied()
                .or(requested_display_id)
        }
        .or_else(|| self.cursor_display_id());
        let Some(target_display_id) = target_display_id else {
            return;
        };
        let previous_modal_display = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.pinned_archive_ids.retain(|x| x != &animal_id);
            inner.pinned_archive_ids.push(animal_id.clone());
            inner
                .pinned_archive_display
                .insert(animal_id.clone(), target_display_id);
            match position {
                Some(point) => {
                    inner.pinned_archive_position.insert(animal_id.clone(), point);
                }
                None => {
                    inner.pinned_archive_position.remove(&animal_id);
                }
            }
            if inner.archive_open_id.as_deref() == Some(animal_id.as_str()) {
                let previous = inner.archive_open_display_id;
                inner.archive_open_id = None;
                inner.archive_open_display_id = None;
                previous
            } else {
                None
            }
        };
        if let Some(previous_display) = previous_modal_display {
            if let Some(prev_label) = self.stage_label(previous_display) {
                if requested_display_id.is_none() || previous_display != target_display_id {
                    emit_to(
                        &app,
                        &prev_label,
                        events::OVERLAY_ARCHIVE_DISMISS,
                        ArchiveNotice {
                            animal_id: animal_id.clone(),
                        },
                    );
                }
                let (pinned, pinned_empty) = {
                    let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    (
                        pinned_ids_on_locked(&inner, previous_display),
                        pinned_ids_on_locked(&inner, previous_display).is_empty(),
                    )
                };
                emit_to(&app, &prev_label, events::OVERLAY_PINNED_ARCHIVES, pinned);
                if previous_display != target_display_id && pinned_empty {
                    self.restore_stage_passive(previous_display);
                }
            }
            self.apply_stage_hit_test(previous_display);
        }
        notify_archive_pinned(&app, &animal_id);
        notify_archive_opened(&app, &animal_id);
        if let Some(archive) = initial_archive {
            let state = ArchiveStatePayload {
                animal_id: animal_id.clone(),
                acked_seq: 0,
                archive,
            };
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_states.insert(animal_id.clone(), state);
        }
        let Some(label) = self.ensure_stage(target_display_id) else {
            return;
        };
        if let Some(window) = self.stage_window(&label) {
            window_ops::set_stage_focusable(&window, true);
            window_ops::keep_off_taskbar(&window);
        }
        let ready = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stages
                .get(&target_display_id)
                .map(|s| s.ready)
                .unwrap_or(false)
        };
        if !ready {
            return;
        }
        let cached = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.archive_states.get(&animal_id).cloned()
        };
        if let Some(state) = cached {
            self.send_overlay_archive_state(&state);
        }
        let pinned = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            pinned_ids_on_locked(&inner, target_display_id)
        };
        emit_to(&app, &label, events::OVERLAY_PINNED_ARCHIVES, pinned);
        self.present_stage(target_display_id);
        self.apply_stage_hit_test(target_display_id);
        if focus {
            if let Some(window) = self.stage_window(&label) {
                window_ops::focus_stage(&window);
            }
        }
    }

    pub fn unpin_overlay_archive(self: &Arc<Self>, animal_id: &str) {
        let display_id = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(index) = inner.pinned_archive_ids.iter().position(|x| x == animal_id) else {
                return;
            };
            inner.pinned_archive_ids.remove(index);
            inner.pinned_archive_position.remove(animal_id);
            inner.pinned_archive_display.remove(animal_id)
        };
        if let Some(display_id) = display_id {
            let (label, pinned) = {
                let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                (
                    inner.stages.get(&display_id).map(|s| s.label.clone()),
                    pinned_ids_on_locked(&inner, display_id),
                )
            };
            if let (Some(app), Some(label)) = (self.app(), label) {
                emit_to(&app, &label, events::OVERLAY_PINNED_ARCHIVES, pinned);
            }
            self.apply_stage_hit_test(display_id);
        }
        self.forget_archive(animal_id);
        if let Some(display_id) = display_id {
            let weak: Weak<Host> = Arc::downgrade(self);
            // Unpinning to a modal is two IPC messages (unpin, then open).
            // Give the open a moment to arrive before dropping focusability.
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(UNPIN_RESTORE_DELAY_MS));
                let Some(host) = weak.upgrade() else { return };
                let keep_active = {
                    let inner = host.inner.lock().unwrap_or_else(|e| e.into_inner());
                    !pinned_ids_on_locked(&inner, display_id).is_empty()
                        || (inner.archive_open_id.is_some()
                            && inner.archive_open_display_id == Some(display_id))
                };
                if !keep_active {
                    host.restore_stage_passive(display_id);
                }
                host.apply_stage_hit_test(display_id);
            });
        }
        self.reconcile_stages();
    }

    // ------------------------------------------------------------------
    // Drag preview, carry and drop
    // ------------------------------------------------------------------

    pub fn apply_drag_preview(self: &Arc<Self>, update: Option<DragPreviewBeast>) {
        let Some(app) = self.app() else { return };
        let drag = match update {
            None => {
                {
                    let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    inner.drag_preview = None;
                }
                DragPreviewBeast::inactive()
            }
            Some(beast) => {
                let outside = beast.outside;
                let (x, y) = (beast.x, beast.y);
                let active = DragPreviewBeast {
                    active: true,
                    ..beast
                };
                {
                    let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    inner.drag_preview = Some(active.clone());
                }
                if outside {
                    if let Some(display) = self.display_for_point(x, y) {
                        self.ensure_stage(display.id);
                        self.present_stage(display.id);
                    }
                }
                active
            }
        };
        let labels: Vec<String> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stages
                .values()
                .filter(|s| s.ready)
                .map(|s| s.label.clone())
                .collect()
        };
        for label in labels {
            emit_to(&app, &label, events::OVERLAY_DRAG_PREVIEW, drag.clone());
        }
        self.reconcile_stages();
    }

    pub fn clear_drag_preview(self: &Arc<Self>) {
        let has = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.drag_preview.is_some()
        };
        if has {
            self.apply_drag_preview(None);
        }
    }

    pub fn apply_carry(self: &Arc<Self>, value: Option<CarriedBeastPose>, source_label: &str) {
        let Some(app) = self.app() else { return };
        let Some(source_display_id) = self.stage_label_of(source_label) else {
            return;
        };
        let Some(beast) = value else {
            {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.carried_beast = None;
                inner.carried_source_display_id = None;
            }
            let labels: Vec<String> = {
                let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner
                    .stages
                    .values()
                    .filter(|s| s.ready)
                    .map(|s| s.label.clone())
                    .collect()
            };
            for label in labels {
                emit_to(&app, &label, events::OVERLAY_CARRY_STATE, Value::Null);
            }
            self.reconcile_stages();
            return;
        };
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.carried_beast = Some(beast.clone());
            inner.carried_source_display_id = Some(source_display_id);
        }
        if let Some(display) = self.display_for_point(beast.x, beast.y) {
            self.ensure_stage(display.id);
            self.present_stage(display.id);
        }
        let targets: Vec<String> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stages
                .values()
                .filter(|s| s.ready && s.display_id != source_display_id)
                .map(|s| s.label.clone())
                .collect()
        };
        for label in targets {
            emit_to(&app, &label, events::OVERLAY_CARRY_STATE, beast.clone());
        }
        self.reconcile_stages();
    }

    pub fn apply_carry_drop(self: &Arc<Self>, drop: CarryDrop, source_label: &str) {
        let Some(app) = self.app() else { return };
        let Some(source_display_id) = self.stage_label_of(source_label) else {
            return;
        };
        let (view, beast_display_id) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let view = inner
                .current_reminders
                .iter()
                .find(|entry| entry.key == drop.key)
                .cloned();
            let beast_display_id = inner.beast_display.get(&drop.key).copied();
            inner.carried_beast = None;
            inner.carried_source_display_id = None;
            (view, beast_display_id)
        };
        let labels: Vec<String> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stages
                .values()
                .filter(|s| s.ready)
                .map(|s| s.label.clone())
                .collect()
        };
        for label in &labels {
            emit_to(&app, label, events::OVERLAY_CARRY_STATE, Value::Null);
        }
        let send_result = |outcome: &'static str| {
            emit_to(
                &app,
                source_label,
                events::OVERLAY_CARRY_RESULT,
                CarryDropResult {
                    key: drop.key.clone(),
                    outcome,
                },
            );
        };
        let Some(view) = view else {
            send_result("removed");
            self.reconcile_stages();
            return;
        };
        let displays = self.display_list();
        let drop_displays: Vec<DropDisplay> = displays
            .iter()
            .map(|d| DropDisplay {
                id: d.id,
                bounds: d.bounds,
            })
            .collect();
        let resolution = resolve_beast_drop(&BeastDropInput {
            pointer: Point {
                x: drop.x,
                y: drop.y,
            },
            body: Some(Point {
                x: drop.x,
                y: drop.y,
            }),
            displays: drop_displays,
            current_display_id: beast_display_id,
            remove_band: DRAG_OUT_EDGE_PX,
        });
        match resolution {
            None | Some(BeastDropResolution::Kept { .. }) => {
                send_result("kept");
                self.reconcile_stages();
            }
            Some(BeastDropResolution::Removed) => {
                send_result("removed");
                emit_to(
                    &app,
                    MAIN_LABEL,
                    events::OVERLAY_REMOVED,
                    OverlayRemoval {
                        pen_id: view.pen_id.clone(),
                        animal_id: view.animal_id.clone(),
                        at: view.at,
                        grazing: view.grazing,
                    },
                );
                self.reconcile_stages();
            }
            Some(BeastDropResolution::Moved { display_id, spawn }) => {
                {
                    let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    inner.beast_display.insert(view.key.clone(), display_id);
                    inner.spawn_overrides.insert(view.key.clone(), SpawnPoint { x: spawn.x, y: spawn.y });
                }
                self.ensure_stage(display_id);
                let source_label = self.stage_label(source_display_id);
                let target_label = self.stage_label(display_id);
                let (source_views, target_views) = {
                    let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    (
                        reminders_for_display_locked(&inner, source_display_id),
                        reminders_for_display_locked(&inner, display_id),
                    )
                };
                if let Some(label) = source_label {
                    emit_to(&app, &label, events::OVERLAY_STATE, source_views);
                }
                if let Some(label) = target_label {
                    emit_to(&app, &label, events::OVERLAY_STATE, target_views);
                }
                self.present_stage(display_id);
                send_result("moved");
                self.reconcile_stages();
            }
        }
    }

    // ------------------------------------------------------------------
    // Reminders
    // ------------------------------------------------------------------

    pub fn apply_reminder_state(self: &Arc<Self>, list: Vec<ReminderView>) {
        if self.app().is_none() {
            return;
        }
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.current_reminders = list;
        }
        self.reconcile_beast_displays();
        let display_ids: Vec<i64> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let set: HashSet<i64> = inner.beast_display.values().copied().collect();
            set.into_iter().collect()
        };
        for display_id in display_ids {
            self.ensure_stage(display_id);
        }
        self.broadcast_reminders();
        self.reconcile_stages();
    }

    fn reconcile_beast_displays(&self) {
        let displays = self.display_list();
        let cursor_id = self.cursor_display_id();
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let present: HashSet<String> = inner
            .current_reminders
            .iter()
            .map(|v| v.key.clone())
            .collect();
        let mut updates: Vec<(String, i64, Option<SpawnPoint>)> = Vec::new();
        for view in &inner.current_reminders {
            if let Some(current) = inner.beast_display.get(&view.key) {
                if displays.iter().any(|d| d.id == *current) {
                    continue;
                }
            }
            let display_id = match &view.spawn {
                Some(spawn) => {
                    nearest_display(&displays, Point { x: spawn.x, y: spawn.y })
                        .map(|d| d.id)
                        .or(cursor_id)
                }
                None => cursor_id,
            };
            if let Some(display_id) = display_id {
                updates.push((view.key.clone(), display_id, view.spawn.clone()));
            }
        }
        for (key, display_id, spawn) in updates {
            inner.beast_display.insert(key.clone(), display_id);
            match spawn {
                Some(spawn) => {
                    inner.spawn_overrides.insert(key, spawn);
                }
                None => {
                    inner.spawn_overrides.remove(&key);
                }
            }
        }
        let stale: Vec<String> = inner
            .beast_display
            .keys()
            .filter(|k| !present.contains(*k))
            .cloned()
            .collect();
        for key in stale {
            inner.beast_display.remove(&key);
            inner.spawn_overrides.remove(&key);
        }
    }

    fn broadcast_reminders(&self) {
        let Some(app) = self.app() else { return };
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        for stage in inner.stages.values() {
            if !stage.ready {
                continue;
            }
            let views = reminders_for_display_locked(&inner, stage.display_id);
            emit_to(&app, &stage.label, events::OVERLAY_STATE, views);
        }
    }

    pub fn set_sound_enabled(&self, enabled: bool) {
        let app = self.app();
        let labels: Vec<String> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.sound_enabled == enabled {
                return;
            }
            inner.sound_enabled = enabled;
            inner
                .stages
                .values()
                .filter(|s| s.ready)
                .map(|s| s.label.clone())
                .collect()
        };
        if let Some(app) = app {
            for label in labels {
                emit_to(&app, &label, events::OVERLAY_SOUND_STATE, enabled);
            }
        }
    }

    // ------------------------------------------------------------------
    // Archive state from the pasture renderer
    // ------------------------------------------------------------------

    pub fn store_archive_state(&self, state: ArchiveStatePayload) {
        let is_open = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let open = inner.archive_open_id.as_deref() == Some(state.animal_id.as_str())
                || inner.pinned_archive_ids.contains(&state.animal_id);
            if open {
                inner
                    .archive_states
                    .insert(state.animal_id.clone(), state.clone());
            }
            open
        };
        if is_open {
            self.send_overlay_archive_state(&state);
        }
    }

    pub fn archive_is_open(&self, animal_id: &str) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.archive_open_id.as_deref() == Some(animal_id)
            || inner.pinned_archive_ids.iter().any(|x| x == animal_id)
    }

    pub fn overlay_removed(&self, removal: OverlayRemoval) {
        if let Some(app) = self.app() {
            emit_to(&app, MAIN_LABEL, events::OVERLAY_REMOVED, removal);
        }
    }

    pub fn archive_edit_request(&self, request: ArchiveEditRequest) {
        if let Some(app) = self.app() {
            emit_to(&app, MAIN_LABEL, events::ARCHIVE_EDIT_REQUEST, request);
        }
    }

    pub fn archive_opened_notice(&self, animal_id: &str) {
        if let Some(app) = self.app() {
            notify_archive_opened(&app, animal_id);
        }
    }

    pub fn overlay_archive_closed(self: &Arc<Self>, label: &str) {
        self.close_overlay_archive_from_stage(label);
    }

    pub fn overlay_removal_by_stage(
        self: &Arc<Self>,
        _label: &str,
        removal: OverlayRemoval,
    ) {
        self.overlay_removed(removal);
    }

    pub fn control_through_from_stage(&self, _label: &str, value: bool) {
        self.set_global_control_through(value);
    }

    /// Flush pending data and tear every stage window down. Called when the
    /// pasture window is being destroyed: Tauri only exits once the last
    /// window is gone, and a leftover stage would otherwise keep the process
    /// (and the single-instance lock) alive with no visible main window.
    pub fn shutdown(self: &Arc<Self>) {
        self.repository.flush_sync();
        let display_ids: Vec<i64> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.closing = true;
            inner.stages.keys().copied().collect()
        };
        for display_id in display_ids {
            self.destroy_stage_now(display_id);
        }
    }

    pub fn main_window_visibility(&self, visible: bool) {
        if let Some(app) = self.app() {
            emit_to(&app, MAIN_LABEL, events::WINDOW_VISIBILITY, visible);
        }
    }

    pub fn stage_for_label_temp(&self, label: &str) -> Option<String> {
        self.stage_label_of(label).and_then(|id| self.stage_label(id))
    }
}

pub fn is_allowed_navigation(url: &str) -> bool {
    url.starts_with("tauri://")
        || url.starts_with("http://tauri.localhost")
        || url.starts_with("https://tauri.localhost")
        || url.starts_with("http://localhost")
        || url.starts_with("http://127.0.0.1")
}

fn emit_to<S: serde::Serialize + Clone>(app: &AppHandle, label: &str, event: &str, payload: S) {
    let target = EventTarget::WebviewWindow {
        label: label.to_string(),
    };
    if let Err(error) = app.emit_to(target, event, payload) {
        eprintln!("[pen] emit_to {label} {event}: {error}");
    }
}

fn notify_archive_opened(app: &AppHandle, animal_id: &str) {
    emit_to(
        app,
        MAIN_LABEL,
        events::ARCHIVE_OPENED,
        ArchiveNotice {
            animal_id: animal_id.to_string(),
        },
    );
}

fn notify_archive_pinned(app: &AppHandle, animal_id: &str) {
    emit_to(
        app,
        MAIN_LABEL,
        events::ARCHIVE_PINNED,
        ArchiveNotice {
            animal_id: animal_id.to_string(),
        },
    );
}

fn notify_archive_closed(app: &AppHandle, animal_id: &str) {
    emit_to(
        app,
        MAIN_LABEL,
        events::ARCHIVE_CLOSED,
        ArchiveNotice {
            animal_id: animal_id.to_string(),
        },
    );
}

fn stage_archive_ids_locked(inner: &Inner, display_id: i64) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    if inner.archive_open_display_id == Some(display_id) {
        if let Some(id) = &inner.archive_open_id {
            ids.push(id.clone());
        }
    }
    for animal_id in &inner.pinned_archive_ids {
        if inner.pinned_archive_display.get(animal_id).copied() == Some(display_id) {
            ids.push(animal_id.clone());
        }
    }
    ids
}

fn pinned_ids_on_locked(inner: &Inner, display_id: i64) -> Vec<PinnedArchiveView> {
    inner
        .pinned_archive_ids
        .iter()
        .filter(|id| inner.pinned_archive_display.get(*id).copied() == Some(display_id))
        .map(|id| PinnedArchiveView {
            animal_id: id.clone(),
            position: inner.pinned_archive_position.get(id).copied(),
        })
        .collect()
}

fn reminders_for_display_locked(inner: &Inner, display_id: i64) -> Vec<ReminderView> {
    inner
        .current_reminders
        .iter()
        .filter(|view| inner.beast_display.get(&view.key).copied() == Some(display_id))
        .map(|view| {
            let mut view = view.clone();
            if let Some(spawn) = inner.spawn_overrides.get(&view.key) {
                view.spawn = Some(spawn.clone());
            }
            view
        })
        .collect()
}

fn stage_has_occupants_locked(inner: &Inner, display_id: i64, displays: &[DisplayInfo]) -> bool {
    if inner.archive_open_id.is_some() && inner.archive_open_display_id == Some(display_id) {
        return true;
    }
    if inner
        .pinned_archive_ids
        .iter()
        .any(|id| inner.pinned_archive_display.get(id).copied() == Some(display_id))
    {
        return true;
    }
    if inner
        .current_reminders
        .iter()
        .any(|view| inner.beast_display.get(&view.key).copied() == Some(display_id))
    {
        return true;
    }
    if inner.carried_source_display_id == Some(display_id) {
        return true;
    }
    let point_display = |x: f64, y: f64| -> Option<i64> {
        nearest_display(displays, Point { x, y }).map(|d| d.id)
    };
    if let Some(beast) = &inner.carried_beast {
        if point_display(beast.x, beast.y) == Some(display_id) {
            return true;
        }
    }
    if let Some(preview) = &inner.drag_preview {
        if preview.outside && point_display(preview.x, preview.y) == Some(display_id) {
            return true;
        }
    }
    false
}
