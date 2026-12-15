//! A phone can request a text answer from Codex. No terminal attachment,
//! client-selected executable, path, model flags or file endpoints.
use super::{Access, current, log, new_key, send, store};
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::{process::Stdio, sync::Mutex, time::Duration};
use tokio::{
    io::AsyncWriteExt,
    time::{sleep, timeout},
};

pub(super) fn enabled() -> bool {
    std::env::var("PIKKA_AGENT").as_deref() == Ok("1")
}
const LIMIT: i64 = 8;
struct Run {
    device: String,
    id: String,
    task: String,
    reply: Option<Result<String, &'static str>>,
    expires: i64,
}
static JOBS: Mutex<Vec<Run>> = Mutex::new(Vec::new());

fn parse(req: &Value) -> Option<&str> {
    if req["action"] != "ask" || req["confirm"] != true || req.as_object()?.len() != 3 {
        return None;
    }
    let prompt = req["prompt"].as_str()?.trim();
    (!prompt.is_empty() && prompt.len() <= 4000 && !prompt.contains('\0')).then_some(prompt)
}

fn frame(device: &str, machine: &str) -> Value {
    let mut jobs = JOBS.lock().unwrap();
    jobs.retain(|j| j.expires > super::now());
    let agents=jobs.iter().rev().filter(|j|j.device==device).map(|j|{
        let (state,text)=match &j.reply {None=>("working",""),Some(Ok(t))=>("done",t.as_str()),Some(Err(t))=>("error",*t)};
        json!({"id":j.id,"app":"Codex","task":j.task,"state":state,"live":j.reply.is_none(),"progress":null,"reply":text})
    }).collect::<Vec<_>>();
    json!({"scope":"agent","machine":machine,"platform":std::env::consts::OS,"agents":agents,"screen":null})
}

pub(super) async fn run(prompt: &str) -> Result<String, &'static str> {
    let fail = "Codex could not complete the task. Check host login and usage limits.";
    let dir = tempfile::tempdir().map_err(|_| fail)?;
    let result = dir.path().join("answer.txt");
    let mut child = crate::command("codex")
        .current_dir(dir.path())
        .args([
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--sandbox",
            "read-only",
            "--disable",
            "shell_tool",
            "--disable",
            "apps",
            "--disable",
            "plugins",
            "--disable",
            "browser_use",
            "--disable",
            "computer_use",
            "--disable",
            "multi_agent",
            "-c",
            "web_search=\"disabled\"",
            "--skip-git-repo-check",
            "--output-last-message",
        ])
        .arg(&result)
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Install Codex CLI on this host.")?;
    child
        .stdin
        .take()
        .ok_or(fail)?
        .write_all(prompt.as_bytes())
        .await
        .map_err(|_| fail)?;
    if !child.wait().await.map_err(|_| fail)?.success() {
        return Err(fail);
    }
    let meta = result.symlink_metadata().map_err(|_| fail)?;
    if !meta.is_file() || meta.len() > 128 * 1024 {
        return Err("No displayable response.");
    }
    std::fs::read_to_string(result).map_err(|_| fail)
}

fn start(a: &Access, hash: &str, prompt: &str) -> Result<(), &'static str> {
    let denied = "Could not authorize task.";
    let id = new_key()[..10].to_string();
    let device = a.id.clone();
    let mut jobs = JOBS.lock().map_err(|_| denied)?;
    if jobs
        .iter()
        .filter(|j| j.device == device && j.reply.is_none())
        .count()
        >= 2
    {
        return Err("Wait for one of the two running agents to finish.");
    }
    let mut db = store().map_err(|_| denied)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|_| denied)?;
    let expires: i64 = tx
        .query_row(
            "SELECT expires FROM grants WHERE id=? AND token=? AND scope='agent' AND expires>?",
            rusqlite::params![device, hash, super::now()],
            |r| r.get(0),
        )
        .map_err(|_| denied)?;
    let count: i64 = tx
        .query_row(
            "SELECT count(*) FROM audit WHERE device=? AND event='Requested Codex answer'",
            [&device],
            |r| r.get(0),
        )
        .map_err(|_| denied)?;
    if count >= LIMIT {
        return Err("This code has used all eight launches.");
    }
    super::audit(&tx, &device, "Requested Codex answer").map_err(|_| denied)?;
    tx.commit().map_err(|_| denied)?;
    jobs.push(Run {
        device: device.clone(),
        id: id.clone(),
        task: prompt.to_owned(),
        reply: None,
        expires,
    });
    let hash = hash.to_owned();
    let prompt = prompt.to_owned();
    tokio::spawn(async move {
        let answer = tokio::select! {
            output=timeout(Duration::from_secs(180),run(&prompt))=>output.unwrap_or(Err("Timed out after three minutes.")),
            _=async{while current(&hash).is_some(){sleep(Duration::from_secs(1)).await}}=>Err("Code revoked.")
        };
        log(
            &device,
            if answer.is_ok() {
                "Codex answered"
            } else {
                "Codex stopped"
            },
        );
        if let Some(j) = JOBS
            .lock()
            .unwrap()
            .iter_mut()
            .find(|j| j.id == id && j.device == device)
        {
            j.reply = Some(answer);
        }
    });
    Ok(())
}

pub(super) async fn serve(ws: &mut WebSocket, hash: &str, a: &Access, machine: String) {
    let mut previous = Value::Null;
    while enabled() && current(hash).as_ref() == Some(a) {
        let next = frame(&a.id, &machine);
        if next != previous {
            if !send(ws, next.clone()).await {
                break;
            }
            previous = next;
        }
        tokio::select! {
            _=sleep(Duration::from_secs(1))=>{},
            msg=ws.recv()=>{
                let Some(Ok(Message::Text(body)))=msg else{break};
                let Ok(req)=serde_json::from_str::<Value>(&body) else{break};
                let Some(prompt)=parse(&req) else{break};
                let notice=match start(a,hash,prompt){Ok(())=>"Agent started",Err(e)=>e};
                if !send(ws,json!({"notice":notice})).await{break}
            }
        }
    }
}

#[test]
fn agent_only_accepts_confirmed_text() {
    let mut req = json!({"action":"ask","confirm":true,"prompt":" hello "});
    assert_eq!(parse(&req), Some("hello"));
    req["path"] = json!("/");
    assert!(parse(&req).is_none());
    for action in ["attach", "send", "launch", "read", "stop", "save"] {
        assert!(parse(&json!({"action":action,"prompt":"x","confirm":true})).is_none());
    }
    assert!(parse(&json!({"action":"ask","prompt":"x","confirm":false})).is_none());
}
