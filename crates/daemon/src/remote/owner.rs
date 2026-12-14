//! Owner operations are served only on the private sharing listener. Each
//! connection handles one request, or one terminal attachment until revoked.
use super::{Access, current, digest, log, owner_enabled, send};
use crate::{sessions as local, terminal, worktrees};
use axum::{
    extract::{
        WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::time::{sleep, timeout};

type Result<T> = std::result::Result<T, &'static str>;
const LIMIT: usize = 4 * 1024 * 1024;
const FILE_ERROR: &str = "File unavailable. Check its path and account permissions.";
const STALE: &str = "File changed since it was opened. Reload before saving.";
static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(super) fn sessions(items: &[Value]) -> Value {
    let mut rows = Vec::new();
    for item in items {
        let Some(name) = item["name"].as_str() else {
            continue;
        };
        let Some(id) = item["address"].as_str() else {
            continue;
        };
        if item["state"] != "live"
            || !name.starts_with("pikka-")
            || !id.starts_with('t')
            || !id.chars().all(|c| c.is_ascii_alphanumeric())
        {
            continue;
        }
        rows.push(json!({
            "name": name, "id": id,
            "cwd": item["cwd"].as_str().unwrap_or_default(),
            "agent": item["foreground"]["name"].as_str().unwrap_or_default()
        }));
    }
    Value::Array(rows)
}

fn absolute(raw: &str) -> Result<PathBuf> {
    let path = PathBuf::from(raw);
    if !path.is_absolute() || raw.contains('\0') {
        return Err("Choose an absolute local path.");
    }
    #[cfg(windows)]
    if !matches!(path.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
        || raw[2..].contains(':')
    {
        return Err("Choose a local drive path.");
    }
    Ok(path)
}
fn directory(raw: &str) -> Result<PathBuf> {
    let p = absolute(raw)?;
    if !p.is_dir() {
        return Err("Folder unavailable on this host.");
    }
    Ok(p)
}

fn child(parent: &Path, raw: &str) -> Result<PathBuf> {
    if raw.is_empty() || raw == "." || raw == ".." || raw.contains(['/', '\\', '\0', ':']) {
        return Err("Use a single file or folder name.");
    }
    Ok(parent.join(raw))
}
fn read(path: &Path) -> Result<Vec<u8>> {
    let meta = path.symlink_metadata().map_err(|_| FILE_ERROR)?;
    if !meta.is_file() {
        return Err("Open a regular file. Follow links using the terminal.");
    }
    let size = "Files over 4 MiB must be handled in the terminal.";
    if meta.len() > LIMIT as u64 {
        return Err(size);
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .and_then(|f| f.take((LIMIT + 1) as u64).read_to_end(&mut bytes))
        .map_err(|_| FILE_ERROR)?;
    if bytes.len() > LIMIT {
        return Err(size);
    }
    Ok(bytes)
}
fn files(req: &Value) -> Result<Value> {
    let path = absolute(req["path"].as_str().ok_or(FILE_ERROR)?)?;
    let name = req["name"].as_str().unwrap_or_default();
    match req["action"].as_str() {
        Some("list") => {
            let mut items = Vec::new();
            for entry in fs::read_dir(&path).map_err(|_| FILE_ERROR)?.flatten() {
                let Some(file) = entry.file_name().to_str().map(str::to_owned) else {
                    continue;
                };
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                items.push((!kind.is_dir(), file, entry.path(), kind.is_file()));
            }
            items.sort_unstable();
            let count = items.len();
            let offset = req["offset"].as_u64().unwrap_or(0) as usize;
            let rows=items.into_iter().skip(offset).take(250).map(|(not_dir,name,path,file)|json!({"name":name,"path":path,"dir":!not_dir,"file":file})).collect::<Vec<_>>();
            Ok(
                json!({"path":path,"parent":path.parent(),"entries":rows,"count":count,"offset":offset}),
            )
        }
        Some("read") => {
            let bytes = read(&path)?;
            let text = std::str::from_utf8(&bytes)
                .ok()
                .filter(|s| !s.contains('\0'));
            Ok(
                json!({"path":path,"text":text,"data":if text.is_none(){Some(STANDARD.encode(&bytes))}else{None},"version":hash(&bytes)}),
            )
        }
        Some("mkdir") => {
            let dir = child(&path, name)?;
            fs::create_dir(&dir)
                .map_err(|_| "Could not create folder. Check permissions and existing names.")?;
            Ok(json!({"path":dir}))
        }
        Some("save" | "create") => {
            let _lock = WRITES.lock().map_err(|_| FILE_ERROR)?;
            let new = req["action"] == "create";
            let target = if new { child(&path, name)? } else { path };
            let bytes = if let Some(s) = req["text"].as_str() {
                s.as_bytes().to_vec()
            } else {
                STANDARD
                    .decode(req["data"].as_str().ok_or(FILE_ERROR)?)
                    .map_err(|_| FILE_ERROR)?
            };
            if bytes.len() > LIMIT {
                return Err("Files are limited to 4 MiB.");
            }
            let mut tmp = tempfile::NamedTempFile::new_in(target.parent().ok_or(FILE_ERROR)?)
                .map_err(|_| FILE_ERROR)?;
            tmp.write_all(&bytes)
                .and_then(|_| tmp.as_file().sync_all())
                .map_err(|_| FILE_ERROR)?;
            if new {
                tmp.persist_noclobber(&target)
                    .map_err(|_| "Could not create file. Check permissions and existing names.")?;
            } else {
                let old = read(&target)?;
                if req["version"] != hash(&old) {
                    return Err(STALE);
                }
                let permissions = fs::metadata(&target).map_err(|_| FILE_ERROR)?.permissions();
                if permissions.readonly()
                    || fs::OpenOptions::new().write(true).open(&target).is_err()
                {
                    return Err(FILE_ERROR);
                }
                tmp.as_file()
                    .set_permissions(permissions)
                    .map_err(|_| FILE_ERROR)?;
                tmp.persist(&target).map_err(|_| FILE_ERROR)?;
            }
            Ok(json!({"path":target,"version":hash(&bytes)}))
        }
        _ => Err("Unsupported file operation."),
    }
}
fn hash(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}
fn valid(hash: &str, access: &Access) -> bool {
    access.scope == "owner" && owner_enabled() && current(hash).as_ref() == Some(access)
}
async fn address(req: &Value) -> Result<String> {
    let name = req["name"].as_str().ok_or("Select a session.")?;
    let id = local::address(name)
        .await
        .map_err(|_| "Session unavailable.")?;
    if req["id"] != id {
        return Err("Session changed. Select it again.");
    }
    Ok(id)
}

async fn execute(req: Value, hash: &str, a: &Access) -> Result<Value> {
    let action = req["action"].as_str().unwrap_or_default();
    if !matches!(
        action,
        "list" | "read" | "mkdir" | "create" | "save" | "launch" | "stop"
    ) {
        return Err("Unknown request.");
    }
    if action != "list" && action != "read" && req["confirm"] != true {
        return Err("Confirm this action first.");
    }
    if !valid(hash, a) || !log(&a.id, &format!("Owner {action}")) {
        return Err("Access unavailable.");
    }
    match action {
        "launch" => {
            let kind = req["kind"]
                .as_str()
                .filter(|k| matches!(*k, "codex" | "claude" | "shell" | "openrouter"))
                .ok_or("Choose a supported agent.")?;
            let path = directory(req["path"].as_str().unwrap_or_default())?;
            let prompt = req["prompt"].as_str().unwrap_or_default().trim();
            if prompt.len() > 4000
                || prompt.contains('\0')
                || (kind != "shell" && prompt.is_empty())
                || (kind == "shell" && !prompt.is_empty())
            {
                return Err("Enter an agent task of up to 4,000 bytes.");
            }
            let router = if kind == "openrouter" {
                Some(
                    local::router_model(req["model"].as_str().unwrap_or_default())
                        .ok_or("Use an OpenRouter provider/model ID.")?,
                )
            } else {
                None
            };
            let title = req["title"].as_str().unwrap_or("").trim();
            if title.chars().any(char::is_control) || title.len() > 160 {
                return Err("Use a short task name.");
            }
            let name = format!("pikka-{kind}-{:016x}", rand::random::<u64>());
            let cwd = if req["isolate"] == true && kind != "shell" {
                let home = std::env::home_dir().ok_or("Home unavailable.")?;
                worktrees::create(&path, &home, &name)
                    .await
                    .map_err(|_| "Select a Git repository with a commit or disable isolation.")?
            } else {
                path.to_str().ok_or(FILE_ERROR)?.to_owned()
            };
            if !valid(hash, a) {
                return Err("Access revoked.");
            }
            let message = format!("Task: {prompt}");
            local::start_cli(
                kind,
                &name,
                &cwd,
                if kind == "shell" {
                    None
                } else {
                    Some((
                        if title.is_empty() {
                            "Remote task"
                        } else {
                            title
                        },
                        &message,
                    ))
                },
                false,
                router.as_deref(),
            )
            .await
            .map_err(|_| "Could not launch. Check hc and the selected CLI.")?;
            Ok(json!({"name":name,"cwd":cwd}))
        }
        "stop" => {
            let id = address(&req).await?;
            if !valid(hash, a) {
                return Err("Access revoked.");
            }
            let out = timeout(
                Duration::from_secs(10),
                crate::command("hc").args(["kill", "--json", &id]).output(),
            )
            .await;
            if !matches!(out,Ok(Ok(output)) if output.status.success()) {
                return Err("Could not stop the session.");
            }
            Ok(json!({}))
        }
        _ => tokio::task::spawn_blocking(move || files(&req))
            .await
            .map_err(|_| FILE_ERROR)?,
    }
}

async fn connection(mut socket: WebSocket) {
    let Ok(Some(Ok(Message::Text(token)))) = timeout(Duration::from_secs(8), socket.recv()).await
    else {
        return;
    };
    if token.len() != 64 {
        return;
    }
    let hash = digest(&token);
    drop(token);
    let Some(a) = current(&hash).filter(|a| a.scope == "owner" && owner_enabled()) else {
        log("unknown", "Denied owner access");
        return;
    };
    let Ok(Some(Ok(Message::Text(body)))) = timeout(Duration::from_secs(10), socket.recv()).await
    else {
        return;
    };
    let Ok(req) = serde_json::from_str::<Value>(&body) else {
        return;
    };
    if req["action"] == "attach" {
        let Ok(id) = address(&req).await else { return };
        if !valid(&hash, &a) || !log(&a.id, "Attached terminal") {
            return;
        }
        tokio::select! {
        _=terminal::attach(&mut socket,&id)=>{},
        _=async{loop{sleep(Duration::from_secs(1)).await;if !valid(&hash,&a){break}}}=>{}
        }
        log(&a.id, "Detached terminal");
        return;
    }
    let res = execute(req, &hash, &a).await;
    if !valid(&hash, &a) {
        return;
    }
    let reply = match res {
        Ok(value) => json!({"value":value}),
        Err(error) => json!({"error":error}),
    };
    send(&mut socket, reply).await;
}
pub(super) async fn upgrade(ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(8 * 1024 * 1024).on_upgrade(connection)
}

#[test]
fn versioned_writes_and_new_files_are_guarded() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("hello.txt");
    let req = json!({"action":"create","path":root.path(),"name":"hello.txt","text":"hello"});
    let created = files(&req).unwrap();
    assert!(files(&req).is_err());
    let update = json!({"action":"save","path":path,"version":created["version"],"text":"edited"});
    files(&update).unwrap();
    assert!(files(&update).is_err());
    assert_eq!(read(&path).unwrap(), b"edited");
    assert!(files(&json!({"action":"mkdir","path":root.path(),"name":"../oops"})).is_err());
    assert!(absolute("relative/path").is_err());
}

#[test]
fn owner_sessions_only_include_addressable_live_pikka_terminals() {
    let rows = sessions(&[
        json!({"name":"pikka-demo","address":"t01","state":"live"}),
        json!({"name":"pikka-done","address":"t02","state":"ended"}),
        json!({"name":"other","address":"t03","state":"live"}),
        json!({"name":"pikka-invalid","address":"--all","state":"live"}),
    ]);
    assert_eq!(
        rows,
        json!([{"name":"pikka-demo","id":"t01","cwd":"","agent":""}])
    );
}

#[test]
fn binary_transfer_and_directory_pagination() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path();
    let created =
        files(&json!({"action":"create","path":dir,"name":"test.bin","data":"AP8F"})).unwrap();
    let doc = files(&json!({"action":"read","path":created["path"]})).unwrap();
    assert_eq!(doc["data"], "AP8F");
    assert!(doc["text"].is_null());
    files(&json!({"action":"mkdir","path":dir,"name":"z"})).unwrap();
    let page = files(&json!({"action":"list","path":dir,"offset":1})).unwrap();
    assert_eq!(page["count"], 2);
    assert_eq!(page["entries"][0]["name"], "test.bin");
}
