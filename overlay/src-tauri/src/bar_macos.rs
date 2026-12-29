//! AppKit can keep a dragged panel below the menu bar even when the requested
//! top-left point is at the display edge. Arena uses the whole display.

use objc2::{define_class, msg_send};
use objc2_app_kit::{NSPanel, NSScreen, NSWindow};
use objc2_foundation::{NSPoint, NSRect};

// Allow for AppKit moving the window just below the menu bar.
const MENU_BAR_GAP_LIMIT: i32 = 40;

fn max_y(rect: NSRect) -> f64 {
    rect.origin.y + rect.size.height
}

define_class!(
    // Installed on the existing window by raise_above_fullscreen. No ivars.
    #[unsafe(super = NSPanel)]
    #[name = "TappsBarPanel"]
    pub(super) struct BarPanel;

    impl BarPanel {
        #[unsafe(method(constrainFrameRect:toScreen:))]
        fn constrain(&self, proposed: NSRect, screen: Option<&NSScreen>) -> NSRect {
            let mut frame: NSRect = unsafe {
                msg_send![super(self), constrainFrameRect: proposed, toScreen: screen]
            };
            // Preserve AppKit's other constraints, including during a drag.
            if let Some(screen) = screen {
                let top = max_y(screen.frame());
                if (max_y(proposed) - top).abs() <= 0.5 {
                    frame.origin.y = top - frame.size.height;
                }
            }
            frame
        }
    }
);

/// Track only while the logo is held. Return the release point even when
/// AppKit reports no window movement, or the pointer has passed the edge.
pub(super) fn track_drag(
    grab: (f64, f64),
    mut sample: impl FnMut() -> Option<((f64, f64), bool)>,
    mut move_window: impl FnMut((i32, i32)),
) -> Option<(i32, i32)> {
    let mut last = None;
    loop {
        let ((x, y), held) = sample()?;
        let pos = ((x - grab.0).round() as i32, (y - grab.1).round() as i32);
        if !held {
            return Some(pos);
        }
        if last != Some(pos) {
            move_window(pos);
            last = Some(pos);
        }
        std::thread::sleep(std::time::Duration::from_millis(12));
    }
}

fn aligned_frame(mut frame: NSRect, top: f64, expected_x: i32) -> Option<NSRect> {
    let gap = top - max_y(frame);
    if gap <= 0.5 || gap > f64::from(MENU_BAR_GAP_LIMIT) {
        return None;
    }
    frame.origin = NSPoint::new(expected_x.into(), top - frame.size.height);
    Some(frame)
}

/// Read back the native frame after Tao's queued resize and move have run.
/// Use the panel's own display, including on screens above the primary one.
pub(super) fn check_top(window: &NSWindow, expected_x: i32, level: isize) -> Option<(f64, f64)> {
    let top = max_y(window.screen()?.frame());
    let before = window.frame();
    // AppKit enforces the menu inset at the ordinary floating level even
    // for a borderless panel. Restore the level before trying to move it.
    if window.level() != level {
        window.setLevel(level);
    }
    if let Some(frame) = aligned_frame(before, top, expected_x) {
        window.setFrameOrigin(frame.origin);
    }
    Some((top - max_y(before), top - max_y(window.frame())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::ClassType;
    use objc2_foundation::NSSize;

    #[test]
    fn release_uses_the_pointer_even_if_the_window_stopped_at_the_menu() {
        let mut samples = [
            ((373., 1710.), true),
            ((268., 52.), true),
            ((268., 52.), true),
            ((281., 1.), false),
        ]
        .into_iter();
        let mut moves = Vec::new();
        let dropped = track_drag((21., 22.), || samples.next(), |p| moves.push(p));
        assert_eq!(moves, [(352, 1688), (247, 30)]);
        assert_eq!(dropped, Some((260, -21)));
    }

    #[test]
    fn grab_includes_the_tray_and_missing_cursor_cancels() {
        assert_eq!(
            track_drag(
                (20., 82.),
                || Some(((-300., 83.), false)),
                |_| unreachable!()
            ),
            Some((-320, 1))
        );
        assert_eq!(track_drag((20., 82.), || None, |_| unreachable!()), None);
    }

    #[test]
    fn panel_adds_no_storage() {
        assert_eq!(
            BarPanel::class().instance_size(),
            NSPanel::class().instance_size()
        );
    }

    #[test]
    fn removes_menu_gap_with_or_without_customize() {
        for (top, x, height) in [(1800.0, 361, 52.0), (900.0, -1040, 108.0), (0.0, 20, 42.0)] {
            let frame = NSRect::new(
                NSPoint::new(x.into(), top - height - 30.0),
                NSSize::new(652.0, height),
            );
            let aligned = aligned_frame(frame, top, x).unwrap();
            assert_eq!(max_y(aligned), top);
            assert_eq!(aligned.origin.x, frame.origin.x);
            assert_eq!(aligned.size, frame.size);
            assert!(aligned_frame(aligned, top, x).is_none());
            assert_eq!(
                aligned_frame(frame, top, x + 10).unwrap().origin.x,
                f64::from(x + 10)
            );
            assert!(aligned_frame(frame, top + 11.0, x).is_none());
        }
    }
}
