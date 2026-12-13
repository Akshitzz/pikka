use axum::{Json, Router, http::Method, routing::get};
use tower_http::cors::CorsLayer;

fn router() -> Router {
    let cors = CorsLayer::new().allow_methods([Method::GET]).allow_origin([
        "http://127.0.0.1:3000".parse().unwrap(),
        "http://tauri.localhost".parse().unwrap(),
        "tauri://localhost".parse().unwrap(),
    ]);
    Router::new()
        .route("/v1/status", get(async || Json(pikka_protocol::status())))
        .layer(cors)
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:4317").await?;
    println!("Pikka listening on http://127.0.0.1:4317");
    axum::serve(listener, router()).await
}

#[tokio::test]
async fn web_client_can_read_status() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, router()).await.unwrap() });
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
