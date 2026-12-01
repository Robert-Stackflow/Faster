//! Short-lived replacement drafts bound to a task and its original browser page.
use crate::error::AppError;
use crate::services::tasks::TaskServiceState;
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use url::Url;
use uuid::Uuid;

const LIFETIME: Duration = Duration::from_secs(10 * 60);
const MAX_PENDING: usize = 32;

struct Draft {
    gid: String,
    page: Url,
    expires: Instant,
    link: Option<Captured>,
}

struct Captured {
    url: String,
    header: Option<String>,
    read: bool,
}

#[derive(Default)]
pub struct Recaptures(Mutex<HashMap<Uuid, Draft>>);

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "state", content = "url", rename_all = "lowercase")]
pub enum RecaptureStatus {
    Waiting,
    Received(String),
    Expired,
}

fn web_url(value: &str) -> Option<Url> {
    let mut url = Url::parse(value).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    url.set_fragment(None);
    Some(url)
}

fn original_page(options: &serde_json::Value) -> Option<Url> {
    // Automatic browser handoffs store Referer among the request headers.
    // A manually entered Referer is an individual aria2 option.
    options["header"]
        .as_str()
        .and_then(|headers| {
            headers
                .lines()
                .filter_map(|line| line.split_once(':'))
                .find_map(|(name, value)| {
                    name.trim()
                        .eq_ignore_ascii_case("referer")
                        .then(|| web_url(value.trim()))
                        .flatten()
                })
        })
        .or_else(|| options["referer"].as_str().and_then(web_url))
}

impl Recaptures {
    fn start(&self, gid: String, page: Url, now: Instant) -> Result<Uuid, AppError> {
        let mut drafts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        drafts.retain(|_, draft| draft.expires > now && draft.gid != gid);
        if drafts
            .values()
            .any(|draft| draft.page == page && draft.link.is_none())
        {
            return Err(AppError::Conflict(
                "A different task is already waiting for a link from this page".into(),
            ));
        }
        if drafts.len() >= MAX_PENDING {
            return Err(AppError::Conflict("Too many active link captures".into()));
        }
        let id = Uuid::new_v4();
        drafts.insert(
            id,
            Draft {
                gid,
                page,
                expires: now + LIFETIME,
                link: None,
            },
        );
        Ok(id)
    }

    pub fn find(&self, page: &str, now: Instant) -> Option<Uuid> {
        let page = web_url(page)?;
        let drafts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        drafts.iter().find_map(|(id, draft)| {
            (draft.expires > now && draft.page == page && draft.link.is_none()).then_some(*id)
        })
    }

    pub fn receive(
        &self,
        id: Uuid,
        page: &str,
        link: &str,
        header: Option<String>,
        now: Instant,
    ) -> bool {
        let Some(page) = web_url(page) else {
            return false;
        };
        if web_url(link).is_none() {
            return false;
        }
        let mut drafts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(draft) = drafts.get_mut(&id) else {
            return false;
        };
        if draft.expires <= now || draft.page != page || draft.link.is_some() {
            return false;
        }
        // Retain the original URL spelling for signed request targets.
        draft.link = Some(Captured {
            url: link.to_owned(),
            header,
            read: false,
        });
        true
    }

    fn take(&self, id: Uuid, now: Instant) -> RecaptureStatus {
        let mut drafts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        drafts.retain(|_, draft| draft.expires > now);
        let Some(draft) = drafts.get_mut(&id) else {
            return RecaptureStatus::Expired;
        };
        match &mut draft.link {
            None => RecaptureStatus::Waiting,
            Some(link) if link.read => RecaptureStatus::Expired,
            Some(link) => {
                link.read = true;
                RecaptureStatus::Received(link.url.clone())
            }
        }
    }

    pub fn receive_download(&self, request: &super::contracts::AddRequest, now: Instant) -> bool {
        let Some(page) = request.referer.as_deref() else {
            return false;
        };
        let Some(id) = self.find(page, now) else {
            return false;
        };
        let Ok(header) = super::preferences::browser_headers(
            request,
            request.user_agent.as_deref().unwrap_or_default(),
        ) else {
            return false;
        };
        self.receive(id, page, &request.url, header, now)
    }

    pub fn header(&self, id: Uuid, gid: &str, url: &str, now: Instant) -> Option<String> {
        let drafts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let draft = drafts.get(&id)?;
        let link = draft.link.as_ref()?;
        if draft.expires <= now || draft.gid != gid || link.url != url || !link.read {
            return None;
        }
        link.header.clone()
    }

    fn cancel(&self, id: Uuid) {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&id);
    }
}

#[tauri::command]
pub async fn begin_link_recapture(app: AppHandle, gid: String) -> Result<Uuid, AppError> {
    let engine = &app.state::<TaskServiceState>().0;
    let task = engine.tell_status(&gid).await?;
    if !matches!(task.status.as_str(), "error" | "paused") || task.files.len() != 1 {
        return Err(AppError::InvalidInput(
            "Pause the download before capturing a replacement".into(),
        ));
    }
    let options = engine.get_option(&gid).await?;
    let page = original_page(&options).ok_or_else(|| {
        AppError::InvalidInput("No original browser page was saved for this task".into())
    })?;
    let captures = app.state::<Recaptures>();
    let id = captures.start(gid, page.clone(), Instant::now())?;
    if let Err(error) = app.opener().open_url(page.as_str(), None::<&str>) {
        captures.cancel(id);
        return Err(AppError::Io(error.to_string()));
    }
    Ok(id)
}

#[tauri::command]
pub fn take_link_recapture(app: AppHandle, id: Uuid) -> RecaptureStatus {
    app.state::<Recaptures>().take(id, Instant::now())
}

#[tauri::command]
pub fn cancel_link_recapture(app: AppHandle, id: Uuid) {
    app.state::<Recaptures>().cancel(id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_effective_referer_from_automatic_and_manual_tasks() {
        let options = serde_json::json!({
            "header": "user-agent: Faster
        ReFeReR: https://example.test/original",
            "referer": "https://example.test/override"
        });
        assert_eq!(
            original_page(&options).unwrap().as_str(),
            "https://example.test/original"
        );
        assert_eq!(
            original_page(&serde_json::json!({ "referer": "https://example.test/manual" }))
                .unwrap()
                .as_str(),
            "https://example.test/manual"
        );
        assert!(original_page(&serde_json::json!({ "referer": "*" })).is_none());
    }

    #[test]
    fn only_the_original_page_can_supply_one_link_before_expiry() {
        let captures = Recaptures::default();
        let now = Instant::now();
        let page = "https://example.test/downloads?id=1";
        let another = "https://example.test/downloads?id=2";
        let link = "https://cdn.test/file?Signer=a%2Fb";
        let id = captures
            .start("gid".into(), web_url(page).unwrap(), now)
            .unwrap();
        assert!(captures
            .start("other".into(), web_url(page).unwrap(), now)
            .is_err());
        assert_eq!(captures.find(another, now), None);
        assert_eq!(captures.take(id, now), RecaptureStatus::Waiting);
        assert_eq!(captures.find(page, now), Some(id));
        assert!(!captures.receive(id, another, link, None, now));
        assert!(!captures.receive(id, page, "file:///test", None, now));
        assert!(captures.receive(id, page, link, Some("cookie: current".into()), now));
        assert!(!captures.receive(id, page, link, None, now));
        assert_eq!(
            captures.take(id, now),
            RecaptureStatus::Received(link.into())
        );
        assert_eq!(captures.take(id, now), RecaptureStatus::Expired);

        assert_eq!(captures.header(id, "other", link, now), None);
        assert_eq!(
            captures.header(id, "gid", "https://cdn.test/other", now),
            None
        );
        assert_eq!(
            captures.header(id, "gid", link, now).as_deref(),
            Some("cookie: current")
        );

        let new = captures
            .start("gid".into(), web_url(page).unwrap(), now)
            .unwrap();
        assert!(!captures.receive(new, page, link, None, now + LIFETIME));
        assert_eq!(captures.take(new, now + LIFETIME), RecaptureStatus::Expired);
    }
}
