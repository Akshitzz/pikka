use axum::{Json, Router, http::Method, routing::get};
use tower_http::cors::CorsLayer;

mod background;
mod legacy;
mod monitor;
mod pipeline;
mod remote;
pub use remote::device_cli;
mod repositories;
mod review;
mod sessions;
mod tasks;
mod terminal;
mod vault;
mod worktrees;
use axum::{
    extract::{State, WebSocketUpgrade},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
const ORIGINS: [&str; 3] = [
    "http://127.0.0.1:3000",
    "http://tauri.localhost",
    "tauri://localhost",
];
fn allowed(headers: &HeaderMap) -> bool {
    headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|origin| ORIGINS.contains(&origin))
}
async fn upgrade(
    State(key): State<String>,
    axum::extract::Path(name): axum::extract::Path<String>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    if !allowed(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(1024 * 1024)
        .on_upgrade(move |socket| terminal::serve(socket, key, name))
}
async fn events(
    State(key): State<String>,
    axum::Extension(background): axum::Extension<background::Background>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    if !allowed(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(128)
        .on_upgrade(move |socket| async move { background.serve(socket, key).await })
}
fn router(key: String, network: remote::Network) -> Router {
    let cors = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([
            axum::http::header::AUTHORIZATION,
            axum::http::header::CONTENT_TYPE,
        ])
        .allow_origin(ORIGINS.map(|origin| origin.parse().unwrap()));
    Router::new()
        .route("/v1/status", get(async || Json(pikka_protocol::status())))
        .route("/v1/sessions", axum::routing::post(sessions::manage))
        .route("/v1/devices", axum::routing::post(remote::admin))
        .layer(axum::Extension(network))
        .route("/v1/events", get(events))
        .route("/v1/terminal/{name}", get(upgrade))
        .layer(axum::Extension(background::Background::start()))
        .with_state(key)
        .layer(cors)
}

#[tokio::test]
async fn web_client_can_read_status() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        axum::serve(listener, router("test".into(), Default::default()))
            .await
            .unwrap()
    });
    let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
    client.write_all(b"GET /v1/status HTTP/1.1\r\nHost: localhost\r\nOrigin: http://127.0.0.1:3000\r\nConnection: close\r\n\r\n").await.unwrap();
    let mut response = String::new();
    client.read_to_string(&mut response).await.unwrap();
    server.abort();
    assert!(response.starts_with("HTTP/1.1 200"));
    assert!(response.contains("access-control-allow-origin: http://127.0.0.1:3000"));
    let body = response.split_once("\r\n\r\n").unwrap().1;
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../../protocol/status.json")).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(body).unwrap(),
        expected
    );
}

pub fn new_key() -> String {
    format!("{:032x}", rand::random::<u128>())
}
pub async fn serve(listener: std::net::TcpListener, key: String) -> std::io::Result<()> {
    listener.set_nonblocking(true)?;
    let listener = tokio::net::TcpListener::from_std(listener)?;
    let network = remote::start().await?;
    axum::serve(listener, router(key, network)).await
}
fn command(exe: &str) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(exe);
    command.kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW for the desktop host.
    command
}
