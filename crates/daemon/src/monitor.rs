use serde_json::{Value, json};
use std::{
    io::{self, Error},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    time::timeout,
};

// Only invalidate the authenticated session snapshot. Raw hc messages can
// include command lines and unrelated metadata and must stay in the daemon.
fn signal(event: &Value) -> Option<&'static str> {
    if event["id"] == 2 && event["result"]["terminals"].is_array() {
        return Some("ready");
    }
    match event["method"].as_str()? {
        "heartbeat" => Some("heartbeat"),
        "missed" => Some("refresh"),
        "event" => match event["params"]["type"].as_str()? {
            "size" | "foreground" | "doc" => None,
            _ => Some("refresh"),
        },
        _ => None,
    }
}

pub async fn follow(events: &tokio::sync::watch::Sender<&'static str>) -> io::Result<()> {
    let mut child = crate::command("hc")
        .arg("connect")
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let input = child.stdin.as_mut().unwrap();
    input.write_all(concat!(
        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"hello\",\"params\":{}}\n",
        "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"events.subscribe\",\"params\":{\"labels\":{\"app\":\"pikka\"}}}\n"
    ).as_bytes()).await?;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    loop {
        let Some(line) = timeout(Duration::from_secs(40), lines.next_line()).await?? else {
            return Ok(());
        };
        let event: Value = serde_json::from_str(&line)?;
        if !event["error"].is_null() {
            return Err(Error::other("hc subscription rejected"));
        }
        if let Some(msg) = signal(&event) {
            events.send_replace(msg);
        }
    }
}

#[test]
fn only_forwards_change_signals() {
    assert_eq!(
        signal(&json!({"method":"event","params":{"type":"labels","data":{"private":"hidden"}}})),
        Some("refresh")
    );
    assert_eq!(
        signal(&json!({"method":"event","params":{"type":"size"}})),
        None
    );
    assert_eq!(signal(&json!({"method":"missed"})), Some("refresh"));
    assert_eq!(signal(&json!({"method":"heartbeat"})), Some("heartbeat"));
}

// The CLI table omits timestamps and task records. Request a single structured
// snapshot including finished sessions, without attaching or reading screens.
pub async fn terminals() -> io::Result<Vec<Value>> {
    timeout(Duration::from_secs(10), async {
        let mut child=crate::command("hc").arg("connect").kill_on_drop(true)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
        let mut input=child.stdin.take().unwrap();
        input.write_all(concat!(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"hello\",\"params\":{}}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"terminal.list\",\"params\":{\"all\":true,\"labels\":{\"app\":\"pikka\"}}}\n"
        ).as_bytes()).await?;
        drop(input);
        let out=child.wait_with_output().await?;
        for line in out.stdout.split(|c| *c==b'\n').filter(|l|!l.is_empty()) {
            let mut reply:Value=serde_json::from_slice(line)?;
            if reply["id"]==2 && let Value::Array(rows)=reply["result"]["terminals"].take() {
                return Ok(rows);
            }
        }
        Err(Error::other("hc did not return terminal facts"))
    }).await?
}

// Hooks only publish fixed labels to the launching terminal. No prompt, tool
// arguments or transcript data are forwarded, and hook failures never block work.
pub fn claude_settings(name: &str, scoped: bool) -> String {
    let guard = if scoped {
        format!(r#"[ "$HC_TERMINAL_ID" = "{name}" ] && "#)
    } else {
        String::new()
    };
    let hook = |state: &str, matcher: &str| {
        json!({
            "matcher":matcher,"hooks":[{"type":"command","timeout":3,
            "command":format!("{guard}hc label {name} pikka_state={state} pikka_at=$(date +%s) >/dev/null 2>&1 || true")}]
        })
    };
    json!({"hooks":{
        "UserPromptSubmit":[hook("working","")],
        "PermissionRequest":[hook("permission","")],
        "PreToolUse":[hook("question","AskUserQuestion")],
        "Notification":[hook("question","elicitation_dialog|agent_needs_input")],
        "PostToolUse":[hook("working","")],
        "PostToolUseFailure":[hook("working","")],
        "Stop":[hook("done","")]
    }})
    .to_string()
}

fn brief(v: &Value) -> String {
    v.as_str()
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(180)
        .collect()
}

fn record((id, v): (&String, &Value)) -> Value {
    let title = if id == "startup/trust" {
        "Workspace trust".to_owned()
    } else {
        brief(&v["title"])
    };
    json!({"title":title,"message":brief(&v["msg"]),"state":brief(&v["state"]),
        "progress":v["progress"].as_u64().filter(|n| *n<=100),"kind":brief(&v["kind"])})
}

fn agent(item: &Value) -> Option<Value> {
    let name = item["name"].as_str()?;
    let id = item["address"].as_str()?;
    if item["labels"]["app"] != "pikka"
        || !id.starts_with('t')
        || !id.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return None;
    }
    let app = if name.starts_with("pikka-claude-") {
        "Claude Code"
    } else if name.starts_with("pikka-codex-") {
        "Codex"
    } else if name.starts_with("pikka-openrouter-") {
        "OpenRouter"
    } else {
        return None;
    };
    let live = item["state"] == "live";
    let native = &item["status"];
    let hook = item["labels"]["pikka_state"].as_str().unwrap_or_default();
    let mut tasks: Vec<_> = item["records"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.iter())
        .map(record)
        .collect();
    tasks.sort_by_key(|v| match v["state"].as_str() {
        Some("blocked") => 0,
        Some("working") => 1,
        _ => 2,
    });
    let waiting = tasks.first().filter(|v| v["state"] == "blocked");
    let mut kind = brief(&native["kind"]);
    let state = if !live {
        match item["reason"].as_str() {
            Some("exited") if item["exit_code"] == 0 => "exited",
            Some("exited" | "signaled" | "holder_lost") => "error",
            _ => "stopped",
        }
    } else if let Some(task) = waiting {
        kind = brief(&task["kind"]);
        "blocked"
    } else if tasks.first().is_some_and(|v| v["state"] == "working")
        && native["state"] != "blocked"
        && native["state"] != "error"
    {
        "working"
    } else if let Some(state @ ("working" | "blocked" | "done" | "error" | "idle")) =
        native["state"].as_str()
    {
        state
    } else {
        match hook {
            "permission" | "question" => {
                kind = hook.into();
                "blocked"
            }
            "working" | "done" => hook,
            _ => "live",
        }
    };
    let changed = if live {
        item["status_ms"].as_u64().or_else(|| {
            item["labels"]["pikka_at"]
                .as_str()?
                .parse::<u64>()
                .ok()?
                .checked_mul(1000)
        })
    } else {
        item["finished_ms"].as_u64()
    };
    let mut task = brief(&item["labels"]["pikka_task"]);
    if task.is_empty() {
        task = brief(&native["title"]);
    }
    if task.is_empty() {
        task = brief(&item["title"]);
        if task.eq_ignore_ascii_case("claude") || task.eq_ignore_ascii_case("codex") {
            task.clear();
        }
    }
    Some(json!({
        "id":id,"name":name,"app":app,"model":brief(&item["labels"]["pikka_model"]),"state":state,"live":live,
        "kind":kind,"task":task,"message":brief(&native["msg"]),
        "progress":native["progress"].as_u64().filter(|n| *n<=100),
        "turn":item["turn"],"started":item["created_ms"],"changed":changed,
        "exitCode":item["exit_code"],"reason":item["reason"],"tasks":tasks
    }))
}

pub fn activity(items: &[Value]) -> Vec<Value> {
    let (mut live, mut finished): (Vec<_>, Vec<_>) = items
        .iter()
        .filter_map(agent)
        .partition(|a| a["live"] == true);
    finished.sort_by_key(|a| std::cmp::Reverse(a["changed"].as_u64()));
    live.extend(finished.into_iter().take(20));
    live
}

#[test]
fn distinguishes_agents_turns_and_process_exits() {
    let mut t = json!({"address":"t7","state":"live","labels":{"app":"pikka"},"name":"pikka-claude-a","argv":["private"],"status":null});
    assert_eq!(agent(&t).unwrap()["state"], "live");
    t["labels"]["pikka_state"] = json!("permission");
    let report = agent(&t).unwrap();
    assert_eq!(report["state"], "blocked");
    assert_eq!(report["kind"], "permission");
    assert!(!report.to_string().contains("private"));
    t["status"] = json!({"state":"working","title":"Build","progress":35});
    assert_eq!(agent(&t).unwrap()["state"], "working");
    t["records"] = json!({"startup/trust":{"state":"blocked","kind":"permission"}});
    assert_eq!(agent(&t).unwrap()["tasks"][0]["title"], "Workspace trust");
    t["records"] = json!({"nested":{"state":"blocked","kind":"question"}});
    assert_eq!(agent(&t).unwrap()["kind"], "question");
    t["state"] = json!("finished");
    t["reason"] = json!("killed");
    t["exit_code"] = json!(1);
    assert_eq!(agent(&t).unwrap()["state"], "stopped");
    t["reason"] = json!("exited");
    assert_eq!(agent(&t).unwrap()["state"], "error");
    t["exit_code"] = json!(0);
    assert_eq!(agent(&t).unwrap()["state"], "exited");
    t["address"] = json!("remote/t7");
    assert!(agent(&t).is_none());
}
