//! A temporary, independently movable plan. Never change either panel's
//! geometry or preferences. Keep the NSPanel for reuse after the first build.
use super::{diag, raise_above_fullscreen, target_monitor, AppState, MonitorHint, Rect};
use serde_json::Value;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewWindow,
};

pub const LABEL: &str = "sideboard";

#[derive(Default)]
pub struct Popup {
    view: Value,
    building: bool,
    placed: Option<String>,
    expanded_at: Option<(i32, i32)>,
    minimized: bool,
}

fn allowed(state: &AppState) -> bool {
    let rt = state.runtime.lock().unwrap();
    !rt.hidden_for_arena && !rt.hidden_by_user && rt.preview.is_none()
}

pub fn hide_if_needed(app: &AppHandle) {
    if !allowed(&app.state::<AppState>()) {
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.hide();
        }
    }
}

#[tauri::command]
pub fn sideboard_view(state: tauri::State<Mutex<Popup>>) -> Value {
    state.lock().unwrap().view.clone()
}

#[tauri::command]
pub fn set_sideboard(app: AppHandle, view: Value) {
    let window = app.get_webview_window(LABEL);
    let state = app.state::<Mutex<Popup>>();
    let build = {
        let mut popup = state.lock().unwrap();
        popup.view = view.clone();
        let build = !view.is_null() && window.is_none() && !popup.building;
        if build {
            popup.building = true;
        }
        build
    };
    if let Some(window) = window {
        if view.is_null() {
            let _ = window.hide();
        }
        let _ = app.emit_to(EventTarget::webview_window(LABEL), "sideboard-view", view);
    } else if build {
        // WebView2 must be built off the invoking thread. The new page
        // subscribes before reading sideboard_view, including a late null.
        std::thread::spawn(move || {
            let built = tauri::WebviewWindowBuilder::new(
                &app,
                LABEL,
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Tapps Tracker — Sideboard")
            .initialization_script("window.__TAPPS_VIEW__ = 'sideboard';")
            .inner_size(500., 400.)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .closable(false)
            .focused(false)
            .visible(false)
            .accept_first_mouse(true)
            .build();
            match built {
                Ok(window) => raise_above_fullscreen(&window),
                Err(err) => diag::log(format!("sideboard window failed: {err}")),
            }
            app.state::<Mutex<Popup>>().lock().unwrap().building = false;
        });
    }
}

fn frame(area: Rect, width: i32, height: i32, at: Option<(i32, i32)>, minimized: bool) -> Rect {
    let width = width.clamp(1, (area.width - 16).max(1));
    let height = height.clamp(1, (area.height - 80).max(1));
    let x = area.x + (area.width - width) / 2;
    let (x, y) = if minimized {
        // Leave the bottom row clear for a minimized post-game review.
        (x, area.y + area.height - height - 90)
    } else {
        at.unwrap_or((x, area.y + (area.height - height) / 2))
    };
    let pad = ((area.height - height) / 2).clamp(0, 32);
    Rect {
        x: x.clamp(area.x, area.x + area.width - width),
        y: y.clamp(area.y + pad, area.y + area.height - height - pad),
        width,
        height,
    }
}

#[tauri::command]
pub fn size_sideboard(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    width: i32,
    height: i32,
    minimized: bool,
) {
    let state = app.state::<AppState>();
    if window.label() != LABEL || !allowed(&state) {
        return;
    }
    let area = target_monitor(&window, &MonitorHint::take(&state));
    let scale = window.scale_factor().unwrap_or(1.);
    let current = window.outer_position().ok().map(|p| {
        let p = p.to_logical::<i32>(scale);
        (p.x, p.y)
    });
    let at = {
        let slot = app.state::<Mutex<Popup>>();
        let mut popup = slot.lock().unwrap();
        if popup.view["id"].as_str() != Some(id.as_str()) {
            return;
        }
        if popup.placed.as_ref() != Some(&id) {
            popup.placed = Some(id.clone());
            popup.expanded_at = None;
        } else if !popup.minimized {
            popup.expanded_at = current;
        }
        popup.minimized = minimized;
        popup.expanded_at
    };
    let rect = frame(area, width, height, at, minimized);
    let _ = window.set_size(LogicalSize::new(rect.width, rect.height));
    let _ = window.set_position(LogicalPosition::new(rect.x, rect.y));
    let still_open =
        app.state::<Mutex<Popup>>().lock().unwrap().view["id"].as_str() == Some(id.as_str());
    if still_open && allowed(&state) {
        let _ = window.show();
        let _ = window.set_always_on_top(true);
        raise_above_fullscreen(&window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn centered_then_dragged_and_minimized_on_the_arena_display() {
        let area = Rect {
            x: -1600,
            y: 50,
            width: 1600,
            height: 900,
        };
        let centered = frame(area, 500, 400, None, false);
        assert_eq!((centered.x, centered.y), (-1050, 300));
        let moved = frame(area, 500, 400, Some((-1200, 200)), false);
        assert_eq!((moved.x, moved.y), (-1200, 200));
        let mini = frame(area, 200, 40, Some((-1200, 200)), true);
        assert_eq!((mini.x, mini.y), (-900, 820));
        let long = frame(area, 500, 2500, Some((-100, 700)), false);
        assert!(long.x + long.width <= 0 && long.y + long.height <= 950);
    }
}
