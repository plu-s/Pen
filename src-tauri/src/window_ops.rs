//! OS window operations for the stage and main windows. Every call is routed
//! through `run_on_main_thread` so the raw Win32 tweaks execute in the same
//! main-thread order as Tauri's own window messages (tao rewrites
//! GWL_EXSTYLE on every flag change, which would drop our TOOLWINDOW bit if
//! we set it from a worker thread out of order).

use tauri::{LogicalPosition, LogicalSize, Manager, WebviewWindow};

use crate::win32;

fn assert_ok(context: &str, result: tauri::Result<()>) {
    if let Err(error) = result {
        eprintln!("[pen] {context}: {error}");
    }
}

/// Apply `f` on the main thread, then re-assert the stage ex-styles.
#[cfg(windows)]
fn on_main(hwnd: Option<isize>, f: impl FnOnce() + Send + 'static) {
    // The closure itself schedules the following style pass through the same
    // inline mechanism; callers pass steps in order.
    f();
    if let Some(hwnd) = hwnd {
        win32::keep_off_taskbar(hwnd);
    }
}

#[cfg(not(windows))]
fn on_main(_hwnd: Option<isize>, f: impl FnOnce() + Send + 'static) {
    f();
}

fn hwnd_of(window: &WebviewWindow) -> Option<isize> {
    #[cfg(windows)]
    {
        window.hwnd().ok().map(|h| h.0 as isize)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        None
    }
}

/// Present a stage: topmost, click-through, shown without activation.
pub fn present_stage(window: &WebviewWindow) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(present_stage)",
        window.clone().run_on_main_thread(move || {
            on_main(hwnd, move || {
                assert_ok("set_always_on_top", window.set_always_on_top(true));
                assert_ok(
                    "set_ignore_cursor_events",
                    window.set_ignore_cursor_events(true),
                );
                assert_ok("show", window.show());
            });
        }),
    );
}

/// Make a stage passive again: drop focusability (so it does not steal
/// keyboard focus), keep click-through and keep it off the taskbar.
pub fn restore_stage_passive(window: &WebviewWindow) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(restore_stage_passive)",
        window.clone().run_on_main_thread(move || {
            on_main(hwnd, move || {
                #[cfg(windows)]
                if let Some(hwnd) = hwnd {
                    win32::set_no_activate(hwnd, true);
                }
                assert_ok("set_focusable(false)", window.set_focusable(false));
                assert_ok(
                    "set_ignore_cursor_events",
                    window.set_ignore_cursor_events(true),
                );
            });
        }),
    );
}

/// Pinned papers and the modal archive need keyboard focus; clearing
/// WS_EX_NOACTIVATE lets the window take focus before `focus_stage`.
pub fn set_stage_focusable(window: &WebviewWindow, focusable: bool) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(set_stage_focusable)",
        window.clone().run_on_main_thread(move || {
            on_main(hwnd, move || {
                #[cfg(windows)]
                if let Some(hwnd) = hwnd {
                    win32::set_no_activate(hwnd, !focusable);
                }
                assert_ok(
                    "set_focusable",
                    window.set_focusable(focusable),
                );
            });
        }),
    );
}

/// Click-through toggle. Kept separate from `present_stage` because hit
/// testing changes it on every pointer move.
pub fn set_stage_ignore_cursor(window: &WebviewWindow, ignore: bool) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(set_ignore_cursor_events)",
        window.clone().run_on_main_thread(move || {
            on_main(hwnd, move || {
                assert_ok(
                    "set_ignore_cursor_events",
                    window.set_ignore_cursor_events(ignore),
                );
            });
        }),
    );
}

pub fn keep_off_taskbar(window: &WebviewWindow) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(keep_off_taskbar)",
        window.clone().run_on_main_thread(move || {
            on_main(hwnd, move || {
                let _ = &window;
            });
        }),
    );
}

pub fn focus_stage(window: &WebviewWindow) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(focus_stage)",
        window.clone().run_on_main_thread(move || {
            on_main(hwnd, move || {
                assert_ok("set_focus", window.set_focus());
            });
        }),
    );
}

pub fn destroy(window: &WebviewWindow) {
    let window = window.clone();
    assert_ok(
        "run_on_main_thread(destroy)",
        window.clone().run_on_main_thread(move || {
            assert_ok("destroy", window.destroy());
        }),
    );
}

pub fn set_stage_bounds(window: &WebviewWindow, bounds: crate::protocol::StageBounds) {
    let window = window.clone();
    assert_ok(
        "run_on_main_thread(set_bounds)",
        window.clone().run_on_main_thread(move || {
            assert_ok(
                "set_position",
                window.set_position(LogicalPosition::new(bounds.x, bounds.y)),
            );
            assert_ok(
                "set_size",
                window.set_size(LogicalSize::new(bounds.width, bounds.height)),
            );
        }),
    );
}

/// WebView2 needs the same extra browser args Electron set through
/// `webPreferences`. wry's default args are extended, never replaced.
pub const STAGE_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
     --disable-background-timer-throttling --disable-renderer-backgrounding \
     --disable-backgrounding-occluded-windows \
     --autoplay-policy=no-user-gesture-required";

pub const MAIN_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
     --disable-background-timer-throttling --disable-renderer-backgrounding \
     --disable-backgrounding-occluded-windows \
     --autoplay-policy=no-user-gesture-required";

/// The window currently serving a webview label, used by commands that need
/// to validate the sender's identity.
pub fn window_label_of(app: &tauri::AppHandle, label: &str) -> Option<String> {
    app.get_webview_window(label).map(|w| w.label().to_string())
}

/// Give the undecorated main window the rounded corners a normal Windows
/// caption window has. Tauri/tao do not round borderless windows, so this
/// asks DWM (Windows 11) and falls back to a rounded window region (Windows
/// 10). Runs on the main thread because `hwnd()` dispatches there.
pub fn round_main_window(window: &WebviewWindow) {
    let window = window.clone();
    let hwnd = hwnd_of(&window);
    assert_ok(
        "run_on_main_thread(round_main_window)",
        window.clone().run_on_main_thread(move || {
            if let Some(hwnd) = hwnd {
                crate::win32::round_window_corners(hwnd);
            }
        }),
    );
}

/// Turn off the WebView2 default context menu (right-click menu) on a
/// window. Electron had no context menu here; WebView2 shows its own by
/// default and Tauri does not expose `default_context_menus`.
#[cfg(windows)]
pub fn disable_context_menu(window: &WebviewWindow) {
    let window_for_error = window.clone();
    let result = window.with_webview(move |platform| {
        let controller = platform.controller();
        unsafe {
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(settings) = core.Settings() {
                    let _ = settings.SetAreDefaultContextMenusEnabled(false);
                }
            }
            let _ = &window_for_error;
        }
    });
    if let Err(error) = result {
        eprintln!("[pen] disable_context_menu: {error}");
    }
}

#[cfg(not(windows))]
pub fn disable_context_menu(_window: &WebviewWindow) {}

/// Keep browser-level shortcut keys (F5, Ctrl+R, Ctrl+P, …) from acting
/// inside the webview: the Electron build removed the app menu, so these
/// shortcuts did nothing there either.
#[cfg(windows)]
pub fn disable_browser_accelerators(window: &WebviewWindow) {
    let window_for_error = window.clone();
    let result = window.with_webview(move |platform| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows_core::Interface;
        let controller = platform.controller();
        unsafe {
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(settings) = core.Settings() {
                    // The accelerator toggle lives on Settings3 (WebView2
                    // 1.0.864+), which every current Runtime provides.
                    if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                        let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                    }
                }
            }
            let _ = &window_for_error;
        }
    });
    if let Err(error) = result {
        eprintln!("[pen] disable_browser_accelerators: {error}");
    }
}

#[cfg(not(windows))]
pub fn disable_browser_accelerators(_window: &WebviewWindow) {}
