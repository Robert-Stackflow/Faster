use axum::http::{header, HeaderMap};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

// Allow for delayed extension alarms and brief interruptions.
const CONNECTION_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
enum Browser {
    Chrome,
    Edge,
    Firefox,
    Brave,
    Opera,
    Vivaldi,
    Chromium,
}

impl Browser {
    fn identify(headers: &HeaderMap) -> Option<Self> {
        let agent = headers
            .get(header::USER_AGENT)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        let brands = headers
            .get("sec-ch-ua")
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();

        // Chromium derivatives can also include Chrome in their user agent.
        if brands.contains("\"Microsoft Edge\"") || agent.contains("Edg/") {
            Some(Self::Edge)
        } else if agent.contains("Firefox/") {
            Some(Self::Firefox)
        } else if brands.contains("\"Brave\"") || agent.contains("Brave/") {
            Some(Self::Brave)
        } else if brands.contains("\"Opera\"") || agent.contains("OPR/") {
            Some(Self::Opera)
        } else if brands.contains("\"Vivaldi\"") || agent.contains("Vivaldi/") {
            Some(Self::Vivaldi)
        } else if brands.contains("\"Google Chrome\"") {
            Some(Self::Chrome)
        } else if brands.contains("\"Chromium\"") || agent.contains("Chromium/") {
            Some(Self::Chromium)
        } else if agent.contains("Chrome/") {
            Some(Self::Chrome)
        } else {
            None
        }
    }
}

#[derive(Serialize)]
pub struct ConnectorStatus {
    browser: Browser,
    connected: bool,
}

#[derive(Default)]
pub(super) struct ConnectorActivity(Mutex<BTreeMap<Browser, Instant>>);

impl ConnectorActivity {
    pub(super) fn observe(&self, headers: &HeaderMap, now: Instant) {
        if let Some(browser) = Browser::identify(headers) {
            let mut browsers = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            let last_seen = browsers.entry(browser).or_insert(now);
            *last_seen = (*last_seen).max(now);
        }
    }

    pub(super) fn snapshot(&self, now: Instant) -> Vec<ConnectorStatus> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .map(|(&browser, &last_seen)| ConnectorStatus {
                browser,
                connected: now.saturating_duration_since(last_seen) < CONNECTION_TIMEOUT,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn distinguishes_chromium_brands_when_user_agents_overlap() {
        let mut headers = HeaderMap::new();
        headers.insert(header::USER_AGENT, HeaderValue::from_static("Chrome/145"));
        assert!(matches!(Browser::identify(&headers), Some(Browser::Chrome)));
        headers.insert(
            "sec-ch-ua",
            HeaderValue::from_static("\"Chromium\";v=\"145\", \"Microsoft Edge\";v=\"145\""),
        );
        assert!(matches!(Browser::identify(&headers), Some(Browser::Edge)));
        headers.insert(
            "sec-ch-ua",
            HeaderValue::from_static("\"Chromium\";v=\"145\""),
        );
        assert!(matches!(
            Browser::identify(&headers),
            Some(Browser::Chromium)
        ));
        headers.remove("sec-ch-ua");
        headers.insert(
            header::USER_AGENT,
            HeaderValue::from_static("Chrome/145 Edg/145"),
        );
        assert!(matches!(Browser::identify(&headers), Some(Browser::Edge)));
    }

    #[test]
    fn expires_browsers_independently_and_refreshes_activity() {
        let activity = ConnectorActivity::default();
        let start = Instant::now();
        let mut headers = HeaderMap::new();

        activity.observe(&headers, start);
        assert!(activity.snapshot(start).is_empty());

        headers.insert(header::USER_AGENT, HeaderValue::from_static("Chrome/145"));
        activity.observe(&headers, start);
        headers.insert(header::USER_AGENT, HeaderValue::from_static("Firefox/145"));
        let later = start + Duration::from_secs(30);
        activity.observe(&headers, later);
        let expired = start + CONNECTION_TIMEOUT;
        let snapshot = activity.snapshot(expired);
        assert!(matches!(snapshot[0].browser, Browser::Chrome) && !snapshot[0].connected);
        assert!(matches!(snapshot[1].browser, Browser::Firefox) && snapshot[1].connected);

        headers.insert(header::USER_AGENT, HeaderValue::from_static("Chrome/145"));
        activity.observe(&headers, expired);
        assert!(activity
            .snapshot(expired)
            .iter()
            .all(|status| status.connected));
    }
}
