use crate::{sessions::Failure, worktrees::git};
use axum::http::StatusCode;
use rusqlite::Connection;
use std::{
    io,
    path::{Path, PathBuf},
};

pub(crate) fn data_dir() -> io::Result<PathBuf> {
    let dir = std::env::var_os("PIKKA_DATA_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| dirs::data_local_dir().map(|p| p.join("Pikka")))
        .ok_or_else(|| io::Error::other("No application data directory"))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
fn store() -> io::Result<Connection> {
    let db =
        Connection::open(data_dir()?.join("repositories.sqlite3")).map_err(io::Error::other)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS repositories(path TEXT PRIMARY KEY);")
        .map_err(io::Error::other)?;
    Ok(db)
}

pub fn list() -> io::Result<Vec<PathBuf>> {
    let mut dirs = vec![std::env::current_dir()?];
    let mut add = |path: PathBuf| {
        if path.is_absolute() && path.is_dir() && !dirs.contains(&path) {
            dirs.push(path)
        }
    };
    if let Some(paths) = std::env::var_os("PIKKA_REPOSITORIES") {
        for path in std::env::split_paths(&paths) {
            add(path)
        }
    }
    if data_dir()?.join("repositories.sqlite3").exists() {
        let db = store()?;
        let mut query = db
            .prepare("SELECT path FROM repositories ORDER BY rowid")
            .map_err(io::Error::other)?;
        for path in query
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(io::Error::other)?
        {
            add(path.map_err(io::Error::other)?.into());
        }
    }
    Ok(dirs)
}

pub async fn register(path: &str) -> Result<PathBuf, Failure> {
    let invalid = (
        StatusCode::CONFLICT,
        "Choose an absolute path to a local Git checkout.",
    );
    let dir = Path::new(path);
    if !dir.is_absolute() || !dir.is_dir() {
        return Err(invalid);
    }
    let root = git(dir, &["rev-parse", "--show-toplevel"])
        .await
        .map_err(|_| invalid)?;
    let path = PathBuf::from(&root);
    if !path.is_absolute() || !path.is_dir() {
        return Err(invalid);
    }
    let failure = (
        StatusCode::CONFLICT,
        "Could not save the repository in Pikka’s app data.",
    );
    store()
        .map_err(|_| failure)?
        .execute(
            "INSERT OR IGNORE INTO repositories(path) VALUES (?1)",
            [root],
        )
        .map_err(|_| failure)?;
    Ok(path)
}
