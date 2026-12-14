use axum::{Json, Router, http::Method, routing::get};
use tower_http::cors::CorsLayer;

mod review;
mod sessions;
mod terminal;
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
fn router(key: String) -> Router {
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
        .route("/v1/terminal/{name}", get(upgrade))
        .with_state(key)
        .layer(cors)
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let port = std::env::var("PIKKA_PORT")
        .unwrap_or_else(|_| "4317".into())
        .parse::<u16>()
        .expect("Invalid PIKKA_PORT");
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("Pikka listening on http://127.0.0.1:{port}");
    let key = format!("{:032x}", rand::random::<u128>());
    println!("Workspace key (private, grants shell access): {key}");
    axum::serve(listener, router(key)).await
}

#[tokio::test]
async fn web_client_can_read_status() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server =
        tokio::spawn(async move { axum::serve(listener, router("test".into())).await.unwrap() });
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
