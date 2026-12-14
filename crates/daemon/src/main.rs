#[tokio::main]
async fn main() -> std::io::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("devices") {
        return pikka_daemon::device_cli(&std::env::args().skip(2).collect::<Vec<_>>());
    }
    let port = std::env::var("PIKKA_PORT")
        .unwrap_or_else(|_| "4317".into())
        .parse::<u16>()
        .expect("Invalid PIKKA_PORT");
    let listener = std::net::TcpListener::bind(("127.0.0.1", port))?;
    println!("Pikka listening on http://127.0.0.1:{port}");
    let key = pikka_daemon::new_key();
    println!("Workspace key (private, grants shell access): {key}");
    pikka_daemon::serve(listener, key).await
}
