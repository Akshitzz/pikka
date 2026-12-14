//! Opt-in, terminal-scoped hook file for Claude sessions launched before
//! monitoring. Never edit an existing settings file or follow a link.
use crate::monitor::claude_settings;
use serde_json::Value;
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

fn settings(id: &str) -> String {
    claude_settings(id, true)
}

fn local_dir(item: &Value, trees: &[Value]) -> Option<PathBuf> {
    let name = item["name"].as_str()?;
    let id = item["address"].as_str()?;
    if !name.starts_with("pikka-claude-")
        || item["labels"]["app"] != "pikka"
        || !id.starts_with('t')
        || !id.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return None;
    }
    let args = item["argv"].as_array()?;
    if args
        .iter()
        .any(|arg| arg.as_str().is_some_and(|s| s.contains("pikka_state=")))
    {
        return None;
    }
    let cwd = Path::new(item["cwd"].as_str()?).canonicalize().ok()?;
    if cwd != std::env::current_dir().ok()?.canonicalize().ok()?
        && !trees.iter().any(|tree| {
            tree["name"] == name
                && tree["path"]
                    .as_str()
                    .and_then(|s| Path::new(s).canonicalize().ok())
                    .as_ref()
                    == Some(&cwd)
        })
    {
        return None;
    }
    let dir = cwd.join(".claude");
    if let Ok(meta) = dir.symlink_metadata()
        && (!meta.is_dir() || meta.is_symlink() || dir.canonicalize().ok()? != dir)
    {
        return None;
    }
    Some(dir)
}

fn owns(path: &Path, content: &str) -> bool {
    path.symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() == content.len() as u64)
        && fs::read_to_string(path).is_ok_and(|s| s == content)
}

pub fn annotate(agents: &mut [Value], items: &[Value], trees: &[Value]) {
    for a in agents {
        let Some(item) = items.iter().find(|i| i["address"] == a["id"]) else {
            continue;
        };
        let Some(dir) = local_dir(item, trees) else {
            continue;
        };
        let file = dir.join("settings.local.json");
        if owns(&file, &settings(a["id"].as_str().unwrap())) {
            a["hooks"] = "local".into();
        } else if a["live"] == true {
            a["hooks"] = if file.symlink_metadata().is_ok() {
                "existing"
            } else {
                "available"
            }
            .into();
        }
    }
}

pub fn change(item: &Value, trees: &[Value], install: bool) -> io::Result<()> {
    let denied = || io::Error::from(io::ErrorKind::PermissionDenied);
    let dir = local_dir(item, trees).ok_or_else(denied)?;
    let path = dir.join("settings.local.json");
    let content = settings(item["address"].as_str().unwrap());
    if install && item["state"] == "live" {
        if !dir.exists() {
            fs::create_dir(&dir)?;
        }
        if dir.canonicalize()? != dir {
            return Err(denied());
        }
        let mut file = fs::File::create_new(path)?;
        file.write_all(content.as_bytes())
    } else if !install && owns(&path, &content) {
        fs::remove_file(path)
    } else {
        Err(denied())
    }
}

#[test]
fn scopes_hooks_and_preserves_existing_settings() -> io::Result<()> {
    let dir = std::env::temp_dir().join(format!("pikka-legacy-{:016x}", rand::random::<u64>()));
    fs::create_dir(&dir)?;
    let item = serde_json::json!({"address":"t42","state":"live","name":"pikka-claude-abc","cwd":dir,"argv":["claude"],"labels":{"app":"pikka"}});
    let trees = [serde_json::json!({"name":item["name"],"path":dir})];
    assert!(change(&item, &[], true).is_err());
    change(&item, &trees, true)?;
    let path = dir.join(".claude/settings.local.json");
    let data: Value = serde_json::from_slice(&fs::read(&path)?)?;
    assert!(
        data["hooks"]["Stop"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .contains(r#"[ "$HC_TERMINAL_ID" = "t42" ]"#)
    );
    change(&item, &trees, false)?;
    fs::write(&path, "{}")?;
    assert!(change(&item, &trees, true).is_err());
    assert!(change(&item, &trees, false).is_err());
    assert_eq!(fs::read_to_string(path)?, "{}");
    fs::remove_dir_all(dir)
}
