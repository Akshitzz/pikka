//! Monitoring outlives browser connections. Only aggregate counts are sent
//! to a locked client. Terminal text never enters the shared state.
use crate::monitor;
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};
use tokio::{
    sync::watch,
    time::{sleep, timeout},
};

type Identity = (String, String);
fn identity(a: &Value) -> Identity {
    (
        a["id"].as_str().unwrap_or_default().into(),
        a["name"].as_str().unwrap_or_default().into(),
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Hint {
    Setup,
    Permission,
    Question,
    Working,
    Idle,
    Unknown,
    Unavailable,
}

fn detect(text: &str) -> Hint {
    // Require Claude UI markers in the current viewport. Never infer success
    // or failure from arbitrary prose, silence, or a returned prompt.
    let lines: Vec<_> = text
        .lines()
        .rev()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(28)
        .map(str::to_ascii_lowercase)
        .collect();
    let has = |s: &str| lines.iter().any(|l| l.contains(s));
    let menu = lines
        .iter()
        .any(|l| l.starts_with('❯') || l.starts_with('›'));
    if menu && has("choose the text style") && has("/theme") {
        return Hint::Setup;
    }
    if menu && (has("select login method") || has("choose login method")) {
        return Hint::Setup;
    }
    if menu
        && (has("do you want to proceed")
            || has("do you want to allow")
            || has("do you trust")
            || has("trust this folder")
            || has("trust the files"))
        && (has("yes") || has("allow") || has("trust this folder"))
    {
        return Hint::Permission;
    }
    if menu && has("enter to select") && (has("esc to cancel") || has("tab/arrow keys")) {
        return Hint::Question;
    }
    if lines
        .iter()
        .take(10)
        .any(|l| l.contains("esc to interrupt") || l.contains("esc to stop"))
    {
        return Hint::Working;
    }
    if lines.iter().take(6).any(|l| l == "❯" || l == ">")
        && (has("? for shortcuts") || has("shift+tab to cycle"))
    {
        return Hint::Idle;
    }
    Hint::Unknown
}

async fn observe(id: &str) -> Hint {
    let Ok(Ok(out)) = timeout(
        Duration::from_secs(3),
        crate::command("hc")
            .args(["read", "--lines", "0", "--json", id])
            .kill_on_drop(true)
            .output(),
    )
    .await
    else {
        return Hint::Unavailable;
    };
    if !out.status.success() {
        return Hint::Unavailable;
    }
    let Ok(screen) = serde_json::from_slice::<Value>(&out.stdout) else {
        return Hint::Unavailable;
    };
    if screen["how"] != "screen" {
        return Hint::Unavailable;
    }
    screen["text"]
        .as_str()
        .map(detect)
        .unwrap_or(Hint::Unavailable)
}

fn decorate(a: &mut Value, hint: Hint) {
    a["watching"] = json!(true);
    if a["state"] != "live" {
        return;
    }
    let (state, kind) = match hint {
        Hint::Setup => ("blocked", "setup"),
        Hint::Permission => ("blocked", "permission"),
        Hint::Question => ("blocked", "question"),
        Hint::Working => ("working", ""),
        Hint::Idle => ("idle", ""),
        Hint::Unavailable => {
            a["unavailable"] = json!(true);
            return;
        }
        Hint::Unknown => return,
    };
    a["estimated"] = json!(true);
    a["state"] = json!(state);
    a["kind"] = json!(kind);
}

#[derive(Clone, Default)]
struct Frame {
    hints: HashMap<Identity, Hint>,
    summary: Value,
    online: bool,
}

#[derive(Clone)]
pub struct Background {
    pub token: String,
    watched: watch::Sender<HashSet<Identity>>,
    frame: watch::Sender<Frame>,
}

impl Background {
    pub fn start() -> Self {
        let this = Self {
            token: format!("summary-{:032x}", rand::random::<u128>()),
            watched: watch::channel(HashSet::new()).0,
            frame: watch::channel(Frame::default()).0,
        };
        let (events, rx) = watch::channel("offline");
        tokio::spawn(async move {
            loop {
                let _ = monitor::follow(&events).await;
                events.send_replace("offline");
                sleep(Duration::from_secs(3)).await;
            }
        });
        tokio::spawn(this.clone().run(rx));
        this
    }

    pub fn set_watch(&self, a: &Value, enable: bool) {
        self.watched.send_modify(|set| {
            if enable {
                set.insert(identity(a));
            } else {
                set.remove(&identity(a));
            }
        });
    }

    pub fn apply(&self, agents: &mut [Value]) {
        let frame = self.frame.borrow();
        let watched = self.watched.borrow();
        for a in agents {
            let k = identity(a);
            if a["live"] == true && watched.contains(&k) {
                decorate(a, frame.hints.get(&k).copied().unwrap_or(Hint::Unknown));
            }
        }
    }

    async fn run(self, mut events: watch::Receiver<&'static str>) {
        let mut watches = self.watched.subscribe();
        let mut waiting = HashSet::new();
        let mut requests = 0u64;
        loop {
            let online = *events.borrow_and_update() != "offline";
            let watched = watches.borrow_and_update().clone();
            let mut frame = Frame {
                online,
                ..Default::default()
            };
            let delay = match monitor::terminals().await {
                Ok(items) => {
                    let mut agents = monitor::activity(&items);
                    agents.retain(|a| a["live"] == true);
                    let mut reads = tokio::task::JoinSet::new();
                    for (index, a) in agents.iter().enumerate() {
                        let k = identity(a);
                        if watched.contains(&k) && a["app"] == "Claude Code" && a["state"] == "live"
                        {
                            reads.spawn(async move { (index, observe(&k.0).await) });
                        }
                    }
                    while let Some(result) = reads.join_next().await {
                        if let Ok((i, hint)) = result {
                            frame.hints.insert(identity(&agents[i]), hint);
                            decorate(&mut agents[i], hint);
                        }
                    }
                    frame.summary = summary(&agents, &mut waiting, &mut requests);
                    if !online {
                        3
                    } else if frame.hints.is_empty() {
                        30
                    } else {
                        2
                    }
                }
                Err(_) => {
                    frame.online = false;
                    3
                }
            };
            self.frame.send_replace(frame);
            tokio::select! {
                _=events.changed()=>{},
                _=watches.changed()=>{},
                _=sleep(Duration::from_secs(delay))=>{},
            }
        }
    }

    pub async fn serve(&self, mut socket: WebSocket, key: String) {
        let Ok(Some(Ok(Message::Text(auth)))) =
            timeout(Duration::from_secs(10), socket.recv()).await
        else {
            return;
        };
        let locked = auth.as_str() == self.token;
        if !locked && auth.as_str() != key {
            let _ = socket.send(Message::Text("unauthorized".into())).await;
            return;
        }
        drop(auth);
        drop(key);
        let mut frames = self.frame.subscribe();
        let mut initial = true;
        loop {
            let message = {
                let frame = frames.borrow_and_update();
                if locked {
                    frame.summary.to_string()
                } else if !frame.online {
                    return;
                } else if initial {
                    "ready".into()
                } else {
                    "refresh".into()
                }
            };
            if socket.send(Message::Text(message.into())).await.is_err() {
                return;
            }
            initial = false;
            tokio::select! {
                result=frames.changed()=>if result.is_err(){return},
                _=socket.recv()=>return,
            }
        }
    }
}

fn summary(
    agents: &[Value],
    waiting: &mut HashSet<(Identity, String, u64)>,
    requests: &mut u64,
) -> Value {
    let next: HashSet<_> = agents
        .iter()
        .filter(|a| a["state"] == "blocked")
        .map(|a| {
            (
                identity(a),
                a["kind"].as_str().unwrap_or_default().to_owned(),
                a["turn"].as_u64().unwrap_or_default(),
            )
        })
        .collect();
    *requests += next.difference(waiting).count() as u64;
    *waiting = next;
    let count = |state: &str| agents.iter().filter(|a| a["state"] == state).count();
    json!({"live":agents.len(),"working":count("working"),"waiting":waiting.len(),"done":count("done"),"requests":requests})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prompts_require_ui_context_and_cannot_report_success() {
        assert_eq!(
            detect(
                "Choose the text style that looks best with your terminal\nTo change this later, run /theme\n❯ 1. Dark"
            ),
            Hint::Setup
        );
        assert_eq!(
            detect("Do you want to proceed?\n❯ 1. Yes\n2. No"),
            Hint::Permission
        );
        assert_eq!(detect("Running (esc to interrupt)"), Hint::Working);
        assert_eq!(detect("Done! Do you want to proceed?"), Hint::Unknown);
        let mut a = json!({"state":"done"});
        decorate(&mut a, Hint::Permission);
        assert_eq!(a["state"], "done");
    }
    #[test]
    fn locked_summary_never_contains_identifiers_and_rearms() {
        let agents = [
            json!({"id":"t7","name":"private","task":"secret","kind":"permission","state":"blocked"}),
        ];
        let mut previous = HashSet::new();
        let mut requests = 0;
        for _ in 0..2 {
            assert_eq!(
                summary(&agents, &mut previous, &mut requests),
                json!({"live":1,"working":0,"waiting":1,"done":0,"requests":1})
            );
        }
        summary(&[], &mut previous, &mut requests);
        assert_eq!(
            summary(&agents, &mut previous, &mut requests)["requests"],
            2
        );
    }
}
