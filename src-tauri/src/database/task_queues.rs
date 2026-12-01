use super::Database;
use crate::error::AppError;
use chrono::{DateTime, Datelike, TimeZone, Timelike};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueSchedule {
    pub start_minute: u16,
    pub stop_minute: u16,
    /// Monday is bit 0. The days belong to the start of each window.
    pub weekdays: u8,
}

impl QueueSchedule {
    pub fn contains(&self, time: &DateTime<impl TimeZone>) -> bool {
        let minute = (time.hour() * 60 + time.minute()) as u16;
        let today = time.weekday();
        let day = if self.start_minute < self.stop_minute {
            if !(self.start_minute..self.stop_minute).contains(&minute) {
                return false;
            }
            today
        } else if minute >= self.start_minute {
            today
        } else if minute < self.stop_minute {
            today.pred()
        } else {
            return false;
        };
        self.weekdays & (1 << day.num_days_from_monday()) != 0
    }

    fn valid(self) -> bool {
        self.start_minute < 1440
            && self.stop_minute < 1440
            && self.start_minute != self.stop_minute
            && (1..=0x7f).contains(&self.weekdays)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskQueue {
    pub id: String,
    pub name: String,
    pub schedule: Option<QueueSchedule>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    pub queue_id: Option<String>,
    pub paused_by_schedule: bool,
}

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskQueues {
    pub queues: Vec<TaskQueue>,
    pub assignments: HashMap<String, Assignment>,
}

impl TaskQueues {
    pub fn allows_task(&self, gid: &str, time: &DateTime<impl TimeZone>) -> bool {
        let queue_id = self
            .assignments
            .get(gid)
            .and_then(|item| item.queue_id.as_deref());
        self.queues
            .iter()
            .find(|queue| Some(queue.id.as_str()) == queue_id)
            .and_then(|queue| queue.schedule)
            .is_none_or(|schedule| schedule.contains(time))
    }
}

impl Database {
    pub async fn task_queues(&self) -> Result<TaskQueues, AppError> {
        let conn = self.connection().await?;
        let mut queues = conn.prepare(
            "SELECT id, name, start_minute, stop_minute, weekdays
             FROM task_queues ORDER BY name COLLATE NOCASE, id",
        )?;
        let queues = queues
            .query_map([], |row| {
                let schedule = match row.get::<_, Option<u16>>(2)? {
                    Some(start_minute) => Some(QueueSchedule {
                        start_minute,
                        stop_minute: row.get(3)?,
                        weekdays: row.get(4)?,
                    }),
                    None => None,
                };
                Ok(TaskQueue {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    schedule,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut assignments =
            conn.prepare("SELECT gid, queue_id, paused_by_schedule FROM task_queue_assignments")?;
        let assignments = assignments
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    Assignment {
                        queue_id: row.get(1)?,
                        paused_by_schedule: row.get(2)?,
                    },
                ))
            })?
            .collect::<Result<HashMap<_, _>, _>>()?;
        Ok(TaskQueues {
            queues,
            assignments,
        })
    }

    pub async fn save_task_queue(
        &self,
        id: Option<String>,
        name: String,
        schedule: Option<QueueSchedule>,
    ) -> Result<TaskQueue, AppError> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
            return Err(AppError::InvalidInput(
                "Enter a queue name of 1 to 64 characters".into(),
            ));
        }
        if schedule.is_some_and(|schedule| !schedule.valid()) {
            return Err(AppError::InvalidInput("Invalid queue schedule".into()));
        }
        let conn = self.connection().await?;
        if conn
            .query_row(
                "SELECT id FROM task_queues WHERE name = ? COLLATE NOCASE",
                [name],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .is_some_and(|existing| Some(existing) != id)
        {
            return Err(AppError::Conflict("A queue already uses that name".into()));
        }
        let (start, stop, weekdays) = match schedule {
            Some(schedule) => (
                Some(schedule.start_minute),
                Some(schedule.stop_minute),
                Some(schedule.weekdays),
            ),
            None => (None, None, None),
        };
        let id = match id {
            Some(id) => {
                if conn.execute(
                    "UPDATE task_queues SET name=?2, start_minute=?3, stop_minute=?4, weekdays=?5 WHERE id=?1",
                    params![id, name, start, stop, weekdays],
                )? == 0 {
                    return Err(AppError::NotFound("Queue".into()));
                }
                id
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                conn.execute(
                    "INSERT INTO task_queues(id, name, start_minute, stop_minute, weekdays) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, name, start, stop, weekdays],
                )?;
                id
            }
        };
        Ok(TaskQueue {
            id,
            name: name.to_owned(),
            schedule,
        })
    }

    pub async fn move_to_task_queue(
        &self,
        gids: &[String],
        queue_id: Option<&str>,
    ) -> Result<(), AppError> {
        let mut conn = self.connection().await?;
        let tx = conn.transaction()?;
        if let Some(queue_id) = queue_id {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM task_queues WHERE id = ?)",
                [queue_id],
                |row| row.get(0),
            )?;
            if !exists {
                return Err(AppError::NotFound("Queue".into()));
            }
            let mut move_task = tx.prepare(
                "INSERT INTO task_queue_assignments(gid, queue_id) VALUES (?1, ?2)
                 ON CONFLICT(gid) DO UPDATE SET queue_id = excluded.queue_id",
            )?;
            for gid in gids {
                move_task.execute(params![gid, queue_id])?;
            }
        } else {
            for gid in gids {
                tx.execute(
                    "UPDATE task_queue_assignments SET queue_id = NULL WHERE gid = ?",
                    [gid],
                )?;
            }
            tx.execute("DELETE FROM task_queue_assignments WHERE queue_id IS NULL AND paused_by_schedule = 0", [])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub async fn set_queue_pause(&self, gid: &str, paused: bool) -> Result<(), AppError> {
        let mut conn = self.connection().await?;
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE task_queue_assignments SET paused_by_schedule = ?2 WHERE gid = ?1",
            params![gid, paused],
        )?;
        if !paused {
            tx.execute(
                "DELETE FROM task_queue_assignments WHERE gid = ? AND queue_id IS NULL",
                [gid],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub async fn clear_queue_pauses(&self) -> Result<(), AppError> {
        let mut conn = self.connection().await?;
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM task_queue_assignments WHERE queue_id IS NULL",
            [],
        )?;
        tx.execute(
            "UPDATE task_queue_assignments SET paused_by_schedule = 0 WHERE paused_by_schedule = 1",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};

    #[test]
    fn after_midnight_belongs_to_the_day_the_queue_started() {
        let friday_night = QueueSchedule {
            start_minute: 23 * 60,
            stop_minute: 4 * 60,
            weekdays: 1 << 4,
        };
        let local = |day, hour| Utc.with_ymd_and_hms(2026, 12, day, hour, 0, 0).unwrap();
        assert!(!friday_night.contains(&local(4, 22)));
        assert!(friday_night.contains(&local(4, 23)));
        assert!(friday_night.contains(&local(5, 3)));
        assert!(!friday_night.contains(&local(5, 4)));
        assert!(!friday_night.contains(&local(5, 23)));
    }

    #[tokio::test]
    async fn a_queue_and_its_pause_ownership_survive_restart_and_moves() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("history.db");
        let database = Database::open(&path).unwrap();
        let schedule = QueueSchedule {
            start_minute: 1200,
            stop_minute: 60,
            weekdays: 0x7f,
        };
        let queue = database
            .save_task_queue(None, "Overnight".into(), Some(schedule))
            .await
            .unwrap();
        database
            .move_to_task_queue(&["a".into(), "b".into()], Some(&queue.id))
            .await
            .unwrap();
        database.set_queue_pause("a", true).await.unwrap();
        database.close().await;

        let database = Database::open(&path).unwrap();
        let loaded = database.task_queues().await.unwrap();
        assert_eq!(loaded.queues.as_slice(), std::slice::from_ref(&queue));
        assert!(loaded.assignments["a"].paused_by_schedule);
        assert!(!loaded.assignments["b"].paused_by_schedule);
        database
            .save_task_queue(Some(queue.id), "Night work".into(), Some(schedule))
            .await
            .unwrap();
        database
            .move_to_task_queue(&["a".into(), "b".into()], None)
            .await
            .unwrap();
        let loaded = database.task_queues().await.unwrap();
        assert_eq!(loaded.queues[0].name, "Night work");
        assert_eq!(loaded.assignments["a"].queue_id, None);
        assert!(loaded.assignments["a"].paused_by_schedule);
        assert!(!loaded.assignments.contains_key("b"));
        database.set_queue_pause("a", false).await.unwrap();
        assert!(database.task_queues().await.unwrap().assignments.is_empty());
    }
}
