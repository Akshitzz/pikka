#[tokio::main]
async fn main() -> std::io::Result<()> {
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
