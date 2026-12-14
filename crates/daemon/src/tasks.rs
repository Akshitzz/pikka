use crate::{
    monitor,
    sessions::{self, Failure},
    worktrees::{self, git},
};
use axum::http::StatusCode;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::File,
    path::{Path, PathBuf},
};

type Result<T> = std::result::Result<T, Failure>;
fn conflict(message: &'static str) -> Failure {
    (StatusCode::CONFLICT, message)
}
fn storage(e: impl std::fmt::Display) -> Failure {
    eprintln!("Task store: {e}");
    conflict("Could not access the task database in this repository.")
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Stage {
    Backlog,
    Active,
    Review,
    Done,
    Archived,
}

#[derive(Clone, Serialize, Deserialize)]
struct Details {
    title: String,
    brief: String,
    kind: String,
    base: String,
}

impl Details {
    fn validate(&mut self, branches: &[&str]) -> Result<()> {
        self.title = self.title.trim().into();
        self.brief = self.brief.trim().into();
        if self.title.is_empty()
            || self.title.chars().count() > 100
            || self.title.chars().any(char::is_control)
            || self.brief.chars().count() > 4000
            || self.brief.contains('\0')
            || !matches!(self.kind.as_str(), "claude" | "codex")
        {
            return Err(conflict(
                "Use a short task title, a supported agent and a brief of up to 4,000 characters.",
            ));
        }
        if !branches.contains(&self.base.as_str()) {
            return Err(conflict("Choose an existing local base branch."));
        }
        Ok(())
    }
    fn prompt(&self) -> String {
        format!("Task: {}\n\n{}", self.title, self.brief)
    }
}

#[derive(Serialize, Deserialize)]
pub struct Task {
    id: String,
    rev: u64,
    #[serde(flatten)]
    details: Details,
    stage: Stage,
    name: Option<String>,
    removed: bool,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Command {
    NewTask {
        details: Details,
    },
    EditTask {
        id: String,
        rev: u64,
        details: Details,
    },
    MoveTask {
        id: String,
        rev: u64,
        stage: Stage,
    },
    RunTask {
        id: String,
        rev: u64,
    },
    RemoveCheckout {
        id: String,
        rev: u64,
    },
}

async fn directory(repo: &Path) -> Result<PathBuf> {
    git(
        repo,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )
    .await
    .map(PathBuf::from)
    .map_err(|_| conflict("Start the daemon in a Git repository."))
}

fn open(dir: &Path) -> Result<Connection> {
    let mut db = Connection::open(dir.join("pikka-tasks.sqlite3")).map_err(storage)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, data TEXT NOT NULL);")
        .map_err(storage)?;

    db.pragma_update(None, "secure_delete", true)
        .map_err(storage)?;
    // Migrate older TEXT records in a single transaction. SQLite stores new records as blobs.
    if db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM tasks WHERE typeof(data)='text')",
            [],
            |r| r.get::<_, bool>(0),
        )
        .map_err(storage)?
    {
        let tx = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(storage)?;
        let legacy = tx
            .prepare("SELECT id,data FROM tasks WHERE typeof(data)='text'")
            .map_err(storage)?
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(storage)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(storage)?;
        for (id, raw) in legacy {
            let _: Task = serde_json::from_str(&raw).map_err(storage)?;
            tx.execute(
                "UPDATE tasks SET data=?1 WHERE id=?2",
                params![crate::vault::seal(raw.as_bytes()).map_err(storage)?, id],
            )
            .map_err(storage)?;
        }
        tx.commit().map_err(storage)?;
    }
    Ok(db)
}
fn decode(raw: &[u8]) -> Result<Task> {
    let data = crate::vault::open(raw)
        .map_err(|_| conflict("Could not unlock tasks with this local account."))?;
    serde_json::from_slice(&data).map_err(storage)
}

fn read(db: &Connection, id: &str, rev: u64) -> Result<Task> {
    let raw: Vec<u8> = db
        .query_row("SELECT data FROM tasks WHERE id=?1", [id], |row| row.get(0))
        .map_err(|_| conflict("Task unavailable. Refresh the board."))?;
    let task: Task = decode(&raw)?;
    if task.rev != rev || task.id != id {
        return Err(conflict(
            "Task changed in another window. Refresh and try again.",
        ));
    }
    Ok(task)
}

fn save(db: &Connection, task: &mut Task) -> Result<()> {
    task.rev += 1;
    let data = crate::vault::seal(&serde_json::to_vec(task).map_err(storage)?).map_err(storage)?;
    db.execute("INSERT INTO tasks(id,data) VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        params![task.id,data]).map_err(storage)?;
    Ok(())
}

async fn refs(repo: &Path) -> Result<String> {
    git(
        repo,
        &["for-each-ref", "--format=%(refname:strip=2)", "refs/heads/"],
    )
    .await
    .map_err(storage)
}

pub async fn list(repo: &Path) -> Result<Value> {
    let (dir, root, branches, current) = tokio::join!(
        directory(repo),
        git(repo, &["rev-parse", "--show-toplevel"]),
        refs(repo),
        git(repo, &["branch", "--show-current"])
    );
    let dir = dir?;
    let mut tasks = Vec::new();
    if dir.join("pikka-tasks.sqlite3").exists() {
        let db = open(&dir)?;
        let mut query = db
            .prepare("SELECT data FROM tasks ORDER BY rowid DESC")
            .map_err(storage)?;
        let rows = query
            .query_map([], |row| row.get::<_, Vec<u8>>(0))
            .map_err(storage)?;
        for raw in rows {
            tasks.push(decode(&raw.map_err(storage)?)?);
        }
    }
    Ok(
        json!({"repository":root.map_err(storage)?,"current":current.map_err(storage)?,
        "branches":branches?.lines().collect::<Vec<_>>(),"items":tasks}),
    )
}

async fn checkout(repo: &Path, name: &str) -> Result<String> {
    let trees = worktrees::list(repo).await.map_err(storage)?;
    let tree = trees
        .iter()
        .find(|t| t["name"] == name && t["branch"] == format!("codex/{name}"))
        .ok_or_else(|| conflict("The original checkout or branch is unavailable."))?;
    let items = monitor::terminals().await.map_err(storage)?;
    if items
        .iter()
        .any(|i| i["name"] == name && i["state"] == "live")
    {
        return Err(conflict(
            "This task has a running agent. Open or stop it first.",
        ));
    }
    Ok(tree["path"].as_str().unwrap().into())
}

async fn launch(repo: &Path, db: &mut Connection, task: &mut Task) -> Result<String> {
    if task.removed || matches!(task.stage, Stage::Archived | Stage::Done) {
        return Err(conflict("Restore this task before running it."));
    }
    let kind = task.details.kind.clone();
    let path = if let Some(name) = &task.name {
        checkout(repo, name).await?
    } else {
        let branches = refs(repo).await?;
        task.details
            .validate(&branches.lines().collect::<Vec<_>>())?;
        let home = std::env::home_dir().ok_or_else(|| conflict("Home directory unavailable."))?;
        let name = format!("pikka-{kind}-{:016x}", rand::random::<u64>());
        let path = worktrees::create_from(
            repo,
            &home,
            &name,
            &format!("refs/heads/{}", task.details.base),
        )
        .await
        .map_err(|_| conflict("Could not create a worktree from the selected branch."))?;
        task.name = Some(name);
        // Preserve the association even if the CLI is missing or fails to start.
        save(db, task)?;
        path
    };
    let name = task.name.clone().unwrap();
    sessions::launch(
        &kind,
        &name,
        &path,
        Some((&task.details.title, &task.details.prompt())),
    )
    .await?;
    task.stage = Stage::Active;
    save(db, task)?;
    Ok(name)
}

async fn remove(repo: &Path, task: &mut Task) -> Result<()> {
    let name = task
        .name
        .as_deref()
        .ok_or_else(|| conflict("No checkout for this task."))?;
    if task.removed || task.stage != Stage::Done {
        return Err(conflict("Mark the task done before removing its checkout."));
    }
    let path = checkout(repo, name).await?;
    let dir = Path::new(&path);
    let tip = git(dir, &["rev-parse", "HEAD"]).await.map_err(storage)?;
    let dest = git(repo, &["rev-parse", "HEAD"]).await.map_err(storage)?;
    if git(repo, &["merge-base", &tip, &dest])
        .await
        .map_err(storage)?
        != tip
    {
        return Err(conflict(
            "Merge this branch into the destination before cleanup.",
        ));
    }
    if !git(
        dir,
        &[
            "status",
            "--porcelain",
            "--ignored",
            "--untracked-files=normal",
            "--ignore-submodules=none",
        ],
    )
    .await
    .map_err(storage)?
    .is_empty()
    {
        return Err(conflict(
            "Checkout contains changes, untracked or ignored files. Inspect them before cleanup.",
        ));
    }
    git(repo, &["worktree", "remove", "--", &path])
        .await
        .map_err(|_| conflict("Git refused to remove this worktree."))?;
    task.removed = true;
    Ok(())
}

pub async fn apply(repo: &Path, request: Value) -> Result<Option<String>> {
    let cmd: Command =
        serde_json::from_value(request).map_err(|_| conflict("Invalid task request."))?;
    let dir = directory(repo).await?;
    // Serialize writes and launches across multiple local daemon processes.
    let guard = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("pikka-tasks.lock"))
        .map_err(storage)?;
    guard
        .try_lock()
        .map_err(|_| conflict("Another task operation is running. Try again in a moment."))?;
    let mut db = open(&dir)?;
    let mut task = match cmd {
        Command::NewTask { mut details } => {
            details.validate(&refs(repo).await?.lines().collect::<Vec<_>>())?;
            Task {
                id: format!("{:032x}", rand::random::<u128>()),
                rev: 0,
                details,
                stage: Stage::Backlog,
                name: None,
                removed: false,
            }
        }
        Command::EditTask {
            id,
            rev,
            mut details,
        } => {
            let mut task = read(&db, &id, rev)?;
            if task.name.is_some()
                && (task.details.kind != details.kind || task.details.base != details.base)
            {
                return Err(conflict("A launched task keeps its agent and base branch."));
            }
            let branches = refs(repo).await?;
            let mut allowed: Vec<_> = branches.lines().collect();
            if task.name.is_some() {
                allowed.push(&task.details.base);
            }
            details.validate(&allowed)?;
            task.details = details;
            task
        }
        Command::MoveTask { id, rev, stage } => {
            let mut task = read(&db, &id, rev)?;
            task.stage = stage;
            task
        }
        Command::RunTask { id, rev } => {
            let mut task = read(&db, &id, rev)?;
            return launch(repo, &mut db, &mut task).await.map(Some);
        }
        Command::RemoveCheckout { id, rev } => {
            let mut task = read(&db, &id, rev)?;
            remove(repo, &mut task).await?;
            task
        }
    };
    save(&db, &mut task)?;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn board_survives_reopening_and_rejects_invalid_edits() {
        let repo = std::env::temp_dir().join(format!("pikka-tasks-{:016x}", rand::random::<u64>()));
        std::fs::create_dir(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]).await.unwrap();
        git(
            &repo,
            &[
                "-c",
                "user.name=Pikka",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "--no-gpg-sign",
                "--allow-empty",
                "-m",
                "base",
            ],
        )
        .await
        .unwrap();
        let mut request = json!({"action":"newTask","details":{"title":"  Theme  ","brief":"Light and dark","kind":"codex","base":"main"}});
        apply(&repo, request.clone()).await.unwrap();
        let board = list(&repo).await.unwrap();
        let task = &board["items"][0];
        assert_eq!(task["title"], "Theme");
        assert_eq!(task["stage"], "backlog");
        let path = repo.join(".git/pikka-tasks.sqlite3");
        let db = Connection::open(&path).unwrap();
        assert_eq!(
            db.query_row("SELECT typeof(data) FROM tasks", [], |row| row
                .get::<_, String>(0))
                .unwrap(),
            "blob"
        );
        db.execute("UPDATE tasks SET data=?1", [task.to_string()])
            .unwrap();
        drop(db);
        let migrated = list(&repo).await.unwrap();
        assert_eq!(migrated["items"][0], *task);
        assert!(!String::from_utf8_lossy(&std::fs::read(path).unwrap()).contains("Light and dark"));
        assert!(task["name"].is_null());
        assert!(
            git(&repo, &["status", "--porcelain"])
                .await
                .unwrap()
                .is_empty()
        );
        request["details"]["base"] = json!("main~1");
        assert!(apply(&repo, request.clone()).await.is_err());
        request["details"]["base"] = json!("main");
        request["details"]["kind"] = json!("shell");
        assert!(apply(&repo, request).await.is_err());
        let change =
            json!({"action":"moveTask","id":task["id"],"rev":task["rev"],"stage":"review"});
        apply(&repo, change.clone()).await.unwrap();
        assert!(apply(&repo, change).await.is_err());
        let updated = list(&repo).await.unwrap();
        assert_eq!(updated["items"][0]["stage"], "review");
        assert_eq!(updated["items"].as_array().unwrap().len(), 1);
        std::fs::remove_dir_all(repo).unwrap();
    }
}
