use super::*;
fn item(title: &str, needs: Vec<usize>) -> Spec {
    Spec {
        title: title.into(),
        brief: "Work".into(),
        kind: "codex".into(),
        needs,
    }
}
#[test]
fn rejects_cycles_bad_tools_and_invalid_dependency_lists() {
    assert!(validate(&[item("A", vec![0])]).is_err());
    assert!(validate(&[item("A", vec![1]), item("B", vec![0])]).is_err());
    assert!(validate(&[item("A", vec![]), item("B", vec![0, 0])]).is_err());
    let mut cmd = item("A", vec![]);
    cmd.kind = "shell".into();
    assert!(validate(&[cmd]).is_err());
}
#[test]
fn revisions_invalidate_only_downstream_steps_and_final_review() {
    let mut r = Run {
        id: "a".into(),
        rev: 0,
        objective: "Test".into(),
        base: "main".into(),
        start: "base".into(),
        lead: "codex".into(),
        planner: Job::default(),
        specs: vec![
            item("UI", vec![]),
            item("API", vec![]),
            item("Tests", vec![0, 1]),
            item("Docs", vec![2]),
        ],
        jobs: vec![Job::default(); 4],
        reviewer: Job::default(),
        history: vec![],
        released: false,
        completed: false,
    };
    validate(&r.specs).unwrap();
    assert!(r.ready(0) && r.ready(1) && !r.ready(2) && !r.ready(3));
    for i in 0..4 {
        assert!(r.ready(i));
        r.jobs[i].name = Some(format!("worker{i}"));
        r.jobs[i].result = Some(format!("commit{i}"));
    }
    r.reviewer.name = Some("review".into());
    r.released = true;
    remember(&mut r);
    r.invalidate(0, "Fix the theme".into());
    assert!(!r.released && r.reviewer.name.is_none());
    assert_eq!(r.jobs[0].note, "Fix the theme");
    assert_eq!(r.jobs[1].result.as_deref(), Some("commit1"));
    assert!(r.jobs[2].name.is_none() && r.jobs[3].name.is_none());
    assert_eq!(r.history.len(), 5);
    assert!(!r.ready(2));
}
#[tokio::test]
async fn encrypted_runs_reopen_and_stale_requests_fail() {
    let repo = std::env::temp_dir().join(format!("pikka-run-{}", crate::new_key()));
    std::fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-b", "main"]).await.unwrap();
    git(
        &repo,
        &[
            "-c",
            "user.name=Pikka",
            "-c",
            "user.email=local@example.invalid",
            "commit",
            "--allow-empty",
            "--no-gpg-sign",
            "-m",
            "fixture",
        ],
    )
    .await
    .unwrap();
    let r = handle(
        &repo,
        json!({"op":"create","objective":"Test objective XYZ","base":"main","lead":"claude"}),
    )
    .await
    .unwrap();
    let r = &r["run"];
    let save = json!({"op":"save","id":r["id"],"rev":r["rev"],"steps":[item("API",vec![]),item("Tests",vec![0])]});
    handle(&repo, save.clone()).await.unwrap();
    assert!(handle(&repo, save).await.is_err());
    let listing = handle(&repo, json!({"op":"list"})).await.unwrap();
    assert_eq!(listing["runs"][0]["specs"][1]["needs"], json!([0]));
    assert!(
        !String::from_utf8_lossy(&std::fs::read(repo.join(".git/pikka-runs.sqlite3")).unwrap())
            .contains("Test objective XYZ")
    );
    std::fs::remove_dir_all(repo).unwrap();
}
