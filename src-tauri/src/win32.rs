//! Windows platform helpers: a global pointer/ctrl sensor (replacing
//! Electron's `setIgnoreMouseEvents(true, { forward: true })`, which has no
//! WebView2 equivalent) and the ex-style tweaks that keep stage windows out
//! of the taskbar.

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON, VK_XBUTTON1,
        VK_XBUTTON2,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE,
    };

    #[derive(Debug, Clone, Copy, Default)]
    pub struct RawPointer {
        pub x: f64,
        pub y: f64,
        pub buttons: u32,
        pub ctrl: bool,
    }

    fn key_down(vk: u16) -> bool {
        unsafe { (GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0 }
    }

    /// Sample the global pointer in physical screen pixels.
    pub fn sample_pointer() -> RawPointer {
        let mut point = POINT { x: 0, y: 0 };
        unsafe {
            let _ = GetCursorPos(&mut point);
        }
        let mut buttons = 0u32;
        if key_down(VK_LBUTTON) {
            buttons |= 1;
        }
        if key_down(VK_RBUTTON) {
            buttons |= 2;
        }
        if key_down(VK_MBUTTON) {
            buttons |= 4;
        }
        if key_down(VK_XBUTTON1) || key_down(VK_XBUTTON2) {
            buttons |= 8;
        }
        RawPointer {
            x: point.x as f64,
            y: point.y as f64,
            buttons,
            ctrl: key_down(VK_CONTROL),
        }
    }

    pub fn add_ex_style(hwnd: isize, bit: u32) {
        unsafe {
            let style = GetWindowLongPtrW(hwnd as _, GWL_EXSTYLE);
            if style & bit as isize == 0 {
                SetWindowLongPtrW(hwnd as _, GWL_EXSTYLE, style | bit as isize);
            }
        }
    }

    pub fn set_no_activate(hwnd: isize, no_activate: bool) {
        use windows_sys::Win32::UI::WindowsAndMessaging::WS_EX_NOACTIVATE;
        unsafe {
            let style = GetWindowLongPtrW(hwnd as _, GWL_EXSTYLE);
            let next = if no_activate {
                style | WS_EX_NOACTIVATE as isize
            } else {
                style & !(WS_EX_NOACTIVATE as isize)
            };
            if next != style {
                SetWindowLongPtrW(hwnd as _, GWL_EXSTYLE, next);
            }
        }
    }

    /// `WS_EX_TOOLWINDOW` keeps a stage out of the taskbar and Alt+Tab. tao
    /// rewrites GWL_EXSTYLE on every flag change, so callers re-assert it
    /// after any Tauri window call.
    pub fn keep_off_taskbar(hwnd: isize) {
        use windows_sys::Win32::UI::WindowsAndMessaging::WS_EX_TOOLWINDOW;
        add_ex_style(hwnd, WS_EX_TOOLWINDOW);
    }

    pub fn keep_click_through_style(hwnd: isize) {
        use windows_sys::Win32::UI::WindowsAndMessaging::WS_EX_TRANSPARENT;
        add_ex_style(hwnd, WS_EX_TRANSPARENT);
    }

    /// Round the main window's corners the way Electron's default caption window
    /// looked: on Windows 11 the DWM clips the window to a rounded shape; on
    /// Windows 10 (where the attribute is unsupported) fall back to a window
    /// region with a rounded rectangle so the corners are still clipped.
    ///
    /// Must be called after the window exists. Returns true when DWM took it.
    pub fn round_window_corners(hwnd: isize) -> bool {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
        };
        use windows_sys::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
        use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
        use std::mem::size_of;

        // Windows 11 (build 22000+): DWMWA_WINDOW_CORNER_PREFERENCE = 33.
        // Windows 10 builds treat the attribute as unsupported and return a
        // failure HRESULT, so the fallback only runs there.
        let preference: i32 = DWMWCP_ROUND as i32;
        let hr = unsafe {
            DwmSetWindowAttribute(
                hwnd as _,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                &preference as *const i32 as *const core::ffi::c_void,
                size_of::<i32>() as u32,
            )
        };
        if hr >= 0 {
            return true;
        }

        // Fallback (Windows 10): a rounded region clips the window's content
        // (including the WebView2 child). The radius follows the DPI so the
        // corner matches the system look.
        unsafe {
            let mut rect: RECT = core::mem::zeroed();
            if GetWindowRect(hwnd as _, &mut rect) == 0 {
                return false;
            }
            let width = rect.right - rect.left;
            let height = rect.bottom - rect.top;
            if width <= 0 || height <= 0 {
                return false;
            }
            let radius = (system_corner_radius()).max(4) as i32;
            let region = CreateRoundRectRgn(0, 0, width + 1, height + 1, radius * 2, radius * 2);
            if region.is_null() {
                return false;
            }
            // SetWindowRgn takes ownership of the region when it succeeds.
            let ok = SetWindowRgn(hwnd as _, region, 1) != 0;
            if !ok {
                let _ = windows_sys::Win32::Graphics::Gdi::DeleteObject(region as _);
            }
            ok
        }
    }

    /// The DWM corner radius for the current system scaling (Windows 11's
    /// standard small radius is 8 px at 100%; Win10 uses a slightly tighter
    /// corner).
    fn system_corner_radius() -> i32 {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetSystemMetrics;
        // SM_CXSMICON / SM_CYSMICON scale the DPI; use the frame metric scaled
        // proportionally: at 96 DPI, SM_CXFRAME is typically 4 px, at 144 DPI
        // it is 6 px. A round 8 DIP corner scaled by that ratio matches the
        // system radius closely enough.
        let frame = unsafe { GetSystemMetrics(windows_sys::Win32::UI::WindowsAndMessaging::SM_CXFRAME) };
        let frame = if frame <= 0 { 4 } else { frame };
        (8.0 * frame as f64 / 4.0).round() as i32
    }
}

#[cfg(windows)]
pub use imp::*;

#[cfg(not(windows))]
mod imp {
    #[derive(Debug, Clone, Copy, Default)]
    pub struct RawPointer {
        pub x: f64,
        pub y: f64,
        pub buttons: u32,
        pub ctrl: bool,
    }

    pub fn sample_pointer() -> RawPointer {
        RawPointer::default()
    }
    pub fn add_ex_style(_hwnd: isize, _bit: u32) {}
    pub fn set_no_activate(_hwnd: isize, _no_activate: bool) {}
    pub fn keep_off_taskbar(_hwnd: isize) {}
    pub fn keep_click_through_style(_hwnd: isize) {}
    pub fn round_window_corners(_hwnd: isize) -> bool {
        false
    }
}

#[cfg(not(windows))]
pub use imp::*;
