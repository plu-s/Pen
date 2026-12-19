//! Global pointer sensor. Electron's `setIgnoreMouseEvents(true,
//! { forward: true })` forwards mouse moves to the renderer while the window
//! is click-through; WebView2 has no equivalent, so a dedicated thread polls
//! the OS cursor at ~60 Hz and streams it to every stage renderer through its
//! registered `Channel<PointerSample>`.

use std::sync::Weak;
use std::time::{Duration, Instant};

use crate::host::Host;

const POLL_INTERVAL: Duration = Duration::from_millis(16);

pub fn spawn(host: Weak<Host>) {
    std::thread::Builder::new()
        .name("pen-pointer-sensor".into())
        .spawn(move || {
            let mut last: Option<(f64, f64, u32, bool)> = None;
            let mut last_send = Instant::now() - POLL_INTERVAL;
            loop {
                let Some(host) = host.upgrade() else { return };
                // Only poll when at least one stage renderer is listening.
                let active = host.has_ready_stage();
                if !active {
                    drop(host);
                    std::thread::sleep(Duration::from_millis(50));
                    continue;
                }
                let raw = crate::win32::sample_pointer();
                let state = (raw.x, raw.y, raw.buttons, raw.ctrl);
                let changed = last != Some(state);
                let due = last_send.elapsed() >= POLL_INTERVAL;
                if changed || due {
                    last = Some(state);
                    last_send = Instant::now();
                    host.push_pointer_sample(raw.x, raw.y, raw.buttons, raw.ctrl);
                }
                drop(host);
                std::thread::sleep(POLL_INTERVAL);
            }
        })
        .expect("spawn pointer sensor thread");
}
