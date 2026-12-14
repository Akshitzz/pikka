use serde_json::{Value, json};
use std::{
    io::{self, Error},
    path::Path,
    time::Duration,
};
use tokio::time::timeout;

pub(crate) async fn git(dir: &Path, args: &[&str]) -> io::Result<String> {
    let output = timeout(
        Duration::from_secs(90),
        crate::command("git")
            .current_dir(dir)
            .args(args)
            .kill_on_drop(true)
            .output(),
    )
    .await??;
    if !output.status.success() {
        return Err(Error::other(
            String::from_utf8_lossy(&output.stderr).into_owned(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .trim_end_matches(['\r', '\n'])
        .to_owned())
}

pub async fn create(repo: &Path, home: &Path, name: &str) -> io::Result<String> {
    create_from(repo, home, name, "HEAD").await
}

pub async fn create_from(
    repo: &Path,
    home: &Path,
    name: &str,
    reference: &str,
) -> io::Result<String> {
    let root = git(repo, &["rev-parse", "--show-toplevel"]).await?;
    let folder = Path::new(&root)
        .file_name()
        .ok_or_else(|| Error::other("Missing repository folder"))?;
    let path = home
        .join(".codex")
        .join("worktrees")
        .join(name)
        .join(folder);
    let cwd = path
        .to_str()
        .ok_or_else(|| Error::other("Invalid worktree path"))?;
    let branch = format!("codex/{name}");
    let base = git(
        repo,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{reference}^{{commit}}"),
        ],
    )
    .await?;
    git(repo, &["worktree", "add", "-b", &branch, cwd, &base]).await?;
    git(
        repo,
        &[
            "config",
            "--local",
            &format!("branch.{branch}.pikkaBase"),
            &base,
        ],
    )
    .await?;
    Ok(cwd.to_owned())
}

// Only accept Git-registered checkouts with a daemon-generated directory name.
// Paths and revision arguments never come from the client.
pub async fn list(repo: &Path) -> io::Result<Vec<Value>> {
    let records = git(repo, &["worktree", "list", "--porcelain", "-z"]).await?;
    let mut trees = vec![];
    for record in records.split("\0\0") {
        let mut fields = record.split('\0');
        let Some(path) = fields.next().and_then(|s| s.strip_prefix("worktree ")) else {
            continue;
        };
        let Some(name) = Path::new(path)
            .parent()
            .and_then(Path::file_name)
            .and_then(|s| s.to_str())
        else {
            continue;
        };
        let Some(id) = name
            .strip_prefix("pikka-claude-")
            .or_else(|| name.strip_prefix("pikka-codex-"))
        else {
            continue;
        };
        if id.len() != 16
            || !id.bytes().all(|b| b.is_ascii_hexdigit())
            || !Path::new(path).join(".git").is_file()
        {
            continue;
        }
        let branch = fields
            .find_map(|s| s.strip_prefix("branch refs/heads/"))
            .unwrap_or("Detached HEAD");
        trees.push(json!({"name":name,"path":path,"branch":branch}));
    }
    Ok(trees)
}

pub(crate) async fn launch_base(tree: &Value) -> io::Result<String> {
    let dir = Path::new(tree["path"].as_str().unwrap());
    let key = format!("branch.codex/{}.pikkaBase", tree["name"].as_str().unwrap());
    let base = git(dir, &["config", "--local", "--get", &key]).await?;
    if !matches!(base.len(), 40 | 64) || !base.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Error::other("Invalid worktree base"));
    }
    Ok(base)
}

pub async fn changes(tree: &Value) -> io::Result<Value> {
    let dir = Path::new(tree["path"].as_str().unwrap());
    let base = launch_base(tree).await?;
    let stat = git(
        dir,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--stat=90,55,100",
            &base,
            "--",
        ],
    )
    .await?;
    let new = git(dir, &["ls-files", "--others", "--exclude-standard"]).await?;
    Ok(
        json!({"base":base,"stat":stat,"untracked":new.lines().take(100).collect::<Vec<_>>(),"total":new.lines().count()}),
    )
}

#[tokio::test]
async fn agents_have_independent_checkouts_and_persistent_changes() -> io::Result<()> {
    use std::fs;
    let home = std::env::temp_dir().join(format!("pikka-fixture-{:016x}", rand::random::<u64>()));
    fs::create_dir(&home)?;
    let repo = home.join("example repo");
    fs::create_dir(&repo)?;
    git(&repo, &["init"]).await?;
    let claude = "pikka-claude-0000000000000001";
    let codex = "pikka-codex-0000000000000002";
    assert!(create(&repo, &home, claude).await.is_err());
    fs::write(repo.join("shared.txt"), "original")?;
    git(&repo, &["add", "shared.txt"]).await?;
    let commit = [
        "-c",
        "user.name=Pikka",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "--no-gpg-sign",
        "-am",
        "fixture",
    ];
    git(&repo, &commit).await?;
    fs::write(repo.join("shared.txt"), "private")?;
    let a = create(&repo, &home, claude).await?;
    let b = create(&repo, &home, codex).await?;
    let a = Path::new(&a);
    let b = Path::new(&b);
    assert_eq!(fs::read_to_string(a.join("shared.txt"))?, "original");
    fs::write(a.join("shared.txt"), "first")?;
    git(a, &commit).await?;
    fs::write(b.join("shared.txt"), "second")?;
    fs::write(b.join("notes"), "test")?;
    assert_eq!(fs::read_to_string(repo.join("shared.txt"))?, "private");
    assert_eq!(fs::read_to_string(a.join("shared.txt"))?, "first");
    let trees = list(&repo).await?;
    assert_eq!(trees.len(), 2);
    for tree in trees {
        assert_eq!(
            tree["branch"],
            format!("codex/{}", tree["name"].as_str().unwrap())
        );
        let result = changes(&tree).await?;
        assert!(result["stat"].as_str().unwrap().contains("shared.txt"));
        assert_eq!(result["total"], if tree["name"] == codex { 1 } else { 0 });
    }
    fs::remove_dir_all(home)
}
