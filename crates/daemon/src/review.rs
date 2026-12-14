//! Preview Git's three-way merge without modifying either checkout.
//! A confirmed merge uses the same tree and both reviewed parent commits.
use crate::worktrees::{git, launch_base};
use serde_json::{Value, json};
use std::{
    io::{self, Error, ErrorKind},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{io::AsyncReadExt, process::Command, sync::Mutex, time::timeout};

static MERGE: Mutex<()> = Mutex::const_new(());
const LIMIT: usize = 256 * 1024;

struct Preview {
    result: String,
    conflicts: Vec<String>,
    supported: bool,
}

async fn preview(root: &Path, target: &str, source: &str) -> io::Result<Preview> {
    let output = timeout(
        Duration::from_secs(90),
        Command::new("git")
            .current_dir(root)
            .args([
                "merge-tree",
                "--write-tree",
                "--name-only",
                "--messages",
                "-z",
                target,
                source,
            ])
            .kill_on_drop(true)
            .output(),
    )
    .await??;
    // Exit 1 returns a tentative tree plus conflict paths and structured messages.
    if !matches!(output.status.code(), Some(0 | 1)) {
        return Err(Error::other(
            String::from_utf8_lossy(&output.stderr).into_owned(),
        ));
    }
    let raw = std::str::from_utf8(&output.stdout).map_err(Error::other)?;
    let mut fields = raw.split_terminator('\0');
    let result = fields
        .next()
        .ok_or_else(|| Error::other("Missing merge tree"))?
        .to_owned();
    let conflicts: Vec<_> = fields
        .by_ref()
        .take_while(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    let mut supported = output.status.success() || !conflicts.is_empty();
    while let Some(count) = fields.next() {
        let n: usize = count.parse().map_err(Error::other)?;
        let kind = fields
            .nth(n)
            .ok_or_else(|| Error::other("Missing conflict type"))?;
        fields.next(); // Human-readable message
        if !matches!(
            kind,
            "Auto-merging" | "CONFLICT (contents)" | "CONFLICT (add/add)"
        ) {
            supported = false;
        }
    }
    Ok(Preview {
        result,
        conflicts,
        supported,
    })
}

async fn status(dir: &Path) -> io::Result<String> {
    git(
        dir,
        &[
            "--no-optional-locks",
            "status",
            "--porcelain=v1",
            "--no-renames",
            "-z",
            "--untracked-files=all",
            "--ignore-submodules=none",
        ],
    )
    .await
}

async fn branch(dir: &Path) -> io::Result<String> {
    git(dir, &["branch", "--show-current"]).await
}

async fn head(dir: &Path) -> io::Result<String> {
    git(dir, &["rev-parse", "--verify", "HEAD^{commit}"]).await
}

async fn in_progress(dir: &Path) -> io::Result<bool> {
    let admin = git(dir, &["rev-parse", "--absolute-git-dir"]).await?;
    Ok([
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
        "BISECT_START",
        "index.lock",
    ]
    .iter()
    .any(|name| Path::new(&admin).join(name).exists()))
}

fn stale() -> Error {
    Error::new(ErrorKind::WouldBlock, "Review is out of date")
}

fn counts(raw: &str, conflicts: &[String]) -> io::Result<Vec<Value>> {
    let mut files = Vec::new();
    for row in raw.split_terminator('\0') {
        let mut fields = row.splitn(3, '\t');
        let added = fields.next().and_then(|s| s.parse::<u64>().ok());
        let removed = fields.next().and_then(|s| s.parse::<u64>().ok());
        let path = fields
            .next()
            .ok_or_else(|| Error::other("Invalid numstat"))?;
        files.push(json!({"path":path,"added":added,"removed":removed,"conflict":conflicts.iter().any(|p|p==path)}));
    }
    for path in conflicts {
        if !files.iter().any(|f| f["path"] == *path) {
            files.push(json!({"path":path,"added":null,"removed":null,"conflict":true}));
        }
    }
    Ok(files)
}

const DIFF: &[&str] = &[
    "--literal-pathspecs",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--no-relative",
];

async fn patch(dir: &Path, from: &str, to: Option<&str>, path: &str) -> io::Result<Value> {
    let mut child = Command::new("git")
        .current_dir(dir)
        .args(DIFF)
        .args(["--patch", "--unified=4", from])
        .args(to)
        .args(["--", path])
        .stdout(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let mut bytes = Vec::new();
    let mut reader = child.stdout.take().unwrap().take((LIMIT + 1) as u64);
    timeout(Duration::from_secs(30), reader.read_to_end(&mut bytes)).await??;
    let truncated = bytes.len() > LIMIT;
    if !truncated && !child.wait().await?.success() {
        return Err(Error::other("Cannot read patch"));
    }
    if truncated {
        bytes.truncate(LIMIT);
        if let Some(pos) = bytes.iter().rposition(|b| *b == b'\n') {
            bytes.truncate(pos);
        }
    }
    Ok(json!({"text":String::from_utf8_lossy(&bytes),"truncated":truncated}))
}

// The real index stays untouched while the user chooses versions. Restore
// entire files only for content conflicts reported by this exact merge.
struct Index(PathBuf);
impl Drop for Index {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}
impl Index {
    async fn run(&self, root: &Path, args: &[&str]) -> io::Result<String> {
        let out = Command::new("git")
            .current_dir(root)
            .env("GIT_INDEX_FILE", &self.0)
            .arg("--literal-pathspecs")
            .args(args)
            .kill_on_drop(true)
            .output()
            .await?;
        if !out.status.success() {
            return Err(Error::other(
                String::from_utf8_lossy(&out.stderr).into_owned(),
            ));
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
    }
}

async fn resolve(
    root: &Path,
    plan: &Preview,
    target: &str,
    source: &str,
    choices: &Value,
) -> io::Result<String> {
    if plan.conflicts.is_empty() {
        return Ok(plan.result.clone());
    }
    let admin = git(root, &["rev-parse", "--absolute-git-dir"]).await?;
    let index =
        Index(Path::new(&admin).join(format!("pikka-index-{:032x}", rand::random::<u128>())));
    index.run(root, &["read-tree", &plan.result]).await?;
    for path in &plan.conflicts {
        let version = match choices[path].as_str() {
            Some("target") => target,
            Some("agent") => source,
            _ => return Err(Error::new(ErrorKind::InvalidInput, "Missing resolution")),
        };
        index
            .run(
                root,
                &["restore", "--staged", "--source", version, "--", path],
            )
            .await?;
    }
    index.run(root, &["write-tree"]).await
}

pub async fn handle(repo: &Path, tree: &Value, req: &Value) -> io::Result<Value> {
    let merging = req["action"] == "merge";
    let _guard = if merging {
        Some(MERGE.lock().await)
    } else {
        None
    };
    let root_path = git(repo, &["rev-parse", "--show-toplevel"]).await?;
    let root = Path::new(&root_path);
    let dir = Path::new(tree["path"].as_str().unwrap());
    let (launch, source, target, agent, destination, working, local) = tokio::try_join!(
        launch_base(tree),
        head(dir),
        head(root),
        branch(dir),
        branch(root),
        status(dir),
        status(root)
    )?;
    let dirty = !working.is_empty();
    let base = git(root, &["merge-base", &target, &source]).await?;
    let integrated = base == source;
    let plan = if dirty || integrated {
        Preview {
            result: target.clone(),
            conflicts: vec![],
            supported: true,
        }
    } else {
        preview(root, &target, &source).await?
    };
    let snapshot = json!({"source":source,"target":target,"destination":destination,"agent":agent,"result":plan.result,"dirty":dirty});
    if req["action"] != "review" && req["snapshot"] != snapshot {
        return Err(stale());
    }
    let blocked = if agent != format!("codex/{}", tree["name"].as_str().unwrap()) {
        "Switch the agent back to its original Pikka branch."
    } else if destination.is_empty() {
        "Check out a destination branch before merging."
    } else if dirty {
        "Commit the agent’s changes in its worktree, then refresh."
    } else if integrated {
        if source == launch {
            "No new agent commits."
        } else {
            "Already merged into this branch."
        }
    } else if !local.is_empty() {
        "Commit or stash changes in the destination checkout, including untracked files."
    } else if !plan.supported {
        "Resolve this conflict with Git in the agent worktree, then refresh."
    } else if in_progress(root).await? || in_progress(dir).await? {
        "Finish the Git operation already in progress."
    } else {
        ""
    };
    if merging {
        if !blocked.is_empty() {
            return Err(stale());
        }
        let resolved = resolve(root, &plan, &target, &source, &req["choices"]).await?;
        let message = format!("Merge {agent} into {destination}");
        let commit = git(
            root,
            &[
                "commit-tree",
                &resolved,
                "-p",
                &target,
                "-p",
                &source,
                "-m",
                &message,
            ],
        )
        .await?;
        // Recheck after preparing the immutable merge object. Only advance
        // the destination with Git's guarded fast-forward checkout.
        if head(root).await? != target
            || branch(root).await? != destination
            || head(dir).await? != source
            || branch(dir).await? != agent
            || !status(root).await?.is_empty()
            || !status(dir).await?.is_empty()
            || in_progress(root).await?
            || in_progress(dir).await?
        {
            return Err(stale());
        }
        git(
            root,
            &[
                "merge",
                "--ff-only",
                "--no-autostash",
                "--no-overwrite-ignore",
                "--no-edit",
                &commit,
            ],
        )
        .await?;
        return Ok(json!({"commit":commit,"destination":destination}));
    }

    let (from, to) = if dirty {
        (&base, None)
    } else {
        (&target, Some(plan.result.as_str()))
    };
    let mut args = DIFF.to_vec();
    args.extend(["--numstat", "-z", from]);
    args.extend(to);
    args.push("--");
    let mut files = counts(&git(dir, &args).await?, &plan.conflicts)?;
    if req["action"] == "patch" {
        let path = req["path"].as_str().unwrap_or_default();
        let f = files
            .iter()
            .find(|f| f["path"] == path)
            .ok_or_else(|| Error::from(ErrorKind::NotFound))?;
        // A conflict compares the two full-file choices, without Git markers.
        return patch(
            dir,
            from,
            if f["conflict"] == true {
                Some(&source)
            } else {
                to
            },
            path,
        )
        .await;
    }
    for line in working.split_terminator('\0') {
        if let Some(path) = line.strip_prefix("?? ") {
            files.push(json!({"path":path,"untracked":true,"added":null,"removed":null}));
        }
    }
    files.sort_by_key(|f| f["conflict"] != true);
    Ok(
        json!({"snapshot":snapshot,"base":base,"files":files,"blocked":blocked,"supported":plan.supported}),
    )
}

#[cfg(test)]
#[path = "review_tests.rs"]
mod tests;
