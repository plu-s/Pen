//! Tauri commands invoked by the pasture renderer and the stage renderers.
//! Every function validates the sender's window label so a stage cannot call
//! pasture-only commands and vice versa.

use std::sync::Arc;

use serde_json::Value;
use tauri::{State, WebviewWindow};

use crate::host::{Host, MAIN_LABEL};
use crate::protocol::*;

pub struct AppState {
    pub host: Arc<Host>,
}

fn is_main(window: &WebviewWindow) -> bool {
    window.label() == MAIN_LABEL
}

fn is_stage(window: &WebviewWindow) -> bool {
    window.label().starts_with("stage-")
}

// ---------------------------------------------------------------------------
// Pasture (main) commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn bootstrap(state: State<'_, AppState>) -> Result<BootstrapPayload, String> {
    let (document, warning) = state.host.bootstrap_document();
    Ok(BootstrapPayload {
        document,
        version: state.host.version().to_string(),
        warning,
    })
}

#[tauri::command]
pub async fn save_document(
    window: WebviewWindow,
    state: State<'_, AppState>,
    document: Value,
) -> Result<SaveResult, String> {
    if !is_main(&window) {
        return Err("Forbidden sender".into());
    }
    if !document.is_object() {
        return Err("Invalid document".into());
    }
    let saved_at = state.host.repository().save_value(&document)?;
    Ok(SaveResult { saved_at })
}

#[tauri::command]
pub fn reminder_state(window: WebviewWindow, state: State<'_, AppState>, list: Value) {
    if !is_main(&window) {
        return;
    }
    let views = sanitize_reminder_list(&list);
    state.host.apply_reminder_state(views);
}

#[tauri::command]
pub fn sound_state(window: WebviewWindow, state: State<'_, AppState>, enabled: Value) {
    if !is_main(&window) {
        return;
    }
    if let Some(value) = enabled.as_bool() {
        state.host.set_sound_enabled(value);
    }
}

#[tauri::command]
pub fn control_through(window: WebviewWindow, state: State<'_, AppState>, enabled: Value) {
    if !is_main(&window) {
        return;
    }
    if let Some(value) = enabled.as_bool() {
        state.host.set_global_control_through(value);
    }
}

#[tauri::command]
pub fn drag_preview(window: WebviewWindow, state: State<'_, AppState>, update: Value) {
    if !is_main(&window) {
        return;
    }
    let parsed = sanitize_drag_preview(&update);
    let update = match parsed {
        Some(beast) => Some(beast),
        None => return,
    };
    state.host.apply_drag_preview(update);
}

#[tauri::command]
pub fn archive_state(window: WebviewWindow, state: State<'_, AppState>, state_payload: Value) {
    if !is_main(&window) {
        return;
    }
    let parsed = match sanitize_archive_state(&state_payload) {
        Some(value) => value,
        None => return,
    };
    if !state.host.archive_is_open(&parsed.animal_id) {
        return;
    }
    state.host.store_archive_state(parsed);
}

#[tauri::command]
pub fn pin_archive(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_main(&window) {
        return;
    }
    let request = match read_pin_archive(&value) {
        Some(value) => value,
        None => return,
    };
    state.host.pin_archive(
        request.animal_id,
        false,
        request.archive,
        None,
        request.position,
    );
}

#[tauri::command]
pub fn close_archive_from_pasture(window: WebviewWindow, state: State<'_, AppState>, animal_id: String) {
    if !is_main(&window) {
        return;
    }
    state.host.close_archive_from_pasture(&animal_id);
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) {
    if !is_main(&window) {
        return;
    }
    let _ = window.minimize();
}

#[tauri::command]
pub fn window_toggle_maximize(window: WebviewWindow) {
    if !is_main(&window) {
        return;
    }
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
pub fn window_start_drag(window: WebviewWindow) {
    if !is_main(&window) {
        return;
    }
    let _ = window.start_dragging();
}

#[tauri::command]
pub fn main_ready(window: WebviewWindow) -> bool {
    is_main(&window)
}

// ---------------------------------------------------------------------------
// Stage commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn overlay_interactive(window: WebviewWindow, state: State<'_, AppState>, interactive: Value) {
    if !is_stage(&window) {
        return;
    }
    if let Some(value) = interactive.as_bool() {
        state.host.set_stage_interactive(window.label(), value);
    }
}

#[tauri::command]
pub fn overlay_gesture(window: WebviewWindow, state: State<'_, AppState>, busy: Value) {
    if !is_stage(&window) {
        return;
    }
    if let Some(value) = busy.as_bool() {
        state.host.set_stage_busy(window.label(), value);
    }
}

#[tauri::command]
pub fn overlay_control_through(window: WebviewWindow, state: State<'_, AppState>, enabled: Value) {
    if !is_stage(&window) {
        return;
    }
    if let Some(value) = enabled.as_bool() {
        state
            .host
            .control_through_from_stage(window.label(), value);
    }
}

#[tauri::command]
pub fn overlay_removal(window: WebviewWindow, state: State<'_, AppState>, removal: Value) {
    if !is_stage(&window) {
        return;
    }
    let parsed = match sanitize_removal(&removal) {
        Some(value) => value,
        None => return,
    };
    state.host.overlay_removal_by_stage(window.label(), parsed);
}

#[tauri::command]
pub fn overlay_archive_open(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_stage(&window) {
        return;
    }
    let animal_id = match read_animal_id(&value) {
        Some(id) => id,
        None => return,
    };
    state.host.open_overlay_archive(animal_id, window.label());
}

#[tauri::command]
pub fn overlay_archive_close(window: WebviewWindow, state: State<'_, AppState>) {
    if !is_stage(&window) {
        return;
    }
    state.host.close_overlay_archive_from_stage(window.label());
}

#[tauri::command]
pub fn overlay_archive_pin(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_stage(&window) {
        return;
    }
    let animal_id = match read_animal_id(&value) {
        Some(id) => id,
        None => return,
    };
    state.host.pin_by_overlay(window.label(), &animal_id);
}

#[tauri::command]
pub fn overlay_archive_unpin(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_stage(&window) {
        return;
    }
    let animal_id = match read_animal_id(&value) {
        Some(id) => id,
        None => return,
    };
    state.host.unpin_by_overlay(window.label(), &animal_id);
}

#[tauri::command]
pub fn overlay_archive_edit(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_stage(&window) {
        return;
    }
    let request = match read_archive_edit(&value) {
        Some(value) => value,
        None => return,
    };
    if !state.host.archive_is_open(&request.animal_id) {
        return;
    }
    state.host.archive_edit_request(request);
}

#[tauri::command]
pub fn overlay_carry(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_stage(&window) {
        return;
    }
    let beast = if value.is_null() {
        None
    } else {
        match sanitize_carried_beast(&value) {
            Some(value) => Some(value),
            None => return,
        }
    };
    state.host.apply_carry(beast, window.label());
}

#[tauri::command]
pub fn overlay_carry_drop(window: WebviewWindow, state: State<'_, AppState>, value: Value) {
    if !is_stage(&window) {
        return;
    }
    let drop = match sanitize_carry_drop(&value) {
        Some(value) => value,
        None => return,
    };
    state.host.apply_carry_drop(drop, window.label());
}

#[tauri::command]
pub fn overlay_ready(window: WebviewWindow, state: State<'_, AppState>) {
    if !is_stage(&window) {
        return;
    }
    state.host.overlay_ready(window.label());
}

#[tauri::command]
pub fn overlay_pointer_channel(
    window: WebviewWindow,
    state: State<'_, AppState>,
    channel: tauri::ipc::Channel<PointerSample>,
) {
    if !is_stage(&window) {
        return;
    }
    state.host.register_pointer_channel(window.label(), channel);
    // A bound stage may already have finished loading before the renderer
    // subscribed; replay once the channel is live.
    state.host.overlay_ready(window.label());
}

#[tauri::command]
pub fn window_visibility(window: WebviewWindow, state: State<'_, AppState>, visible: bool) {
    if !is_main(&window) {
        return;
    }
    state.host.main_window_visibility(visible);
}

#[tauri::command]
pub fn app_version(state: State<'_, AppState>) -> String {
    state.host.version().to_string()
}

#[tauri::command]
pub fn close_main_window(window: WebviewWindow, state: State<'_, AppState>, app: tauri::AppHandle) {
    if !is_main(&window) {
        return;
    }
    state.host.shutdown();
    let _ = window.destroy();
    // The pasture window is the app's lifetime. Stage windows were destroyed
    // above; exiting explicitly guarantees the process ends even if a stage
    // is still tearing down.
    app.exit(0);
}

