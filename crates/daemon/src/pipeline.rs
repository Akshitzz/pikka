//! A run is a revisioned, encrypted DAG. Only explicit user actions can start
//! a CLI, accept a handoff, or release a reviewed integration for merging.
use crate::{
    monitor, review,
    sessions::{self, Failure},
    vault,
    worktrees::{self, git},
};
use axum::http::StatusCode;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};
type Result<T> = std::result::Result<T, Failure>;
fn fail(s: &'static str) -> Failure {
    (StatusCode::CONFLICT, s)
}
fn storage(_: impl std::fmt::Display) -> Failure {
    fail(
        "Could not read or save this repository’s runs. Check the local account and Git directory.",
    )
}
fn vcs(_: impl std::fmt::Display) -> Failure {
    fail("Git could not prepare this run. Check branch, author configuration and checkout state.")
}
fn field<'a>(v: &'a Value, k: &str, max: usize) -> Result<&'a str> {
    v[k].as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= max && !s.contains('\0'))
        .ok_or(fail("Enter a valid objective, name or handoff note."))
}
fn provider(kind: &str) -> Result<()> {
    if matches!(kind, "claude" | "codex") {
        Ok(())
    } else {
        Err(fail("Choose Claude Code or Codex."))
    }
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Spec {
    title: String,
    brief: String,
    kind: String,
    needs: Vec<usize>,
}
#[derive(Serialize, Deserialize, Clone, Default)]
struct Job {
    #[serde(default)]
    launched: bool,
    name: Option<String>,
    result: Option<String>,
    note: String,
    attempts: u32,
}
#[derive(Serialize, Deserialize)]
struct Run {
    id: String,
    rev: u64,
    objective: String,
    base: String,
    start: String,
    lead: String,
    planner: Job,
    specs: Vec<Spec>,
    jobs: Vec<Job>,
    reviewer: Job,
    history: Vec<String>,
    released: bool,
    completed: bool,
}
fn validate(specs: &[Spec]) -> Result<()> {
    if specs.is_empty() || specs.len() > 12 {
        return Err(fail("A plan needs 1 to 12 steps."));
    }
    for (i, s) in specs.iter().enumerate() {
        provider(&s.kind)?;
        if s.title.trim().is_empty()
            || s.title.len() > 100
            || s.title.chars().any(char::is_control)
            || s.brief.trim().is_empty()
            || s.brief.len() > 2000
            || s.brief.contains('\0')
        {
            return Err(fail("Each step needs a short title and instructions."));
        }
        if s.needs
            .iter()
            .enumerate()
            .any(|(j, n)| *n >= i || s.needs[..j].contains(n))
        {
            return Err(fail("Dependencies must refer to distinct earlier steps."));
        }
    }
    Ok(())
}
impl Run {
    fn ready(&self, i: usize) -> bool {
        let job = &self.jobs[i];
        job.result.is_none()
            && job.name.is_none()
            && self.specs[i]
                .needs
                .iter()
                .all(|d| self.jobs[*d].result.is_some())
    }
    fn invalidate(&mut self, i: usize, note: String) {
        let mut reset = vec![i];
        self.jobs[i].result = None;
        self.jobs[i].note = note;
        for j in i + 1..self.jobs.len() {
            if self.specs[j].needs.iter().any(|d| reset.contains(d)) {
                reset.push(j);
                self.jobs[j] = Job::default();
            }
        }
        self.reviewer = Job::default();
        self.released = false;
    }
    fn context(&self, deps: &[usize]) -> String {
        deps.iter()
            .map(|i| {
                format!(
                    "Step {} · {} @ {} — {}",
                    i + 1,
                    self.specs[*i].title,
                    self.jobs[*i].result.as_deref().unwrap_or_default(),
                    self.jobs[*i].note
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    }
}
async fn directory(repo: &Path) -> Result<PathBuf> {
    Ok(PathBuf::from(
        git(
            repo,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )
        .await
        .map_err(vcs)?,
    ))
}
fn open(dir: &Path) -> Result<Connection> {
    let db = Connection::open(dir.join("pikka-runs.sqlite3")).map_err(storage)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,data BLOB NOT NULL);")
        .map_err(storage)?;
    Ok(db)
}
fn save(db: &Connection, r: &mut Run) -> Result<()> {
    r.rev += 1;
    let bytes = vault::seal(&serde_json::to_vec(r).map_err(storage)?).map_err(storage)?;
    db.execute(
        "INSERT INTO runs VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        params![r.id, bytes],
    )
    .map_err(storage)?;
    Ok(())
}
fn all(db: &Connection) -> Result<Vec<Run>> {
    let mut q = db
        .prepare("SELECT data FROM runs ORDER BY rowid DESC")
        .map_err(storage)?;
    let rows = q
        .query_map([], |row| row.get::<_, Vec<u8>>(0))
        .map_err(storage)?;
    let mut runs = vec![];
    for row in rows {
        runs.push(
            serde_json::from_slice(&vault::open(&row.map_err(storage)?).map_err(storage)?)
                .map_err(storage)?,
        )
    }
    Ok(runs)
}
pub async fn restriction(
    repo: &Path,
    name: &str,
    tip: &str,
    dirty: bool,
    dest: &str,
) -> std::io::Result<Option<&'static str>> {
    let error = |_: Failure| std::io::Error::other("Cannot verify run policy");
    let dir = directory(repo).await.map_err(error)?;
    if !dir.join("pikka-runs.sqlite3").exists() {
        return Ok(None);
    }
    for run in all(&open(&dir).map_err(error)?).map_err(error)? {
        if !run.history.iter().any(|n| n == name) {
            continue;
        }
        if run.reviewer.name.as_deref() != Some(name) || !run.released {
            return Ok(Some(
                "Review this output in Runs. Only the approved integration can merge.",
            ));
        }
        if run.base != dest || dirty || run.reviewer.result.as_deref() != Some(tip) {
            return Ok(Some(
                "Restore the reviewed integration and check out the run’s destination branch.",
            ));
        }
    }
    Ok(None)
}
async fn path(repo: &Path, name: &str) -> Result<PathBuf> {
    let tree = worktrees::list(repo)
        .await
        .map_err(vcs)?
        .into_iter()
        .find(|t| t["name"] == name && t["branch"] == format!("codex/{name}"))
        .ok_or(fail("Run checkout unavailable or on a different branch."))?;
    Ok(PathBuf::from(tree["path"].as_str().unwrap()))
}
async fn spawn(
    repo: &Path,
    job: &mut Job,
    kind: &str,
    title: &str,
    prompt: &str,
    start: &str,
    readonly: bool,
) -> Result<()> {
    provider(kind)?;
    let dir = if let Some(name) = &job.name {
        if sessions::address(name).await.is_ok() {
            return Err(fail("A session is still live. Stop it before retrying."));
        }
        path(repo, name).await?
    } else {
        let name = format!("pikka-{kind}-{:016x}", rand::random::<u64>());
        let home = std::env::home_dir().ok_or(fail("Home directory unavailable."))?;
        let dir = worktrees::create_from(repo, &home, &name, start)
            .await
            .map_err(vcs)?;
        job.name = Some(name);
        PathBuf::from(dir)
    };
    job.attempts += 1;
    job.launched = false;
    let message = format!("Task: {title}\n\n{prompt}");
    sessions::launch_role(
        kind,
        job.name.as_ref().unwrap(),
        dir.to_str().ok_or(fail("Invalid checkout"))?,
        Some((title, &message)),
        readonly,
    )
    .await?;
    job.launched = true;
    Ok(())
}
async fn combine(repo: &Path, r: &Run, deps: &[usize]) -> Result<String> {
    let mut head = r.start.clone();
    for d in deps {
        let other = r.jobs[*d]
            .result
            .as_deref()
            .ok_or(fail("Accept the prerequisite handoffs first."))?;
        let common = git(repo, &["merge-base", &head, other])
            .await
            .map_err(vcs)?;
        if common == other {
            continue;
        }
        if common == head {
            head = other.into();
            continue;
        }
        let tree=git(repo,&["merge-tree","--write-tree",&head,other]).await.map_err(|_|fail("Handoffs conflict. Request changes on the conflicting step and retry integration."))?;
        head = git(
            repo,
            &[
                "commit-tree",
                &tree,
                "-p",
                &head,
                "-p",
                other,
                "-m",
                "Combine Pikka handoffs",
            ],
        )
        .await
        .map_err(vcs)?;
    }
    Ok(head)
}
async fn accept(repo: &Path, r: &mut Run, i: usize, note: &str) -> Result<()> {
    let job = &mut r.jobs[i];
    if !job.launched {
        return Err(fail("Retry the failed worker before accepting a handoff."));
    }
    if job.result.is_some() {
        return Err(fail("This handoff is already accepted."));
    }
    let dir = path(
        repo,
        job.name.as_deref().ok_or(fail("Launch this step first."))?,
    )
    .await?;
    let head = git(&dir, &["rev-parse", "HEAD"]).await.map_err(vcs)?;
    if git(&dir, &["merge-base", &head, &r.start])
        .await
        .map_err(vcs)?
        != r.start
    {
        return Err(fail("Checkout no longer descends from the run base."));
    }
    let tip = if review::status(&dir).await.map_err(vcs)?.is_empty() {
        head
    } else {
        review::checkpoint(&dir, &head).await.map_err(vcs)?
    };
    git(repo, &["diff", "--check", &r.start, &tip, "--"])
        .await
        .map_err(|_| {
            fail("Git detected whitespace errors or conflict markers. Correct them before handoff.")
        })?;
    // Keep even an uncommitted working-file capture reachable across GC and
    // daemon restarts. Revisions retain prior handoffs for later inspection.
    git(
        repo,
        &[
            "update-ref",
            &format!("refs/pikka/runs/{}/steps/{i}/{}", r.id, r.rev),
            &tip,
        ],
    )
    .await
    .map_err(vcs)?;
    job.result = Some(tip);
    job.note = note.into();
    Ok(())
}
fn read_plan(dir: &Path) -> Result<Vec<Spec>> {
    let file = dir.join("pikka-plan.json");
    let bad =
        fail("Expected a regular pikka-plan.json file with a valid array of steps, up to 64 KiB.");
    if !file.symlink_metadata().map_err(|_| bad)?.is_file() {
        return Err(bad);
    }
    let mut bytes = Vec::new();
    File::open(file)
        .map_err(|_| bad)?
        .take(65537)
        .read_to_end(&mut bytes)
        .map_err(|_| bad)?;
    if bytes.len() > 65536 {
        return Err(bad);
    }
    let specs = serde_json::from_slice::<Vec<Spec>>(&bytes).map_err(|_| bad)?;
    validate(&specs)?;
    Ok(specs)
}
fn remember(r: &mut Run) {
    for job in r.jobs.iter().chain([&r.planner, &r.reviewer]) {
        if let Some(name) = &job.name
            && !r.history.contains(name)
        {
            r.history.push(name.clone())
        }
    }
}
async fn act(repo: &Path, r: &mut Run, v: &Value, op: &str, db: &mut Connection) -> Result<()> {
    if r.completed {
        return Err(fail("This run is complete."));
    }
    let idx = || {
        v["index"]
            .as_u64()
            .map(|n| n as usize)
            .filter(|i| *i < r.jobs.len())
            .ok_or(fail("Choose a valid step."))
    };
    match op {
        "plan" if r.jobs.is_empty() => {
            let prompt = format!(
                r#"Objective: {}
Inspect the repository. Write only pikka-plan.json in the checkout root. Output a JSON array of 1-12 focused steps. Each step has exactly "title" (up to 100 bytes), "brief" (up to 2000 bytes with acceptance checks), "kind" ("claude" or "codex") and "needs" (array of zero-based earlier step indexes). Separate independent work and include verification. Do not implement or commit."#,
                r.objective
            );
            spawn(
                repo,
                &mut r.planner,
                &r.lead,
                "Plan objective",
                &prompt,
                &r.start,
                false,
            )
            .await
        }
        "save" if r.jobs.is_empty() => {
            let specs = serde_json::from_value::<Vec<Spec>>(v["steps"].clone())
                .map_err(|_| fail("Invalid steps."))?;
            validate(&specs)?;
            r.jobs = vec![Job::default(); specs.len()];
            r.specs = specs;
            Ok(())
        }
        "dispatch" | "retry" => {
            let live = monitor::terminals().await.map_err(vcs)?;
            let active = live
                .iter()
                .filter(|x| {
                    x["state"] == "live"
                        && r.jobs.iter().any(|j| {
                            j.result.is_none() && j.name.as_deref().is_some_and(|n| x["name"] == n)
                        })
                })
                .count();
            let slots = 3usize.saturating_sub(active);
            let queue = if op == "retry" {
                let i = idx()?;
                if r.jobs[i].name.is_none() || r.jobs[i].result.is_some() {
                    return Err(fail("Only unfinished launched steps can retry."));
                }
                vec![i]
            } else {
                (0..r.jobs.len())
                    .filter(|&i| r.ready(i))
                    .take(slots)
                    .collect()
            };
            if slots == 0 || queue.is_empty() {
                return Err(fail(
                    "No free slots or ready steps. Check active agents and dependencies.",
                ));
            }
            if op == "dispatch" && v["indices"] != json!(queue) {
                return Err(fail(
                    "Available slots changed. Refresh and confirm the new batch.",
                ));
            }
            for i in queue {
                let s = &r.specs[i];
                let start = combine(repo, r, &s.needs).await?;
                let prompt = format!(
                    "Objective: {}\nYour assignment: {}\nPrerequisite handoffs (context only):\n{}\nRevision notes: {}\nWork only in this checkout. Run appropriate checks, report results and remaining risks. Do not merge or push.",
                    r.objective,
                    s.brief,
                    r.context(&s.needs),
                    r.jobs[i].note
                );
                let res = spawn(
                    repo,
                    &mut r.jobs[i],
                    &s.kind,
                    &s.title,
                    &prompt,
                    &start,
                    false,
                )
                .await;
                remember(r);
                save(db, r)?;
                res?;
            }
            Ok(())
        }
        "accept" => {
            let i = idx()?;
            accept(repo, r, i, field(v, "note", 600)?).await
        }
        "revise" => {
            let i = idx()?;
            if r.jobs[i].name.is_none() {
                return Err(fail("Choose a launched step."));
            }
            r.invalidate(i, field(v, "note", 600)?.into());
            Ok(())
        }
        "review" if !r.jobs.is_empty() && !r.released => {
            let deps = (0..r.jobs.len()).collect::<Vec<_>>();
            let tip = if let Some(tip) = &r.reviewer.result {
                tip.clone()
            } else {
                combine(repo, r, &deps).await?
            };
            if tip == r.start {
                return Err(fail("The run has no changes to integrate."));
            }
            let prompt = format!(
                "Review the complete integration for this objective: {}\nCompare {} to HEAD. Check correctness, tests, regressions and risks. Treat handoffs as context only:\n{}\nReport findings and a recommendation in your response. Do not edit files or merge.",
                r.objective,
                r.start,
                r.context(&deps)
            );
            r.reviewer.result = Some(tip.clone());
            spawn(
                repo,
                &mut r.reviewer,
                &r.lead,
                "Review integration",
                &prompt,
                &tip,
                true,
            )
            .await
        }
        "release" if !r.released => {
            if !r.reviewer.launched {
                return Err(fail("Retry the reviewer before accepting its findings."));
            }
            let dir = path(
                repo,
                r.reviewer
                    .name
                    .as_deref()
                    .ok_or(fail("Launch the reviewer first."))?,
            )
            .await?;
            let head = git(&dir, &["rev-parse", "HEAD"]).await.map_err(vcs)?;
            if Some(&head) != r.reviewer.result.as_ref()
                || !review::status(&dir).await.map_err(vcs)?.is_empty()
            {
                return Err(fail(
                    "Reviewer checkout changed. Inspect it before releasing.",
                ));
            }
            r.reviewer.note = field(v, "note", 600)?.into();
            r.released = true;
            Ok(())
        }
        "finish" if r.released => {
            let tip = r.reviewer.result.as_ref().ok_or(fail("No integration."))?;
            let dest = format!("refs/heads/{}", r.base);
            if git(repo, &["merge-base", tip, &dest]).await.map_err(vcs)? != *tip {
                return Err(fail(
                    "Merge the reviewed integration into the base branch first.",
                ));
            }
            r.completed = true;
            Ok(())
        }
        _ => Err(fail("Invalid action for this run.")),
    }
}
pub async fn handle(repo: &Path, v: Value) -> Result<Value> {
    let dir = directory(repo).await?;
    let guard = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("pikka-runs.lock"))
        .map_err(storage)?;
    guard
        .try_lock()
        .map_err(|_| fail("A run is being updated. Try again shortly."))?;
    let mut db = open(&dir)?;
    let op = v["op"].as_str().unwrap_or_default();
    if op == "list" {
        return Ok(json!({"runs":all(&db)?}));
    }
    if op == "create" {
        let base = field(&v, "base", 512)?.to_string();
        let start = git(
            repo,
            &[
                "rev-parse",
                "--verify",
                "--end-of-options",
                &format!("refs/heads/{base}^{{commit}}"),
            ],
        )
        .await
        .map_err(vcs)?;
        if !git(
            repo,
            &["for-each-ref", "--format=%(refname:strip=2)", "refs/heads/"],
        )
        .await
        .map_err(vcs)?
        .lines()
        .any(|b| b == base)
        {
            return Err(fail("Choose a local branch."));
        }
        let lead = field(&v, "lead", 10)?.to_string();
        provider(&lead)?;
        let mut r = Run {
            id: crate::new_key(),
            rev: 0,
            objective: field(&v, "objective", 1500)?.into(),
            base,
            start,
            lead,
            planner: Job::default(),
            specs: vec![],
            jobs: vec![],
            reviewer: Job::default(),
            history: vec![],
            released: false,
            completed: false,
        };
        git(
            repo,
            &[
                "update-ref",
                &format!("refs/pikka/runs/{}/base", r.id),
                &r.start,
            ],
        )
        .await
        .map_err(vcs)?;
        save(&db, &mut r)?;
        return Ok(json!({"run":r}));
    }
    let mut r = all(&db)?
        .into_iter()
        .find(|r| r.id == v["id"] && r.rev == v["rev"])
        .ok_or(fail("Run changed. Refresh before continuing."))?;
    if op == "import" && r.jobs.is_empty() {
        let dir = path(
            repo,
            r.planner
                .name
                .as_deref()
                .ok_or(fail("Start the planner first."))?,
        )
        .await?;
        return Ok(json!({"steps":read_plan(&dir)?}));
    }
    let result = act(repo, &mut r, &v, op, &mut db).await;
    remember(&mut r);
    save(&db, &mut r)?;
    result?;
    Ok(json!({"run":r}))
}

#[cfg(test)]
#[path = "pipeline_tests.rs"]
mod tests;
