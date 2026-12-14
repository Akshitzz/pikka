use super::*;
use crate::worktrees::{create, list};
use std::fs;

struct Fixture {
    home: PathBuf,
    root: PathBuf,
    dir: PathBuf,
    tree: Value,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}

async fn commit(dir: &Path) -> io::Result<()> {
    git(dir, &["add", "-A"]).await?;
    git(dir, &["commit", "-m", "fixture"]).await?;
    Ok(())
}

impl Fixture {
    async fn new() -> io::Result<Self> {
        let home =
            std::env::temp_dir().join(format!("pikka-review-{:016x}", rand::random::<u64>()));
        fs::create_dir(&home)?;
        let root = home.join("test repo");
        fs::create_dir(&root)?;
        git(&root, &["init", "-b", "main"]).await?;
        for (key, value) in [
            ("user.name", "Pikka"),
            ("user.email", "test@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            git(&root, &["config", "--local", key, value]).await?;
        }
        fs::write(root.join("file name.txt"), "base\n")?;
        fs::write(root.join("other.txt"), "base\n")?;
        commit(&root).await?;
        let dir = PathBuf::from(create(&root, &home, "pikka-codex-abcdef0123456789").await?);
        let tree = list(&root).await?.pop().unwrap();
        Ok(Self {
            home,
            root,
            dir,
            tree,
        })
    }
    async fn call(&self, req: Value) -> io::Result<Value> {
        handle(&self.root, &self.tree, &req).await
    }
    async fn review(&self) -> io::Result<Value> {
        self.call(json!({"action":"review"})).await
    }
}

#[tokio::test]
async fn keeps_both_sides_of_file_directory_collisions() -> io::Result<()> {
    let f = Fixture::new().await?;
    fs::write(f.dir.join("widget"), "agent file")?;
    commit(&f.dir).await?;
    fs::create_dir(f.root.join("widget"))?;
    fs::write(f.root.join("widget/index"), "destination file")?;
    commit(&f.root).await?;
    let view = f.review().await?;
    assert_eq!(view["supported"], true, "{view}");
    let file = &view["files"][0];
    assert_eq!(file["relocated"], true, "{view}");
    let path = file["path"].as_str().unwrap();
    let mut req = json!({"action":"merge","snapshot":view["snapshot"],"choices":{}});
    req["choices"][path] = json!("preserve");
    f.call(req).await?;
    assert_eq!(fs::read_to_string(f.root.join(path))?, "agent file");
    assert_eq!(
        fs::read_to_string(f.root.join("widget/index"))?,
        "destination file"
    );
    Ok(())
}

#[tokio::test]
async fn resolves_modify_delete_conflicts_without_starting_a_merge() -> io::Result<()> {
    let f = Fixture::new().await?;
    fs::remove_file(f.dir.join("other.txt"))?;
    commit(&f.dir).await?;
    fs::write(f.root.join("other.txt"), "edited locally\n")?;
    commit(&f.root).await?;
    let view = f.review().await?;
    assert_eq!(view["supported"], true);
    assert_eq!(view["files"][0]["conflict"], true);
    let req = json!({"action":"merge","snapshot":view["snapshot"]});
    assert!(f.call(req).await.is_err());
    assert_eq!(head(&f.root).await?, view["snapshot"]["target"]);
    assert!(!in_progress(&f.root).await?);
    assert_eq!(
        fs::read_to_string(f.root.join("other.txt"))?,
        "edited locally\n"
    );
    f.call(json!({"action":"merge","snapshot":view["snapshot"],"choices":{"other.txt":"delete"}}))
        .await?;
    assert!(!f.root.join("other.txt").exists());
    Ok(())
}

#[tokio::test]
async fn snapshots_working_files_and_rejects_stale_previews() -> io::Result<()> {
    let f = Fixture::new().await?;
    let original = head(&f.dir).await?;
    fs::write(f.dir.join("other.txt"), "staged")?;
    git(&f.dir, &["add", "other.txt"]).await?;
    fs::write(f.dir.join("file name.txt"), "unstaged")?;
    fs::write(f.dir.join("new file"), "first")?;
    let before = status(&f.dir).await?;
    let view = f
        .call(json!({"action":"review","includeWorking":true}))
        .await?;
    assert_eq!(view["blocked"], "");
    assert_eq!(view["files"].as_array().unwrap().len(), 3);
    let req = json!({"action":"merge","snapshot":view["snapshot"]});
    fs::write(f.dir.join("new file"), "second")?;
    assert!(f.call(req.clone()).await.is_err());
    assert!(!f.root.join("new file").exists());
    fs::write(f.dir.join("new file"), "first")?;
    f.call(req).await?;
    assert_eq!(fs::read_to_string(f.root.join("new file"))?, "first");
    assert_eq!(fs::read_to_string(f.root.join("other.txt"))?, "staged");
    assert_eq!(
        fs::read_to_string(f.root.join("file name.txt"))?,
        "unstaged"
    );
    assert_eq!(head(&f.dir).await?, original);
    assert_eq!(status(&f.dir).await?, before);
    Ok(())
}

#[tokio::test]
async fn reviews_and_merges_only_clean_pinned_commits() -> io::Result<()> {
    let f = Fixture::new().await?;
    fs::write(f.dir.join("file name.txt"), "agent\n")?;
    fs::write(f.dir.join("draft"), "not yet tracked")?;
    let draft = f.review().await?;
    assert_eq!(draft["snapshot"]["dirty"], true);
    assert!(
        draft["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|file| file["untracked"] == true)
    );
    let patch = f
        .call(json!({"action":"patch","path":"file name.txt","snapshot":draft["snapshot"]}))
        .await?;
    assert!(patch["text"].as_str().unwrap().contains("+agent"));
    let new_file = f
        .call(json!({"action":"patch","path":"draft","snapshot":draft["snapshot"]}))
        .await?;
    assert!(
        new_file["text"]
            .as_str()
            .unwrap()
            .contains("+not yet tracked")
    );
    assert!(
        f.call(json!({"action":"patch","path":"../.git/config","snapshot":draft["snapshot"]}))
            .await
            .is_err()
    );
    assert!(
        f.call(json!({"action":"merge","snapshot":draft["snapshot"]}))
            .await
            .is_err()
    );
    commit(&f.dir).await?;
    let view = f.review().await?;
    assert_eq!(view["blocked"], "");
    let req = json!({"action":"merge","snapshot":view["snapshot"]});
    fs::write(f.root.join("other.txt"), "local\n")?;
    assert!(f.call(req.clone()).await.is_err());
    assert_eq!(fs::read_to_string(f.root.join("other.txt"))?, "local\n");
    commit(&f.root).await?;
    assert!(f.call(req).await.is_err());
    let view = f.review().await?;
    let req = json!({"action":"merge","snapshot":view["snapshot"]});
    fs::write(f.dir.join("draft"), "new version")?;
    commit(&f.dir).await?;
    assert!(f.call(req).await.is_err());
    let view = f.review().await?;
    let result = f
        .call(json!({"action":"merge","snapshot":view["snapshot"]}))
        .await?;
    assert_eq!(head(&f.root).await?, result["commit"]);
    assert_eq!(fs::read_to_string(f.root.join("file name.txt"))?, "agent\n");
    assert_eq!(fs::read_to_string(f.root.join("other.txt"))?, "local\n");
    assert_eq!(fs::read_to_string(f.root.join("draft"))?, "new version");
    let task_view = f
        .call(json!({"action":"review","sinceLaunch":true}))
        .await?;
    assert_eq!(task_view["files"].as_array().unwrap().len(), 2);
    assert!(
        f.call(json!({"action":"merge","snapshot":task_view["snapshot"]}))
            .await
            .is_err()
    );
    assert_eq!(
        f.review().await?["blocked"],
        "Already merged into this branch."
    );
    Ok(())
}

#[tokio::test]
async fn resolves_each_conflict_without_touching_either_checkout_during_preview() -> io::Result<()>
{
    let f = Fixture::new().await?;
    for (dir, text) in [(&f.dir, "agent\n"), (&f.root, "target\n")] {
        for path in ["file name.txt", "other.txt"] {
            fs::write(dir.join(path), text)?;
        }
        commit(dir).await?;
    }
    let view = f.review().await?;
    assert_eq!(view["blocked"], "", "{view}");
    let snapshot = &view["snapshot"];
    assert_eq!(
        view["files"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|file| file["conflict"] == true)
            .count(),
        2
    );
    let patch = f
        .call(json!({"action":"patch","path":"other.txt","snapshot":snapshot}))
        .await?;
    assert!(patch["text"].as_str().unwrap().contains("-target"));
    assert!(patch["text"].as_str().unwrap().contains("+agent"));
    assert!(patch["editable"].as_str().unwrap().contains("<<<<<<<"));
    let mut req = json!({"action":"merge","snapshot":snapshot,"choices":{"other.txt":"target"}});
    assert!(f.call(req.clone()).await.is_err());
    assert!(status(&f.root).await?.is_empty());
    assert_eq!(head(&f.root).await?, snapshot["target"]);
    req["choices"]["file name.txt"] = json!({"text":"<<<<<<< bad"});
    assert!(f.call(req.clone()).await.is_err());
    req["choices"]["file name.txt"] = json!({"text":"combined\n"});
    f.call(req).await?;
    assert_eq!(fs::read_to_string(f.root.join("other.txt"))?, "target\n");
    assert_eq!(
        fs::read_to_string(f.root.join("file name.txt"))?,
        "combined\n"
    );
    assert_eq!(fs::read_to_string(f.dir.join("other.txt"))?, "agent\n");
    assert_eq!(
        git(&f.root, &["rev-parse", "HEAD^2"]).await?,
        snapshot["source"]
    );
    Ok(())
}
