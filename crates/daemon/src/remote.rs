//! Local administration and a separate, opt-in, loopback-only sharing service.
use crate::{monitor, new_key, repositories::data_dir};
use axum::{
    Extension, Json, Router,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::time::timeout;
use tower_http::services::{ServeDir, ServeFile};
mod agent;
mod owner;
mod project;

fn owner_enabled() -> bool {
    std::env::var("PIKKA_OWNER").as_deref() == Ok("1")
}

// Local management for headless hosts. No remote route can mint a code.
pub fn device_cli(args: &[String]) -> io::Result<()> {
    let mut db = store()?;
    match args {
        [op, label]
            if op == "grant-project"
                && !label.is_empty()
                && label.len() <= 80
                && !label.chars().any(char::is_control) =>
        {
            let path = project::folder().ok_or_else(|| {
                io::Error::other("Set PIKKA_PROJECT to a folder name under ~/PikkaProjects.")
            })?;
            let token = grant(&mut db, label, "project", &path.to_string_lossy())
                .map_err(io::Error::other)?;
            println!("Private project code for {label} (8 hours):\n{token}");
        }
        [op, label]
            if op == "grant-agent"
                && agent::enabled()
                && !label.trim().is_empty()
                && label.len() <= 80
                && !label.chars().any(char::is_control) =>
        {
            let token = grant(&mut db, label, "agent", "").map_err(io::Error::other)?;
            println!("Private agent-only code for {label} (8 hours):\n{token}");
        }
        [op, label]
            if op == "grant-owner"
                && owner_enabled()
                && !label.trim().is_empty()
                && label.len() <= 80
                && !label.chars().any(char::is_control) =>
        {
            let token = grant(&mut db, label, "owner", "").map_err(io::Error::other)?;
            println!("Private owner code for {label} (8 hours, full account access):\n{token}");
        }
        [op] if op == "list" => println!(
            "{}",
            serde_json::to_string_pretty(&list(&db, None).map_err(io::Error::other)?)?
        ),
        [op, id] if op == "revoke" => revoke(&mut db, id).map_err(io::Error::other)?,
        _ => {
            return Err(io::Error::other(
                "Use PIKKA_AGENT=1 with devices grant-agent <label>, devices list, devices revoke <id>, or with PIKKA_OWNER=1 use devices grant-owner <label>.",
            ));
        }
    }
    Ok(())
}

#[derive(Clone, Default)]
pub struct Network {
    port: Option<u16>,
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
fn digest(token: &str) -> String {
    format!("{:x}", Sha256::digest(token.as_bytes()))
}
fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS machine(n INTEGER PRIMARY KEY,id TEXT);
 CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,label TEXT,token TEXT UNIQUE,scope TEXT,session TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS audit(at INTEGER,device TEXT,event TEXT);")?;
    db.execute("INSERT OR IGNORE INTO machine VALUES(1,?)", [new_key()])?;
    Ok(())
}
fn store() -> io::Result<Connection> {
    let db = Connection::open(data_dir()?.join("devices.sqlite3")).map_err(io::Error::other)?;
    init(&db).map_err(io::Error::other)?;
    Ok(db)
}
fn audit(db: &Connection, id: &str, event: &str) -> rusqlite::Result<()> {
    db.execute("INSERT INTO audit VALUES(?,?,?)", params![now(), id, event])?;
    Ok(())
}
fn identity(db: &Connection) -> rusqlite::Result<String> {
    db.query_row("SELECT id FROM machine WHERE n=1", [], |r| r.get(0))
}
fn list(db: &Connection, port: Option<u16>) -> rusqlite::Result<Value> {
    let devices=db.prepare("SELECT id,label,scope,session,expires FROM grants WHERE expires>? ORDER BY expires DESC")?.query_map([now()],|r|Ok(json!({"id":r.get::<_,String>(0)?,"label":r.get::<_,String>(1)?,"scope":r.get::<_,String>(2)?,"session":r.get::<_,String>(3)?,"expires":r.get::<_,i64>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let log=db.prepare("SELECT at,device,event FROM audit ORDER BY rowid DESC LIMIT 60")?.query_map([],|r|Ok(json!({"at":r.get::<_,i64>(0)?,"device":r.get::<_,String>(1)?,"event":r.get::<_,String>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(
        json!({"machine":identity(db)?,"port":port,"devices":devices,"log":log,"ownerEnabled":port.is_some()&&owner_enabled()}),
    )
}
fn grant(db: &mut Connection, label: &str, scope: &str, session: &str) -> rusqlite::Result<String> {
    let id = new_key();
    let token = format!("{}{}", new_key(), new_key());
    let tx = db.transaction()?;
    tx.execute(
        "INSERT INTO grants VALUES(?,?,?,?,?,?)",
        params![id, label, digest(&token), scope, session, now() + 28800],
    )?;
    audit(&tx, &id, &format!("Granted {scope}"))?;
    tx.commit()?;
    Ok(token)
}
fn revoke(db: &mut Connection, id: &str) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    if tx.execute("DELETE FROM grants WHERE id=?", [id])? != 1 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    audit(&tx, id, "Revoked")?;
    tx.commit()
}
// Only offer names from the local user's authenticated tailnet. Never probe
// addresses or send a device credential until the user picks a destination.
fn candidates(status: &Value) -> Vec<String> {
    let mut hosts = Vec::new();
    if let Some(peers) = status["Peer"].as_object() {
        for peer in peers.values() {
            let host = peer["DNSName"]
                .as_str()
                .unwrap_or_default()
                .trim_end_matches('.');
            if peer["Online"] == true
                && host.ends_with(".ts.net")
                && host
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-'))
            {
                hosts.push(format!("https://{host}"));
            }
        }
    }
    hosts.sort();
    hosts.dedup();
    hosts
}
async fn discover() -> Vec<String> {
    let Ok(Ok(result)) = timeout(
        Duration::from_secs(4),
        crate::command("tailscale")
            .args(["status", "--json"])
            .output(),
    )
    .await
    else {
        return Vec::new();
    };
    if !result.status.success() {
        return Vec::new();
    }
    candidates(&serde_json::from_slice(&result.stdout).unwrap_or_default())
}
pub async fn admin(
    State(key): State<String>,
    Extension(network): Extension<Network>,
    headers: HeaderMap,
    Json(req): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    if !crate::allowed(&headers)
        || headers.get("authorization").and_then(|v| v.to_str().ok())
            != Some(&format!("Bearer {key}"))
    {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let bad = StatusCode::BAD_REQUEST;
    if req["action"] == "discover" {
        return Ok(Json(json!({"peers":discover().await})));
    }
    let fail = StatusCode::INTERNAL_SERVER_ERROR;
    let mut token = None;
    let mut db = store().map_err(|_| fail)?;
    match req["action"].as_str() {
        Some("list") => {}
        Some("revoke") => revoke(&mut db, req["id"].as_str().ok_or(bad)?).map_err(|_| bad)?,
        Some("grant") if network.port.is_some() => {
            let label = req["label"].as_str().unwrap_or("").trim();
            if label.is_empty() || label.len() > 80 || label.chars().any(char::is_control) {
                return Err(bad);
            }
            let scope = req["scope"].as_str().ok_or(bad)?;
            let session = match scope {
                "owner" if owner_enabled() && req["confirmOwner"] == true => String::new(),
                "activity" => String::new(),
                "screen" | "input" => {
                    let name = req["session"].as_str().ok_or(bad)?;
                    let agents = monitor::activity(&monitor::terminals().await.map_err(|_| fail)?);
                    let agent = agents
                        .iter()
                        .find(|a| {
                            a["name"] == name && a["live"] == true && a["id"] == req["terminal"]
                        })
                        .ok_or(bad)?;
                    binding(agent)
                }
                _ => return Err(bad),
            };
            token = Some(grant(&mut db, label, scope, &session).map_err(|_| fail)?);
        }
        _ => return Err(bad),
    }
    let mut result = list(&db, network.port).map_err(|_| fail)?;
    result["token"] = json!(token);
    Ok(Json(result))
}

#[derive(Debug, PartialEq)]
struct Access {
    id: String,
    scope: String,
    session: String,
}
fn access(db: &Connection, hash: &str) -> rusqlite::Result<Access> {
    db.query_row(
        "SELECT id,scope,session FROM grants WHERE token=? AND expires>?",
        params![hash, now()],
        |r| {
            Ok(Access {
                id: r.get(0)?,
                scope: r.get(1)?,
                session: r.get(2)?,
            })
        },
    )
}
fn current(hash: &str) -> Option<Access> {
    access(&store().ok()?, hash).ok()
}
fn log(id: &str, event: &str) -> bool {
    store().is_ok_and(|db| audit(&db, id, event).is_ok())
}
fn binding(agent: &Value) -> String {
    format!(
        "{}/{}/{}",
        agent["name"].as_str().unwrap_or_default(),
        agent["id"].as_str().unwrap_or_default(),
        agent["started"]
    )
}
fn permits(a: &Access, name: &str, input: bool) -> bool {
    !name.is_empty() && name == a.session && (a.scope == "input" || (!input && a.scope == "screen"))
}
async fn screen(id: &str) -> Option<String> {
    let result = timeout(
        Duration::from_secs(4),
        crate::command("hc")
            .args(["read", "--json", "--lines", "0", id])
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !result.status.success() {
        return None;
    }
    let v: Value = serde_json::from_slice(&result.stdout).ok()?;
    Some(v["text"].as_str()?.chars().take(64000).collect())
}
async fn send(ws: &mut WebSocket, v: Value) -> bool {
    matches!(
        timeout(
            Duration::from_secs(5),
            ws.send(Message::Text(v.to_string().into()))
        )
        .await,
        Ok(Ok(()))
    )
}
async fn serve(mut ws: WebSocket, mut changes: tokio::sync::watch::Receiver<&'static str>) {
    let hash = match timeout(Duration::from_secs(8), ws.recv()).await {
        Ok(Some(Ok(Message::Text(token)))) if token.len() == 64 => digest(&token),
        _ => return,
    };
    let Some(a) = current(&hash) else {
        let _ = log("unknown", "Rejected credential");
        return;
    };
    if a.scope == "owner" && !owner_enabled() {
        return;
    }
    let Some(machine) = store().ok().and_then(|db| identity(&db).ok()) else {
        return;
    };
    if !log(&a.id, "Connected") {
        return;
    }
    if a.scope == "project" {
        project::serve(&mut ws, &hash, &a, machine).await;
        log(&a.id, "Disconnected");
        return;
    }
    if a.scope == "agent" {
        agent::serve(&mut ws, &hash, &a, machine).await;
        log(&a.id, "Disconnected");
        return;
    }
    let mut watch = false;
    let mut previous = Value::Null;
    let mut target = None;
    loop {
        if current(&hash).as_ref() != Some(&a) {
            break;
        }
        let (items, offline) = match monitor::terminals().await {
            Ok(items) => (items, false),
            Err(_) if a.scope == "owner" => (Vec::new(), true),
            Err(_) => break,
        };
        let mut agents = monitor::activity(&items);
        agents.retain(|x| {
            a.scope == "owner"
                || (x["live"] == true && (a.scope == "activity" || binding(x) == a.session))
        });
        let rows:Vec<_>=agents.iter().map(|x|json!({"id":x["id"],"app":x["app"],"model":x["model"],"live":x["live"],"state":x["state"],"task":x["task"],"progress":x["progress"]})).collect();
        let active = agents.first().and_then(|x| x["id"].as_str());
        if !matches!(a.scope.as_str(), "activity" | "owner") {
            if target.is_none() {
                target = active.map(str::to_owned)
            }
            if active != target.as_deref() || active.is_none() {
                break;
            }
        }
        let text = if watch && permits(&a, &a.session, false) {
            screen(active.unwrap()).await
        } else {
            None
        };
        let mut data = json!({"machine":machine,"scope":a.scope,"agents":rows,"screen":text});
        if a.scope == "owner" {
            data["offline"] = json!(offline);
            data["sessions"] = owner::sessions(&items);
            data["platform"] = json!(std::env::consts::OS);
            data["home"] = json!(std::env::home_dir());
        }
        if current(&hash).as_ref() != Some(&a) {
            break;
        }
        if data != previous {
            if !send(&mut ws, data.clone()).await {
                break;
            }
            previous = data;
        }
        tokio::select! {
        _=tokio::time::sleep(Duration::from_secs(2))=>{},
        changed=changes.changed()=>{if changed.is_err(){break}},
        incoming=ws.recv()=>{
        let Some(Ok(Message::Text(msg)))=incoming else{break};
        let Ok(req)=serde_json::from_str::<Value>(&msg) else{break};
        match req["action"].as_str(){
        Some("watch") if permits(&a,&a.session,false)=>{
        watch=req["enabled"]==true;
        if !log(&a.id,if watch{"Watching screen"}else{"Stopped watching"}){break}
        },
        Some("send") if watch&&permits(&a,&a.session,true)=>{
        let text=req["text"].as_str().unwrap_or_default();
        if text.trim().is_empty()||text.len()>1500||text.chars().any(char::is_control)||req["confirm"]!=true{break}
        let Some(id)=active else{break};
        if crate::sessions::address(agents[0]["name"].as_str().unwrap_or_default()).await.ok().as_deref()!=Some(id)||current(&hash).as_ref()!=Some(&a)||!log(&a.id,"Input requested"){break}
        let ok=matches!(timeout(Duration::from_secs(5),crate::command("hc").args(["send","--json","--if","idle","--",id,text]).output()).await,Ok(Ok(out)) if out.status.success());
        let status=if ok{"Sent"}else{"Input not confirmed. Check the terminal before retrying."};
        log(&a.id,status);
        if !send(&mut ws,json!({"notice":status})).await{break}
        },
        _=>{log(&a.id,"Denied action");break}
        }
        }}
    }
    log(&a.id, "Disconnected");
}
async fn upgrade(
    State(rx): State<tokio::sync::watch::Receiver<&'static str>>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.max_message_size(8192)
        .on_upgrade(move |socket| serve(socket, rx))
        .into_response()
}
pub async fn start() -> io::Result<Network> {
    let Ok(value) = std::env::var("PIKKA_SHARE_PORT") else {
        return Ok(Network::default());
    };
    let port = value.parse::<u16>().map_err(io::Error::other)?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let port = listener.local_addr()?.port();
    store()?;
    let (tx, rx) = tokio::sync::watch::channel("offline");
    tokio::spawn(async move {
        loop {
            let _ = monitor::follow(&tx).await;
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
    });
    let out = std::env::var_os("PIKKA_WEB_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/web/out"));
    let router = Router::new()
        .route("/v1/stream", get(upgrade))
        .route("/v1/owner", get(owner::upgrade))
        .route_service("/", ServeFile::new(out.join("remote/index.html")))
        .nest_service("/remote", ServeDir::new(out.join("remote")))
        .nest_service("/_next/static", ServeDir::new(out.join("_next/static")))
        .with_state(rx);
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok(Network { port: Some(port) })
}
#[test]
fn discovery_only_lists_online_tailnet_names() {
    let status = json!({"Peer":{"a":{"Online":true,"DNSName":"host.example.ts.net."},"b":{"Online":false,"DNSName":"other.example.ts.net."},"c":{"Online":true,"DNSName":"host.example.org."}}});
    assert_eq!(candidates(&status), ["https://host.example.ts.net"]);
}
#[test]
fn grants_are_scoped_and_revocable() {
    let mut db = Connection::open_in_memory().unwrap();
    init(&db).unwrap();
    let id = identity(&db).unwrap();
    let token = grant(&mut db, "phone", "screen", "pikka-a").unwrap();
    let hash = digest(&token);
    let a = access(&db, &hash).unwrap();
    assert!(permits(&a, "pikka-a", false));
    assert!(!permits(&a, "pikka-b", false));
    assert!(!permits(&a, "pikka-a", true));
    assert!(!list(&db, None).unwrap().to_string().contains(&token));
    revoke(&mut db, &a.id).unwrap();
    assert!(access(&db, &hash).is_err());
    init(&db).unwrap();
    assert_eq!(identity(&db).unwrap(), id);
    let input = grant(&mut db, "laptop", "input", "pikka-b").unwrap();
    let a = access(&db, &digest(&input)).unwrap();
    assert!(permits(&a, "pikka-b", true));
    db.execute("UPDATE grants SET expires=0", []).unwrap();
    assert!(access(&db, &digest(&input)).is_err());
}
