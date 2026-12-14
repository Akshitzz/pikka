use crate::{allowed, monitor, worktrees};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use serde_json::{Value, json};

use std::{
    io::{self, Error},
    time::Duration,
};
use tokio::time::timeout;

const LABEL: &str = "app=pikka";

async fn hc(args: &[&str]) -> io::Result<Value> {
    let output = timeout(
        Duration::from_secs(12),
        crate::command("hc").args(args).kill_on_drop(true).output(),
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

pub(crate) type Failure = (StatusCode, &'static str);
fn failed(error: Error) -> Failure {
    eprintln!("Session error: {error}");
    (
        StatusCode::BAD_GATEWAY,
        "Check herdr-core and the daemon console.",
    )
}

pub(crate) async fn launch(
    kind: &str,
    name: &str,
    cwd: &str,
    task: Option<(&str, &str)>,
) -> Result<(), Failure> {
    launch_role(kind, name, cwd, task, false).await
}
pub(crate) async fn launch_role(
    kind: &str,
    name: &str,
    cwd: &str,
    task: Option<(&str, &str)>,
    reviewer: bool,
) -> Result<(), Failure> {
    start_cli(kind, name, cwd, task, reviewer, None).await
}

pub(crate) fn router_model(id: &str) -> Option<String> {
    let (provider, slug) = id.split_once('/')?;
    if id.len() > 128
        || provider.is_empty()
        || slug.is_empty()
        || slug.contains('/')
        || !provider
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || !slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
    {
        return None;
    }
    Some(format!("openrouter/{id}"))
}

#[test]
fn validates_router_models() {
    assert_eq!(
        router_model("openrouter/auto").as_deref(),
        Some("openrouter/openrouter/auto")
    );
    assert!(router_model("vendor/model-v2.1:free").is_some());
    for bad in ["--help", "a/b/c", "a/", "/b", "a/b --server", "foo/abc\n"] {
        assert!(router_model(bad).is_none());
    }
}

pub(crate) async fn start_cli(
    kind: &str,
    name: &str,
    cwd: &str,
    task: Option<(&str, &str)>,
    reviewer: bool,
    router: Option<&str>,
) -> Result<(), Failure> {
    let exe = if router.is_some() {
        "opencode"
    } else {
        program(kind).ok_or((StatusCode::BAD_REQUEST, "Unknown session type"))?
    };
    let mut args = vec![
        "run",
        "--json",
        "--bg",
        "--no-parent",
        "--name",
        name,
        "--label",
        LABEL,
        "--cwd",
        cwd,
    ];
    let label;
    if let Some((title, _)) = task {
        label = format!("pikka_task={title}");
        args.extend(["--label", &label]);
    }
    let model_label;
    if let Some(model) = router {
        model_label = format!("pikka_model={model}");
        args.extend(["--label", &model_label]);
    }
    if !exe.is_empty() {
        args.extend(["--", exe]);
    }
    if let Some(model) = router {
        args.extend(["mini", "--model", model, "--prompt"]);
    }
    let settings;
    if kind == "claude" {
        settings = monitor::claude_settings(name, false);
        args.extend(["--settings", &settings]);
    }
    if reviewer {
        if kind == "codex" {
            args.extend(["--sandbox", "read-only", "--ask-for-approval", "never"])
        } else {
            args.extend(["--permission-mode", "plan"])
        }
    }
    if let Some((_, prompt)) = task {
        // A single positional argument to the selected CLI. Never type into
        // an existing terminal, which could be displaying an approval prompt.
        args.push(prompt);
    }
    hc(&args).await.map_err(failed)?;
    Ok(())
}

pub async fn manage(
    State(key): State<String>,
    axum::Extension(background): axum::Extension<crate::background::Background>,
    headers: HeaderMap,
    Json(mut request): Json<Value>,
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
    if request["action"] == "addRepository" {
        let path =
            crate::repositories::register(request["path"].as_str().unwrap_or_default()).await?;
        request["repository"] = json!(path);
    }
    let repositories = crate::repositories::list().map_err(failed)?;
    let repo = match request.get("repository") {
        None => &repositories[0],
        Some(path) => repositories
            .iter()
            .find(|entry| {
                path.as_str()
                    .is_some_and(|p| entry.as_path() == std::path::Path::new(p))
            })
            .ok_or((StatusCode::BAD_REQUEST, "Repository unavailable."))?,
    };
    match request["action"].as_str() {
        Some("pipeline") => return crate::pipeline::handle(repo, request).await.map(Json),
        Some("list" | "addRepository") => {}
        Some("newTask" | "editTask" | "moveTask" | "runTask" | "removeCheckout") => {
            created = crate::tasks::apply(repo, request).await?;
        }
        Some("watchPrompts") => {
            let enabled = request["enabled"]
                .as_bool()
                .ok_or((StatusCode::BAD_REQUEST, "Invalid watch mode."))?;
            let items = monitor::terminals().await.map_err(failed)?;
            let agents = monitor::activity(&items);
            let a = agents
                .iter()
                .find(|a| {
                    a["live"] == true
                        && a["app"] == "Claude Code"
                        && a["name"] == request["name"]
                        && a["id"] == request["id"]
                })
                .ok_or((StatusCode::NOT_FOUND, "Claude session ended."))?;
            background.set_watch(a, enabled);
        }
        Some("installHooks" | "removeHooks") => {
            let items = monitor::terminals().await.map_err(failed)?;
            let item = items
                .iter()
                .find(|i| i["name"] == request["name"] && i["address"] == request["id"])
                .ok_or((StatusCode::CONFLICT, "This Claude session is unavailable."))?;
            let trees = worktrees::list(repo).await.unwrap_or_default();
            let install = request["action"] == "installHooks";
            crate::legacy::change(item, &trees, install).map_err(|_| (
                StatusCode::CONFLICT,
                "Cannot change this session’s hooks. Check the local settings file and refresh.",
            ))?;
            if !install && item["state"] == "live" {
                let id = item["address"].as_str().unwrap();
                hc(&["label", "--json", id, "pikka_state=", "pikka_at="])
                    .await
                    .map_err(failed)?;
            }
        }
        Some("task") => {
            let name = request["name"].as_str().unwrap_or_default();
            let task = request["task"]
                .as_str()
                .map(str::trim)
                .filter(|v| v.chars().count() <= 100 && !v.chars().any(char::is_control))
                .ok_or((StatusCode::BAD_REQUEST, "Invalid task name"))?;
            let id = resolve(&list().await.map_err(failed)?, name)
                .ok_or((StatusCode::NOT_FOUND, "Session is no longer running."))?;
            hc(&["label", "--json", &id, &format!("pikka_task={task}")])
                .await
                .map_err(failed)?;
        }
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
                    io::ErrorKind::InvalidInput => "Resolve each conflict and remove all conflict markers. Edited files must be under 256 KiB.",
                    io::ErrorKind::Unsupported => "No net file changes or this checkout contains submodules. Commit submodule changes separately.",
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
                repo.to_string_lossy().into_owned()
            } else {
                let home = std::env::home_dir()
                    .ok_or((StatusCode::CONFLICT, "Cannot locate your home directory."))?;
                worktrees::create(repo,&home,&name).await.map_err(|e|{
                    eprintln!("Worktree error: {e}");
                    (StatusCode::CONFLICT,"Cannot create a Git worktree. Start the daemon in a repository with a commit and check the daemon console.")
                })?
            };
            launch(kind, &name, &cwd, None).await?;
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
    let items = monitor::terminals().await.map_err(failed)?;
    let mut agents = monitor::activity(&items);
    background.apply(&mut agents);
    let (trees, board) = tokio::join!(worktrees::list(repo), crate::tasks::list(repo));
    let trees = trees.unwrap_or_default();
    crate::legacy::annotate(&mut agents, &items, &trees);
    let mut sessions = Vec::new();
    for item in &items {
        let Some(name) = item["name"].as_str() else {
            continue;
        };
        if item["state"] == "live" && resolve(&items, name).is_some() {
            sessions.push(
                json!({"name":name,"cwd":item["cwd"],"agent":item["foreground"]["name"].as_str().unwrap_or_default(),"id":item["address"],
                    "branch":trees.iter().find(|t|t["name"]==name).map(|t|&t["branch"])}),
            );
        }
    }
    Ok(Json(
        json!({"sessions":sessions,"created":created,"worktrees":trees,"agents":agents,"summaryToken":background.token,"tasks":board.ok(),"repositories":repositories,"repository":repo}),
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
