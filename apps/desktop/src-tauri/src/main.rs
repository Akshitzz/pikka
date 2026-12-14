#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rfd::{AsyncFileDialog, AsyncMessageDialog, MessageButtons, MessageDialogResult};
use tauri::{
    Manager, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_notification::NotificationExt;

struct Embedded(Option<String>);

#[tauri::command]
fn embedded(state: tauri::State<'_, Embedded>) -> bool {
    state.0.is_some()
}

#[tauri::command]
async fn unlock_desktop(state: tauri::State<'_, Embedded>) -> Result<String, String> {
    let key = state
        .0
        .clone()
        .ok_or("This workspace uses an external daemon.")?;
    let answer = AsyncMessageDialog::new()
        .set_title("Unlock Pikka")
        .set_description(
            "Allow this Pikka window to control local terminals, tasks and Git repositories?",
        )
        .set_buttons(MessageButtons::OkCancel)
        .show()
        .await;
    if answer != MessageDialogResult::Ok {
        return Err("Workspace remains locked.".into());
    }
    Ok(key)
}

#[tauri::command]
async fn pick_folder() -> Option<String> {
    let folder = AsyncFileDialog::new()
        .set_title("Choose a Git working directory")
        .pick_folder()
        .await?;
    folder.path().to_str().map(str::to_owned)
}

#[tauri::command]
fn native_alert(app: tauri::AppHandle, test: bool) -> Result<(), String> {
    let body = if test {
        "Agent alerts are enabled for this workspace."
    } else {
        "An agent needs your input. Open Pikka to respond."
    };
    app.notification()
        .builder()
        .title("Pikka")
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

fn show(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            embedded,
            unlock_desktop,
            pick_folder,
            native_alert
        ])
        .setup(|app| {
            let key = match std::net::TcpListener::bind(("127.0.0.1", 4317)) {
                Ok(listener) => {
                    let key = pikka_daemon::new_key();
                    tauri::async_runtime::spawn(pikka_daemon::serve(listener, key.clone()));
                    Some(key)
                }
                Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => None,
                Err(e) => return Err(e.into()),
            };
            app.manage(Embedded(key));
            let open = MenuItem::with_id(app, "open", "Open Pikka", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Pikka", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::with_id("pikka")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Pikka · Agent workspace")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show(tray.app_handle());
                    }
                })
                .build(app)?;
            #[cfg(debug_assertions)]
            if std::env::args().any(|arg| arg == "--check-desktop") {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    use std::{thread::sleep, time::Duration};
                    let check = || -> Result<(), String> {
                        let window = handle.get_webview_window("main").ok_or("Missing window")?;
                        let _tray = handle.tray_by_id("pikka").ok_or("Missing tray")?;
                        sleep(Duration::from_secs(2));
                        window.close().map_err(|e| e.to_string())?;
                        sleep(Duration::from_millis(800));
                        if window.is_visible().unwrap_or(true) {
                            return Err("Close did not hide window".into());
                        }
                        show(&handle);
                        sleep(Duration::from_millis(800));
                        if !window.is_visible().unwrap_or(false) {
                            return Err("Could not restore window".into());
                        }
                        println!("Tray registered, close and restore passed");
                        native_alert(handle.clone(), true)?;
                        println!("Native notification submitted");
                        Ok(())
                    };
                    let result = check();
                    if let Err(ref message) = result {
                        eprintln!("Desktop check failed: {message}")
                    }
                    handle.exit(i32::from(result.is_err()));
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.hide().is_ok()
            {
                api.prevent_close();
            }
        })
        .run(tauri::generate_context!())
        .expect("could not start Pikka");
}
