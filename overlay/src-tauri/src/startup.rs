//! Requests that arrive while the overlay is still starting.
//!
//! The tracker talks to a running overlay through a second launch with flags
//! (`--minimized`, `--panels`, `--show`...), which the single-instance plugin
//! hands to the first process. That hand-over works as soon as the plugin is
//! registered, which is before `setup` has built the app's state: a request
//! in that window used to reach `handle_request` with no state to act on, and
//! the overlay quit (release builds abort on a panic). The gate keeps such a
//! request until setup is done.

/// Holds second-launch requests until setup has finished.
#[derive(Debug)]
pub struct StartupGate {
    open: bool,
    waiting: Vec<Vec<String>>,
}

impl StartupGate {
    pub const fn new() -> Self {
        StartupGate { open: false, waiting: Vec::new() }
    }

    /// A request came in: it is handed straight back once setup is done, and
    /// kept (None) until then.
    pub fn offer(&mut self, args: Vec<String>) -> Option<Vec<String>> {
        if self.open {
            return Some(args);
        }
        self.waiting.push(args);
        None
    }

    /// Setup is done: the requests kept so far, in the order they came.
    pub fn open(&mut self) -> Vec<Vec<String>> {
        self.open = true;
        std::mem::take(&mut self.waiting)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(flags: &[&str]) -> Vec<String> {
        flags.iter().map(|flag| flag.to_string()).collect()
    }

    #[test]
    fn a_request_during_startup_waits_for_setup() {
        let mut gate = StartupGate::new();
        assert_eq!(gate.offer(request(&["--minimized", "minimal"])), None);
        assert_eq!(gate.offer(request(&["--panels", "deck"])), None);
        // Setup finished: both come back, in the order they arrived.
        assert_eq!(gate.open(), vec![request(&["--minimized", "minimal"]), request(&["--panels", "deck"])]);
    }

    #[test]
    fn a_request_after_setup_is_handled_at_once() {
        let mut gate = StartupGate::new();
        assert!(gate.open().is_empty());
        assert_eq!(gate.offer(request(&["--show"])), Some(request(&["--show"])));
    }

    #[test]
    fn opening_hands_each_waiting_request_over_once() {
        let mut gate = StartupGate::new();
        assert_eq!(gate.offer(request(&["--hide"])), None);
        assert_eq!(gate.open().len(), 1);
        assert!(gate.open().is_empty());
    }
}
