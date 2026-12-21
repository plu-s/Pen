//! Pen · 牛马圈 Tauri host.
//!
//! The renderer owns the UI and the domain state machine's data; this host
//! owns persistence, the per-display transparent stage windows, archive
//! pinning, cross-display carry/drop and the global pointer sensor.

pub mod commands;
pub mod displays;
pub mod host;
pub mod protocol;
pub mod ranch;
pub mod repository;
pub mod sensor;
pub mod win32;
pub mod window_ops;

use std::sync::Arc;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::commands::AppState;
use crate::host::{Host, MAIN_LABEL};

/// Resolve the data directory the same way the Electron host did:
/// `PEN_DATA_DIR` override, then a `PenData` folder next to the exe for
/// portable installs, then `%APPDATA%\Pen`.
fn resolve_data_dir() -> (std::path::PathBuf, std::path::PathBuf) {
    if let Ok(override_dir) = std::env::var("PEN_DATA_DIR") {
        if !override_dir.is_empty() {
            let path = std::path::PathBuf::from(&override_dir);
            return (path.clone(), path);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let portable = dir.join("PenData");
            // A portable build keeps its data next to the exe. Installed
            // builds have their data in %APPDATA%, but the exe directory is
            // usually read-only (Program Files); only use PenData when the
            // exe sits in a user-writable folder that already has PenData or
            // can be created there.
            if portable.exists() || std::fs::create_dir_all(&portable).is_ok() {
                return (portable.clone(), portable.join("runtime"));
            }
        }
    }
    let app_data = std::env::var("APPDATA")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let data_dir = app_data.join("Pen");
    (data_dir.clone(), data_dir)
}

pub fn run() {
    let (data_dir, _user_data_dir) = resolve_data_dir();
    let _ = std::fs::create_dir_all(&data_dir);
    let repository = crate::repository::RanchRepository::new(&data_dir);
    let bootstrap = repository.initialize();
    let version = env!("CARGO_PKG_VERSION").to_string();
    let host = Host::new(repository, version, bootstrap.document, bootstrap.warning);

    let host_for_setup = host.clone();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            match app.get_webview_window(MAIN_LABEL) {
                Some(window) => {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                None => {
                    // No pasture window: this instance is a zombie kept alive
                    // by a stray window. Exit it so the new instance can run.
                    if let Some(state) = app.try_state::<AppState>() {
                        state.host.shutdown();
                    }
                    app.exit(0);
                }
            }
        }))
        .manage(AppState {
            host: host.clone(),
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::save_document,
            commands::reminder_state,
            commands::sound_state,
            commands::control_through,
            commands::drag_preview,
            commands::archive_state,
            commands::pin_archive,
            commands::close_archive_from_pasture,
            commands::window_minimize,
            commands::window_toggle_maximize,
            commands::window_start_drag,
            commands::main_ready,
            commands::window_visibility,
            commands::app_version,
            commands::close_main_window,
            commands::overlay_interactive,
            commands::overlay_gesture,
            commands::overlay_control_through,
            commands::overlay_removal,
            commands::overlay_archive_open,
            commands::overlay_archive_close,
            commands::overlay_archive_pin,
            commands::overlay_archive_unpin,
            commands::overlay_archive_edit,
            commands::overlay_carry,
            commands::overlay_carry_drop,
            commands::overlay_pointer_channel,
        ])
        .setup(move |app| {
            let app_handle = app.handle().clone();
            host_for_setup.set_app(app_handle.clone());
            let window = WebviewWindowBuilder::new(
                &app_handle,
                MAIN_LABEL,
                WebviewUrl::App("index.html".into()),
            )
            .title("Pen · 牛马圈")
            .inner_size(1280.0, 800.0)
            .min_inner_size(960.0, 640.0)
            .decorations(false)
            .shadow(false)
            .resizable(true)
            .background_color(tauri::window::Color(0x98, 0xab, 0x6c, 0xff))
            .additional_browser_args(window_ops::MAIN_BROWSER_ARGS)
            .disable_drag_drop_handler()
            .on_navigation(|url| host::is_allowed_navigation(url.as_str()))
            .build()?;
            // Tauri's borderless windows are square by default; match the
            // rounded frame a normal Windows caption window has.
            window_ops::round_main_window(&window);
            // No WebView2 right-click menu and no browser shortcut keys (the
            // Electron build had no app menu, so F5 / Ctrl+R etc. did nothing).
            window_ops::disable_context_menu(&window);
            window_ops::disable_browser_accelerators(&window);
            sensor::spawn(Arc::downgrade(&host_for_setup));
            Ok(())
        })
        .on_window_event(move |window, event| {
            if window.label() != MAIN_LABEL {
                return;
            }
            let Some(state) = window.try_state::<AppState>() else {
                return;
            };
            // The pasture silences its own voices while minimised (the
            // renderer's own voices stop; screen stages keep their mute rule).
            // Electron listened to the window's minimize/hide/restore/show
            // events; Tauri has no minimised event, and the Resized payload is
            // unreliable here: tao reports a zero size for WM_SIZE, but
            // tauri-runtime-wry recomputes it with GetClientRect, which for
            // this borderless window is 160x28 while minimised. Ask the OS for
            // the real minimised state instead.
            if let WindowEvent::Resized(_) = event {
                let minimized = window.is_minimized().unwrap_or(false);
                state.host.main_window_visibility(!minimized);
            }
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    let host_for_run = host.clone();
    app.run(move |_app, event| match event {
        tauri::RunEvent::Exit => host_for_run.shutdown(),
        // A window was destroyed while others remain (e.g. the pasture window
        // closed a moment before its stage finished tearing down). Flush the
        // repository now; the explicit `app.exit(0)` in `close_main_window`
        // ends the process.
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } if label == MAIN_LABEL => {
            host_for_run.shutdown();
        }
        _ => {}
    });
}
