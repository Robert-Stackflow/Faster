use super::Database;
use crate::{aria2::types::Aria2Task, error::AppError};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Default, serde::Serialize)]
pub struct Totals {
    pub downloaded: i64,
    pub uploaded: i64,
}

#[derive(Default)]
pub struct Traffic {
    last: HashMap<String, (i64, i64)>,
}
impl Traffic {
    pub async fn observe(
        &mut self,
        db: &Database,
        tasks: &[Aria2Task],
    ) -> Result<Option<Totals>, AppError> {
        let samples: HashMap<_, _> = tasks
            .iter()
            .map(|t| {
                (
                    t.gid.clone(),
                    (
                        t.completed_length.parse::<i64>().unwrap_or_default().max(0),
                        t.upload_length.parse::<i64>().unwrap_or_default().max(0),
                    ),
                )
            })
            .collect();
        let changes: Vec<_> = samples
            .iter()
            .filter(|(id, value)| self.last.get(*id) != Some(*value))
            .map(|(id, value)| (id.as_str(), *value))
            .collect();
        let totals = if !changes.is_empty() {
            db.record_transfers(changes.into_iter()).await?
        } else {
            let conn = db.connection().await?;
            read_totals(&conn)?
        };
        self.last = samples;
        Ok(Some(totals))
    }
}
impl Database {
    pub(crate) async fn record_transfers<'a>(
        &self,
        samples: impl Iterator<Item = (&'a str, (i64, i64))>,
    ) -> Result<Totals, AppError> {
        let mut conn = self.connection().await?;
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO transfer_counters(gid, downloaded, uploaded) VALUES (?1, ?2, ?3)
                 ON CONFLICT(gid) DO UPDATE SET downloaded=max(downloaded, excluded.downloaded),
                     uploaded=max(uploaded, excluded.uploaded)
                 WHERE downloaded < excluded.downloaded OR uploaded < excluded.uploaded",
            )?;
            for (id, (down, up)) in samples {
                stmt.execute(rusqlite::params![id, down, up])?;
            }
        }
        let totals = read_totals(&tx)?;
        tx.commit()?;
        Ok(totals)
    }
}
fn read_totals(conn: &rusqlite::Connection) -> rusqlite::Result<Totals> {
    conn.query_row(
        "SELECT downloaded, uploaded FROM transfer_summary WHERE singleton=1",
        [],
        |row| {
            Ok(Totals {
                downloaded: row.get(0)?,
                uploaded: row.get(1)?,
            })
        },
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn repeated_or_stale_samples_and_removed_tasks_preserve_totals() {
        let db = Database::open_in_memory().unwrap();
        db.record_transfers([("a", (20, 2)), ("b", (5, 4))].into_iter())
            .await
            .unwrap();
        let totals = db
            .record_transfers([("a", (18, 3))].into_iter())
            .await
            .unwrap();
        assert_eq!((totals.downloaded, totals.uploaded), (25, 7));
        let replay = db
            .record_transfers([("a", (20, 3))].into_iter())
            .await
            .unwrap();
        assert_eq!((replay.downloaded, replay.uploaded), (25, 7));
    }
}
