use super::Database;
use crate::error::AppError;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Map, Value};

// Persist transfer options only; the global config also contains unrelated RPC secrets.
pub fn request_snapshot(sources: &[String], defaults: &Value, overrides: &Value) -> Value {
    let mut options = Map::new();
    for key in [
        "header",
        "user-agent",
        "referer",
        "all-proxy",
        "http-proxy",
        "https-proxy",
        "ftp-proxy",
        "no-proxy",
        "split",
        "max-connection-per-server",
        "min-split-size",
        "continue",
        "max-download-limit",
        "max-upload-limit",
        "checksum",
        "dir",
        "out",
    ] {
        if let Some(value) = overrides.get(key).or_else(|| defaults.get(key)) {
            options.insert(key.to_owned(), value.clone());
        }
    }
    json!({"sources":sources,"options":options})
}

impl Database {
    pub async fn capture_request(&self, gid: &str, request: &Value) -> Result<(), AppError> {
        let mut conn = self.connection().await?;
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT OR IGNORE INTO task_birth(gid,added_at) VALUES(?1,?2)",
            params![gid, chrono::Utc::now().to_rfc3339()],
        )?;
        tx.execute("INSERT INTO transfer_details(gid,request) VALUES(?1,?2)
                    ON CONFLICT(gid) DO UPDATE SET request=COALESCE(transfer_details.request,excluded.request)",
                   params![gid,request.to_string()])?;
        tx.commit()?;
        Ok(())
    }

    pub async fn observe_transfer(
        &self,
        gid: &str,
        state: &str,
        bytes: i64,
    ) -> Result<(), AppError> {
        let now = chrono::Utc::now().timestamp_millis();
        let mut conn = self.connection().await?;
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT OR IGNORE INTO task_birth(gid,added_at) VALUES(?1,?2)",
            params![gid, chrono::Utc::now().to_rfc3339()],
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO transfer_details(gid) VALUES(?1)",
            [gid],
        )?;
        let changed = tx.execute("UPDATE transfer_details SET
            started_ms=CASE WHEN ?2='active' THEN COALESCE(started_ms,?4) ELSE started_ms END,
            finished_ms=CASE WHEN ?2 IN ('complete','error','removed') THEN COALESCE(finished_ms,?4) ELSE NULL END,
            resumed=resumed+CASE WHEN state IN ('paused','waiting') AND ?2='active' AND started_ms IS NOT NULL AND ?3>0 THEN 1 ELSE 0 END,
            resume_offset=CASE WHEN state IN ('paused','waiting') AND ?2='active' AND started_ms IS NOT NULL AND ?3>0 THEN COALESCE((SELECT completed_bytes FROM transfer_events WHERE gid=?1 AND state='paused' ORDER BY id DESC LIMIT 1),?3) ELSE resume_offset END,
            state=?2 WHERE gid=?1 AND state IS NOT ?2 AND (state IS NULL OR state NOT IN ('complete','error','removed'))", params![gid,state,bytes,now])?;
        if changed > 0 {
            tx.execute("INSERT INTO transfer_events(gid,time_ms,state,completed_bytes) VALUES(?1,?2,?3,?4)",params![gid,now,state,bytes])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub async fn transfer_details(&self, gid: &str) -> Result<Option<Value>, AppError> {
        let conn = self.connection().await?;
        let mut record: Option<Value> = conn.query_row("SELECT b.added_at,d.request,d.started_ms,d.finished_ms,d.resumed,d.resume_offset,d.state
            FROM transfer_details d JOIN task_birth b USING(gid) WHERE gid=?1",[gid],|r|{
            let raw:Option<String>=r.get(1)?;
            Ok(json!({"addedAt":r.get::<_,String>(0)?,"request":raw.and_then(|v|serde_json::from_str::<Value>(&v).ok()),
                "startedMs":r.get::<_,Option<i64>>(2)?,"finishedMs":r.get::<_,Option<i64>>(3)?,
                "resumeCount":r.get::<_,i64>(4)?,"resumeOffset":r.get::<_,Option<i64>>(5)?,"state":r.get::<_,Option<String>>(6)?}))
        }).optional()?;
        if let Some(value) = &mut record {
            let mut stmt = conn.prepare("SELECT time_ms,state,completed_bytes FROM transfer_events WHERE gid=?1 ORDER BY id")?;
            value["events"] = Value::Array(stmt.query_map([gid], |row| Ok(json!({
                "time": row.get::<_,i64>(0)?, "state": row.get::<_,String>(1)?, "bytes": row.get::<_,i64>(2)?
            })))?.collect::<Result<Vec<_>,_>>()?);
        }
        Ok(record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn transfer_details_survive_restart_and_track_resumes_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.db");
        let db = Database::open(&path).unwrap();
        let req = request_snapshot(
            &["https://example.test/file".into()],
            &json!({"user-agent":"global","rpc-secret":"excluded","split":"4"}),
            &json!({"user-agent":"submitted","header":["X-Test: example"]}),
        );
        assert_eq!(req["options"]["split"], "4");
        assert_eq!(req["options"]["user-agent"], "submitted");
        assert!(req["options"].get("rpc-secret").is_none());
        db.capture_request("task", &req).await.unwrap();
        db.capture_request("task", &json!({})).await.unwrap();
        for (state, bytes) in [
            ("waiting", 0),
            ("active", 0),
            ("paused", 128),
            ("waiting", 128),
            ("active", 160),
            ("active", 180),
            ("complete", 200),
            ("active", 200),
        ] {
            db.observe_transfer("task", state, bytes).await.unwrap();
        }
        drop(db);
        let db = Database::open(&path).unwrap();
        let record = db.transfer_details("task").await.unwrap().unwrap();
        assert_eq!(record["request"], req);
        assert_eq!(record["resumeCount"], 1);
        assert_eq!(record["resumeOffset"], 128);
        assert_eq!(record["state"], "complete");
        assert_eq!(record["events"].as_array().unwrap().len(), 6);
        assert!(record["startedMs"].as_i64().unwrap() <= record["finishedMs"].as_i64().unwrap());
        db.connection()
            .await
            .unwrap()
            .execute("DELETE FROM task_birth WHERE gid='task'", [])
            .unwrap();
        assert!(db.transfer_details("task").await.unwrap().is_none());
    }
}
