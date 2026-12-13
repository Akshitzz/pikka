use serde::Serialize;

#[derive(Serialize)]
pub struct Status {
    version: u8,
    service: &'static str,
    status: &'static str,
}

pub fn status() -> Status {
    Status {
        version: 1,
        service: "pikka-daemon",
        status: "online",
    }
}

#[test]
fn matches_wire_example() {
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../../protocol/status.json")).unwrap();
    assert_eq!(serde_json::to_value(status()).unwrap(), expected);
}
