use crate::{allowed, worktrees};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use serde_json::{Value, json};
use std::path::Path;
use std::{
    io::{self, Error},
    time::Duration,
};
use tokio::{process::Command, time::timeout};

const LABEL: &str = "app=pikka";

async fn hc(args: &[&str]) -> io::Result<Value> {
    let output = timeout(
        Duration::from_secs(12),
        Command::new("hc").args(args).kill_on_drop(true).output(),
    )
    .await??;
    if !output.status.success() {
        return Err(Error::other(
            String::from_utf8_lossy(&output.stderr).into_owned(),
        ));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

async fn list() -> io::Result<Vec<Value>> {
    let mut list = hc(&["ls", "--label", LABEL, "--json"]).await?;
    match list["terminals"].take() {
        Value::Array(items) => Ok(items),
        _ => Err(Error::other("Invalid hc list")),
    }
}

// Resolve only names belonging to live, locally managed sessions. Use the
// runtime address for attach/stop so a reused name can't redirect the action.
fn resolve(items: &[Value], name: &str) -> Option<String> {
    if !name.starts_with("pikka-") {
        return None;
    }
    let id = items
        .iter()
        .find(|item| item["name"] == name && item["state"] == "live")?["address"]
        .as_str()?;
    if !id.starts_with('t') || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    Some(id.to_owned())
}

pub async fn address(name: &str) -> io::Result<String> {
    resolve(&list().await?, name).ok_or_else(|| Error::other("Unknown Pikka session"))
}

fn program(kind: &str) -> Option<&'static str> {
    match kind {
        "shell" => Some(""),
        "claude" => Some("claude"),
        "codex" => Some("codex"),
        _ => None,
    }
}

type Failure = (StatusCode, &'static str);
fn failed(error: Error) -> Failure {
    eprintln!("Session error: {error}");
    (
        StatusCode::BAD_GATEWAY,
        "Check herdr-core and the daemon console.",
    )
}

pub async fn manage(
    State(key): State<String>,
    headers: HeaderMap,
    Json(request): Json<Value>,
) -> Result<Json<Value>, Failure> {
    if !allowed(&headers) {
        return Err((StatusCode::FORBIDDEN, "Origin denied"));
    }
    if headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        != Some(key.as_str())
    {
        return Err((StatusCode::UNAUTHORIZED, "Invalid workspace key."));
    }
    let mut created = None;
    let repo = Path::new(".");
    match request["action"].as_str() {
        Some("list") => {}
        Some("changes" | "review" | "patch" | "merge") => {
            let trees = worktrees::list(repo).await.map_err(failed)?;
            let tree = trees
                .iter()
                .find(|t| t["name"] == request["name"])
                .ok_or((StatusCode::NOT_FOUND, "Worktree unavailable."))?;
            if request["action"] == "changes" {
                return Ok(Json(worktrees::changes(tree).await.map_err(failed)?));
            }
            return crate::review::handle(repo, tree, &request).await.map(Json).map_err(|error| {
                eprintln!("Git review: {error}");
                let message = match error.kind() {
                    io::ErrorKind::InvalidInput => "Select a version for each conflicting file.",
                    io::ErrorKind::WouldBlock => "The checkout changed or is no longer ready. Refresh and review again.",
                    io::ErrorKind::NotFound => "This file is no longer in the review. Refresh to continue.",
                    _ => "Git could not complete this operation. Check the daemon console and refresh.",
                };
                (StatusCode::CONFLICT, message)
            });
        }
        Some("create") => {
            let kind = request["kind"].as_str().unwrap_or_default();
            let exe = program(kind).ok_or((StatusCode::BAD_REQUEST, "Unknown session type"))?;
            let name = format!("pikka-{kind}-{:016x}", rand::random::<u64>());
            let cwd = if exe.is_empty() {
                ".".to_string()
            } else {
                let home = std::env::home_dir()
                    .ok_or((StatusCode::CONFLICT, "Cannot locate your home directory."))?;
                worktrees::create(repo,&home,&name).await.map_err(|e|{
                    eprintln!("Worktree error: {e}");
                    (StatusCode::CONFLICT,"Cannot create a Git worktree. Start the daemon in a repository with a commit and check the daemon console.")
                })?
            };
            let mut args = vec![
                "run",
                "--json",
                "--bg",
                "--no-parent",
                "--name",
                &name,
                "--label",
                LABEL,
                "--cwd",
                &cwd,
            ];
            if !exe.is_empty() {
                args.extend(["--", exe]);
            }
            hc(&args).await.map_err(failed)?;
            created = Some(name);
        }
        Some("stop") => {
            let name = request["name"].as_str().unwrap_or_default();
            let id = resolve(&list().await.map_err(failed)?, name)
                .ok_or((StatusCode::NOT_FOUND, "Session is no longer running."))?;
            hc(&["kill", "--json", &id]).await.map_err(failed)?;
        }
        _ => return Err((StatusCode::BAD_REQUEST, "Unknown session action")),
    }
    let items = list().await.map_err(failed)?;
    let trees = worktrees::list(repo).await.unwrap_or_default();
    let mut sessions = Vec::new();
    for item in &items {
        let Some(name) = item["name"].as_str() else {
            continue;
        };
        if resolve(&items, name).is_some() {
            sessions.push(
                json!({"name":name,"cwd":item["cwd"],"agent":item["agent"],"id":item["address"],
                    "branch":trees.iter().find(|t|t["name"]==name).map(|t|&t["branch"])}),
            );
        }
    }
    Ok(Json(
        json!({"sessions":sessions,"created":created,"worktrees":trees}),
    ))
}

#[test]
fn restricts_targets_and_launchers() {
    let items = [
        json!({"name":"pikka-local","address":"t3","state":"live"}),
        json!({"name":"pikka-remote","address":"host/t1","state":"live"}),
    ];
    assert_eq!(resolve(&items, "pikka-local").as_deref(), Some("t3"));
    assert_eq!(resolve(&items, "pikka-remote"), None);
    assert_eq!(resolve(&items, "t3"), None);
    assert_eq!(program("claude --help"), None);
    assert_eq!(program("codex"), Some("codex"));
}
