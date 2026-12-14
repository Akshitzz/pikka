//! Preview Git's three-way merge without modifying either checkout.
//! A confirmed merge uses the same tree and both reviewed parent commits.
use crate::worktrees::{git, launch_base};
use serde_json::{Value, json};
use std::{
    io::{self, Error, ErrorKind},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{io::AsyncReadExt, sync::Mutex, time::timeout};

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
        crate::command("git")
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
            "Auto-merging"
                | "CONFLICT (contents)"
                | "CONFLICT (add/add)"
                | "CONFLICT (modify/delete)"
                | "CONFLICT (rename/delete)"
                | "CONFLICT (rename/rename)"
                | "CONFLICT (binary)"
                | "CONFLICT (file/directory)"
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

pub(crate) async fn status(dir: &Path) -> io::Result<String> {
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

async fn patch(
    dir: &Path,
    from: &str,
    to: Option<&str>,
    path: &str,
    untracked: bool,
) -> io::Result<Value> {
    let mut command = crate::command("git");
    command
        .current_dir(dir)
        .args(DIFF)
        .args(["--patch", "--unified=4"]);
    if untracked {
        // Only an exact path from Git status is eligible. Skip directories, links and devices.
        if !dir.join(path).symlink_metadata()?.is_file() {
            return Err(Error::other("Not a regular file"));
        }
        command.args(["--no-index", "--", "/dev/null", path]);
    } else {
        command.arg(from).args(to).args(["--", path]);
    }
    let mut child = command
        .stdout(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let mut bytes = Vec::new();
    let mut reader = child.stdout.take().unwrap().take((LIMIT + 1) as u64);
    timeout(Duration::from_secs(30), reader.read_to_end(&mut bytes)).await??;
    let truncated = bytes.len() > LIMIT;
    if !truncated {
        let status = child.wait().await?;
        // --no-index exits with 1 when there are differences.
        if !(status.success() || untracked && status.code() == Some(1)) {
            return Err(Error::other("Cannot read patch"));
        }
    }
    if truncated {
        bytes.truncate(LIMIT);
        if let Some(pos) = bytes.iter().rposition(|b| *b == b'\n') {
            bytes.truncate(pos);
        }
    }
    Ok(json!({"text":String::from_utf8_lossy(&bytes),"truncated":truncated}))
}

// Never stage preview or resolution changes in the user's index.
struct Index(PathBuf);
impl Drop for Index {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}
impl Index {
    async fn new(dir: &Path) -> io::Result<Self> {
        let admin = git(dir, &["rev-parse", "--absolute-git-dir"]).await?;
        Ok(Self(Path::new(&admin).join(format!(
            "pikka-index-{:032x}",
            rand::random::<u128>()
        ))))
    }
    async fn run(&self, root: &Path, args: &[&str]) -> io::Result<String> {
        let out = crate::command("git")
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

// An explicitly requested preview uses a temporary index and an unreferenced
// commit. Pin the timestamp so rechecking the same files yields the same id.
pub(crate) async fn checkpoint(dir: &Path, head: &str) -> io::Result<String> {
    if in_progress(dir).await? || !git(dir, &["ls-files", "-u"]).await?.is_empty() {
        return Err(stale());
    }
    let index = Index::new(dir).await?;
    index.run(dir, &["read-tree", head]).await?;
    index.run(dir, &["add", "-A", "--", "."]).await?;
    // An embedded repo cannot be captured as file contents.
    if index
        .run(dir, &["ls-files", "--stage"])
        .await?
        .lines()
        .any(|l| l.starts_with("160000 "))
    {
        return Err(Error::new(
            ErrorKind::Unsupported,
            "Submodules require a commit",
        ));
    }
    let tree = index.run(dir, &["write-tree"]).await?;
    if tree == git(dir, &["rev-parse", &format!("{head}^{{tree}}")]).await? {
        return Err(Error::new(ErrorKind::Unsupported, "No net changes"));
    }
    let stamp = git(dir, &["show", "-s", "--format=%cI", head]).await?;
    let output = crate::command("git")
        .current_dir(dir)
        .env("GIT_AUTHOR_DATE", &stamp)
        .env("GIT_COMMITTER_DATE", &stamp)
        .args([
            "commit-tree",
            &tree,
            "-p",
            head,
            "-m",
            "Pikka working file snapshot",
        ])
        .output()
        .await?;
    if !output.status.success() {
        return Err(Error::other("Cannot prepare working file snapshot"));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

async fn editable(root: &Path, tree: &str, path: &str) -> io::Result<Option<(String, String)>> {
    let entry = git(
        root,
        &["--literal-pathspecs", "ls-tree", "-z", tree, "--", path],
    )
    .await?;
    let Some(mode @ ("100644" | "100755")) = entry.split_whitespace().next() else {
        return Ok(None);
    };
    let Some(blob) = entry.split_whitespace().nth(2) else {
        return Ok(None);
    };
    if git(root, &["cat-file", "-s", blob])
        .await?
        .parse::<usize>()
        .unwrap_or(usize::MAX)
        > LIMIT
    {
        return Ok(None);
    }
    let output = crate::command("git")
        .current_dir(root)
        .args(["cat-file", "blob", blob])
        .output()
        .await?;
    if !output.status.success() || output.stdout.contains(&0) {
        return Ok(None);
    }
    Ok(String::from_utf8(output.stdout)
        .ok()
        .map(|s| (mode.into(), s)))
}

async fn write_resolution(
    root: &Path,
    index: &Index,
    tree: &str,
    path: &str,
    text: &str,
) -> io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let invalid = || Error::new(ErrorKind::InvalidInput, "Invalid edited resolution");
    if text.len() > LIMIT
        || text.contains('\0')
        || text.lines().any(|line| {
            line.starts_with("<<<<<<<") || line.starts_with(">>>>>>>") || line == "======="
        })
    {
        return Err(invalid());
    }
    let (mode, _) = editable(root, tree, path).await?.ok_or_else(invalid)?;
    let mut child = crate::command("git")
        .current_dir(root)
        .args(["hash-object", "-w", "--stdin"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(text.as_bytes())
        .await?;
    let output = child.wait_with_output().await?;
    if !output.status.success() {
        return Err(invalid());
    }
    let oid = String::from_utf8_lossy(&output.stdout);
    index
        .run(
            root,
            &[
                "update-index",
                "--add",
                "--cacheinfo",
                &mode,
                oid.trim(),
                path,
            ],
        )
        .await?;
    Ok(())
}

// Git relocates a file to a synthetic name when its path also becomes a
// directory. Neither parent has a blob at the new name.
async fn relocated(root: &Path, path: &str, target: &str, source: &str) -> io::Result<bool> {
    for rev in [target, source] {
        if !git(
            root,
            &["--literal-pathspecs", "ls-tree", "-z", rev, "--", path],
        )
        .await?
        .is_empty()
        {
            return Ok(false);
        }
    }
    Ok(true)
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
    let index = Index::new(root).await?;
    index.run(root, &["read-tree", &plan.result]).await?;
    for path in &plan.conflicts {
        if let Some(text) = choices[path]["text"].as_str() {
            write_resolution(root, &index, &plan.result, path, text).await?;
            continue;
        }
        if choices[path] == "delete" {
            index
                .run(root, &["update-index", "--force-remove", "--", path])
                .await?;
            continue;
        }
        if relocated(root, path, target, source).await? {
            if choices[path] == "preserve" {
                continue;
            }
            return Err(Error::new(
                ErrorKind::InvalidInput,
                "Choose the relocated file or delete it",
            ));
        }
        let version = match choices[path].as_str() {
            Some("target") => target,
            Some("agent") => source,
            _ => return Err(Error::new(ErrorKind::InvalidInput, "Missing resolution")),
        };
        if git(
            root,
            &["--literal-pathspecs", "ls-tree", "-z", version, "--", path],
        )
        .await?
        .is_empty()
        {
            index
                .run(root, &["update-index", "--force-remove", "--", path])
                .await?;
            continue;
        }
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
    let capture = dirty && (req["includeWorking"] == true || req["snapshot"]["captured"] == true);
    let tip = if capture {
        checkpoint(dir, &source).await?
    } else {
        source.clone()
    };
    let base = git(root, &["merge-base", &target, &tip]).await?;
    let integrated = base == tip;
    let since_launch = (dirty && !capture)
        || (!merging && (req["sinceLaunch"] == true || req["snapshot"]["sinceLaunch"] == true));
    let plan = if since_launch || integrated {
        Preview {
            result: target.clone(),
            conflicts: vec![],
            supported: true,
        }
    } else {
        preview(root, &target, &tip).await?
    };
    let snapshot = json!({"source":source,"tip":tip,"captured":capture,"target":target,"destination":destination,"agent":agent,"result":plan.result,"dirty":dirty,"sinceLaunch":since_launch,"launch":launch,"repository":repo});
    if req["action"] != "review" && req["snapshot"] != snapshot {
        return Err(stale());
    }
    let policy = crate::pipeline::restriction(
        repo,
        tree["name"].as_str().unwrap(),
        &source,
        dirty,
        &destination,
    )
    .await?;
    let blocked = if let Some(reason) = policy {
        reason
    } else if agent != format!("codex/{}", tree["name"].as_str().unwrap()) {
        "Switch the agent back to its original Pikka branch."
    } else if destination.is_empty() {
        "Check out a destination branch before merging."
    } else if dirty && !capture {
        "Preview a snapshot of all working files, including new, non-ignored files. Check for secrets before continuing."
    } else if since_launch {
        "Switch to the merge preview to review what will land on the destination."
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
        let resolved = resolve(root, &plan, &target, &tip, &req["choices"]).await?;
        let message = format!("Merge {agent} into {destination}");
        let commit = git(
            root,
            &[
                "commit-tree",
                &resolved,
                "-p",
                &target,
                "-p",
                &tip,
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
            || (capture && checkpoint(dir, &source).await? != tip)
            || (!capture && !status(dir).await?.is_empty())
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

    let (from, to) = if since_launch {
        (&launch, None)
    } else {
        (&target, Some(plan.result.as_str()))
    };
    let mut args = DIFF.to_vec();
    args.extend(["--numstat", "-z", from]);
    args.extend(to);
    args.push("--");
    let mut files = counts(&git(dir, &args).await?, &plan.conflicts)?;
    for f in &mut files {
        if f["conflict"] == true
            && relocated(root, f["path"].as_str().unwrap(), &target, &tip).await?
        {
            f["relocated"] = json!(true);
        }
    }
    let untracked: std::collections::BTreeSet<_> = working
        .split_terminator('\0')
        .filter(|_| since_launch)
        .filter_map(|line| line.strip_prefix("?? "))
        .collect();
    files.retain(|f| !untracked.contains(f["path"].as_str().unwrap_or_default()));
    for path in untracked {
        files.push(json!({"path":path,"untracked":true,"added":null,"removed":null}));
    }
    if req["action"] == "patch" {
        let path = req["path"].as_str().unwrap_or_default();
        let f = files
            .iter()
            .find(|f| f["path"] == path)
            .ok_or_else(|| Error::from(ErrorKind::NotFound))?;
        // A conflict compares the two full-file choices, without Git markers.
        let mut result = patch(
            dir,
            from,
            if f["conflict"] == true && f["relocated"] != true {
                Some(&tip)
            } else {
                to
            },
            path,
            f["untracked"] == true,
        )
        .await?;
        if f["conflict"] == true && plan.supported {
            if let Some((_, text)) = editable(root, &plan.result, path).await? {
                result["editable"] = json!(text);
            }
        }
        return Ok(result);
    }
    files.sort_by_key(|f| f["conflict"] != true);
    Ok(
        json!({"snapshot":snapshot,"base":base,"files":files,"blocked":blocked,"supported":plan.supported}),
    )
}

#[cfg(test)]
#[path = "review_tests.rs"]
mod tests;
