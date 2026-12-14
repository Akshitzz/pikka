use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::{
    io::{self, Error},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    time::timeout,
};

const DATA: u8 = 0;
const CREDIT: u8 = 1;
const CLOSE: u8 = 2;
const RESIZE: u8 = 3;

pub async fn serve(mut socket: WebSocket, key: String, name: String) {
    let Ok(Some(Ok(Message::Text(auth)))) = timeout(Duration::from_secs(10), socket.recv()).await
    else {
        return;
    };
    if auth.as_str() != key {
        let _ = socket
            .send(Message::Text("Invalid workspace key".into()))
            .await;
        return;
    }
    if let Err(e) = bridge(&mut socket, &name).await {
        eprintln!("Terminal bridge: {e}");
        let _ = socket
            .send(Message::Text(
                "Unable to attach. Check hc and the daemon console.".into(),
            ))
            .await;
    }
}

// hc generation 1: little-endian channel, kind, length, payload.
async fn send(
    writer: &mut (impl AsyncWrite + Unpin),
    channel: u32,
    kind: u8,
    bytes: &[u8],
) -> io::Result<()> {
    let mut frame = Vec::with_capacity(9 + bytes.len());
    frame.extend(channel.to_le_bytes());
    frame.push(kind);
    frame.extend((bytes.len() as u32).to_le_bytes());
    frame.extend(bytes);
    writer.write_all(&frame).await
}

async fn read(reader: &mut (impl AsyncRead + Unpin)) -> io::Result<(u32, u8, Vec<u8>)> {
    let channel = reader.read_u32_le().await?;
    let kind = reader.read_u8().await?;
    let len = reader.read_u32_le().await?;
    if len > 16 * 1024 * 1024 {
        return Err(Error::other("Oversized hc frame"));
    }
    let mut data = vec![0; len as usize];
    reader.read_exact(&mut data).await?;
    Ok((channel, kind, data))
}

async fn bridge(socket: &mut WebSocket, name: &str) -> io::Result<()> {
    let address = crate::sessions::address(name).await?;
    attach(socket, &address).await
}
pub(crate) async fn attach(socket: &mut WebSocket, address: &str) -> io::Result<()> {
    let mut child = crate::command("hc")
        .arg("connect")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    input
        .write_all(
            b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"hello\",\"params\":{\"framed\":true}}\n",
        )
        .await?;
    let mut hello = String::new();
    output.read_line(&mut hello).await?;
    if !serde_json::from_str::<Value>(&hello)?["result"].is_object() {
        return Err(Error::other("hc handshake failed"));
    }
    let request = json!({"jsonrpc":"2.0","id":2,"method":"terminal.attach","params":{"terminal":address,"cols":100,"rows":28,"history":500}});
    send(&mut input, 0, DATA, &serde_json::to_vec(&request)?).await?;
    let (0, DATA, reply) = read(&mut output).await? else {
        return Err(Error::other("Unexpected attach reply"));
    };
    let response: Value = serde_json::from_slice(&reply)?;
    let channel = response["result"]["channel"]
        .as_u64()
        .filter(|c| *c > 0)
        .ok_or_else(|| Error::other(format!("Attach failed: {}", response["error"])))?
        as u32;
    socket
        .send(Message::Text("ready".into()))
        .await
        .map_err(Error::other)?;
    loop {
        // Keep partial frame reads alive across keystrokes.
        let pending = read(&mut output);
        tokio::pin!(pending);
        let (id, kind, bytes) = loop {
            tokio::select! {
                frame=&mut pending=>break frame?,
                msg=socket.recv()=>match msg{
                    Some(Ok(Message::Binary(data)))=>send(&mut input,channel,DATA,&data).await?,
                    Some(Ok(Message::Text(size)))=>{
                        let [cols,rows]:[u16;2]=serde_json::from_str(&size)?;
                        let dims=[cols.clamp(2,500).to_le_bytes(),rows.clamp(1,200).to_le_bytes()].concat();
                        send(&mut input,channel,RESIZE,&dims).await?;
                    }
                    Some(Ok(Message::Ping(_)|Message::Pong(_)))=>{},
                    _=>return Ok(()),
                }
            }
        };
        if id != channel {
            continue;
        }
        match kind {
            DATA => {
                let count = (bytes.len() as u32).to_le_bytes();
                socket
                    .send(Message::Binary(bytes.into()))
                    .await
                    .map_err(Error::other)?;
                send(&mut input, channel, CREDIT, &count).await?;
            }
            CLOSE => return Ok(()),
            _ => {}
        }
    }
}

#[tokio::test]
async fn frame_round_trip() {
    let mut frame = Vec::new();
    send(&mut frame, 513, RESIZE, &[80, 0, 24, 0])
        .await
        .unwrap();
    assert_eq!(frame, [1, 2, 0, 0, 3, 4, 0, 0, 0, 80, 0, 24, 0]);
    assert_eq!(
        read(&mut frame.as_slice()).await.unwrap(),
        (513, RESIZE, vec![80, 0, 24, 0])
    );
}
