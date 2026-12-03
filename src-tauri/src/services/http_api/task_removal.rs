use super::{
    engine_unavailable, read_api_secret, validate_bearer_token, ActionResponse, ApiContext,
};
use crate::{
    commands::aria2,
    database::DatabaseState,
    services::tasks::{
        removal::{self, RemovalAction, RemovalPolicy},
        TaskServiceState,
    },
};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use std::{collections::HashSet, sync::Arc};
use tauri::{AppHandle, Manager};

pub(super) fn policy(app: &AppHandle) -> Option<RemovalPolicy> {
    removal::policy(app).ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RemovalRequest {
    action: Option<RemovalAction>,
    delete_files: Option<bool>,
    permanent: Option<bool>,
}

impl RemovalRequest {
    fn selection(self, policy: &RemovalPolicy) -> Result<(RemovalAction, bool), &'static str> {
        if let Some(action) = self.action {
            if self.delete_files.is_some() || self.permanent.is_some() {
                return Err("Use one task removal choice.");
            }
            return Ok((action, true));
        }
        match self.delete_files {
            None if policy.confirm => Err("Confirm removal before continuing"),
            None => Ok((policy.action, false)),
            Some(false) => Ok((RemovalAction::Record, true)),
            Some(true) if self.permanent != Some(policy.permanent) => {
                Err("The file deletion mode changed. Confirm removal again.")
            }
            Some(true) => Ok((
                if policy.permanent {
                    RemovalAction::Permanent
                } else {
                    RemovalAction::Trash
                },
                true,
            )),
        }
    }
}

type ActionResult = Result<Json<ActionResponse>, (StatusCode, Json<serde_json::Value>)>;

fn authorize(
    ctx: &ApiContext,
    headers: &HeaderMap,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    validate_bearer_token(headers, &read_api_secret(&ctx.app))
        .map_err(|status| (status, Json(serde_json::Value::Null)))
}

fn action(error: Option<String>) -> Json<ActionResponse> {
    Json(ActionResponse {
        status: if error.is_some() { "error" } else { "ok" }.into(),
        error,
    })
}

pub(super) async fn remove(
    State(ctx): State<Arc<ApiContext>>,
    headers: HeaderMap,
    Path(gid): Path<String>,
    Json(request): Json<RemovalRequest>,
) -> ActionResult {
    authorize(&ctx, &headers)?;
    let preferences = match removal::policy(&ctx.app) {
        Ok(preferences) => preferences,
        Err(error) => return Ok(action(Some(error.to_string()))),
    };
    let (selection, confirmed) = match request.selection(&preferences) {
        Ok(selection) => selection,
        Err(error) => return Ok(action(Some(error.into()))),
    };
    let engine = ctx
        .app
        .try_state::<TaskServiceState>()
        .ok_or_else(|| engine_unavailable(&ctx.app))?;
    let history = ctx
        .app
        .try_state::<DatabaseState>()
        .ok_or_else(|| engine_unavailable(&ctx.app))?;
    if engine.0.tasks.is_internal(&gid).await {
        return Ok(action(Some("Task is unavailable".into())));
    }
    if confirmed {
        if let Err(error) = removal::remember(&ctx.app, selection) {
            log::warn!("tasks: could not remember removal choice: {error}");
        }
    }
    let delete_mode = selection.delete_mode();
    let result = async {
        let protected = if delete_mode.is_some() {
            aria2::protected_download_directories(&ctx.app)?
        } else {
            HashSet::new()
        };
        aria2::delete_task(&engine.0, &history.0, &gid, delete_mode, &protected).await
    }
    .await;
    Ok(action(result.err().map(|error| error.to_string())))
}

pub(super) async fn clear_finished(
    State(ctx): State<Arc<ApiContext>>,
    headers: HeaderMap,
) -> ActionResult {
    authorize(&ctx, &headers)?;
    let engine = ctx
        .app
        .try_state::<TaskServiceState>()
        .ok_or_else(|| engine_unavailable(&ctx.app))?;
    let history = ctx
        .app
        .try_state::<DatabaseState>()
        .ok_or_else(|| engine_unavailable(&ctx.app))?;
    let error = match aria2::clear_finished_tasks(&engine.0, &history.0).await {
        Ok(result) => result
            .failed
            .into_iter()
            .next()
            .map(|failure| failure.message),
        Err(error) => Some(error.to_string()),
    };
    Ok(action(error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removal_requires_confirmation_and_checks_the_expected_file_disposal() {
        let preferences = RemovalPolicy {
            confirm: true,
            action: RemovalAction::Record,
            delete_files: false,
            permanent: true,
        };
        fn request(input: &str) -> RemovalRequest {
            serde_json::from_str(input).unwrap()
        }
        let select = |value: &str| request(value).selection(&preferences);
        assert!(select("{}").is_err());
        assert_eq!(
            select(r#"{"deleteFiles":false}"#),
            Ok((RemovalAction::Record, true))
        );
        assert!(select(r#"{"deleteFiles":true,"permanent":false}"#).is_err());
        assert_eq!(
            select(r#"{"deleteFiles":true,"permanent":true}"#),
            Ok((RemovalAction::Permanent, true))
        );
        for (name, expected) in [
            ("record", RemovalAction::Record),
            ("trash", RemovalAction::Trash),
            ("permanent", RemovalAction::Permanent),
        ] {
            assert_eq!(
                select(&format!(r#"{{"action":"{name}"}}"#)),
                Ok((expected, true))
            );
        }
        let direct = RemovalPolicy {
            confirm: false,
            action: RemovalAction::Trash,
            delete_files: true,
            permanent: false,
        };
        assert_eq!(
            request("{}").selection(&direct),
            Ok((RemovalAction::Trash, false))
        );
    }
}
