use crate::{commands::fs::FileDeletionMode, error::AppError};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

const LAST_ACTION: &str = "lastTaskRemovalAction";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RemovalAction {
    Record,
    Trash,
    Permanent,
}

impl RemovalAction {
    pub(crate) fn delete_mode(self) -> Option<FileDeletionMode> {
        match self {
            Self::Record => None,
            Self::Trash => Some(FileDeletionMode::Trash),
            Self::Permanent => Some(FileDeletionMode::Permanent),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemovalPolicy {
    pub confirm: bool,
    pub action: RemovalAction,
    // Retain the existing wire fields for older extensions.
    pub delete_files: bool,
    pub permanent: bool,
}

impl RemovalPolicy {
    fn from_preferences(preferences: &Value, last_action: Option<RemovalAction>) -> Self {
        let enabled = |key: &str| preferences[key].as_bool().unwrap_or(false);
        let file_action = if preferences["fileDeletionMode"].as_str() == Some("permanent") {
            RemovalAction::Permanent
        } else {
            RemovalAction::Trash
        };
        let confirm = !enabled("noConfirmBeforeDeleteTask");
        let configured_action = |key| {
            if enabled(key) {
                file_action
            } else {
                RemovalAction::Record
            }
        };
        let action = if confirm {
            last_action.unwrap_or_else(|| configured_action("removeFilesByDefault"))
        } else {
            configured_action("deleteFilesWhenSkipConfirm")
        };
        Self {
            confirm,
            action,
            delete_files: action != RemovalAction::Record,
            permanent: action == RemovalAction::Permanent
                || (action == RemovalAction::Record && file_action == RemovalAction::Permanent),
        }
    }
}

pub(crate) fn policy(app: &AppHandle) -> Result<RemovalPolicy, AppError> {
    let store = app
        .store("config.json")
        .map_err(|error| AppError::Store(error.to_string()))?;
    let preferences = store.get("preferences").unwrap_or_default();
    let last_action = store
        .get(LAST_ACTION)
        .and_then(|value| serde_json::from_value(value).ok());
    Ok(RemovalPolicy::from_preferences(&preferences, last_action))
}

pub(crate) fn remember(app: &AppHandle, action: RemovalAction) -> Result<(), AppError> {
    let store = app
        .store("config.json")
        .map_err(|error| AppError::Store(error.to_string()))?;
    let value = serde_json::json!(action);
    store.set(LAST_ACTION, value);
    store
        .save()
        .map_err(|error| AppError::Store(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn confirms_with_the_last_action_or_the_existing_preference() {
        let prefs = json!({ "removeFilesByDefault": true, "fileDeletionMode": "permanent" });
        assert_eq!(
            RemovalPolicy::from_preferences(&Value::Null, None).action,
            RemovalAction::Record
        );
        assert_eq!(
            RemovalPolicy::from_preferences(&prefs, None).action,
            RemovalAction::Permanent
        );
        for action in [
            RemovalAction::Record,
            RemovalAction::Trash,
            RemovalAction::Permanent,
        ] {
            let policy = RemovalPolicy::from_preferences(&prefs, Some(action));
            assert!(policy.confirm);
            assert_eq!(policy.action, action);
        }
    }

    #[test]
    fn remembered_confirmation_does_not_change_direct_removal() {
        let prefs = json!({
            "noConfirmBeforeDeleteTask": true, "deleteFilesWhenSkipConfirm": true, "fileDeletionMode": "trash"
        });
        let policy = RemovalPolicy::from_preferences(&prefs, Some(RemovalAction::Permanent));
        assert!(!policy.confirm);
        assert_eq!(policy.action, RemovalAction::Trash);
    }
}
