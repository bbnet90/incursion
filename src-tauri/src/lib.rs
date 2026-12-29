//! A small shell around the page: it opens the window and saves files. Everything else is in ../src.

use std::io::Write;

use base64::{Engine, engine::general_purpose::STANDARD};
use tauri::{AppHandle, Manager, path::BaseDirectory};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

/// Asks where to put the file and writes it there. `data` is base64, because Android cannot
/// send plain bytes from the page. The answer is false if the person cancelled.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, data: String) -> Result<bool, String> {
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    // Only a name, never a folder
    let name = name.rsplit(['/', '\\']).next().unwrap_or("design").to_owned();
    let Some(target) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app.fs().open(target, options).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    Ok(true)
}

fn read_part(app: &AppHandle) -> Result<Vec<u8>, String> {
    let file = app.path().resolve("remover.js", BaseDirectory::Resource).map_err(|e| e.to_string())?;
    let bytes = app.fs().read(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    // To read it, Android unpacks it into the cache. Nobody needs those 57 MB afterwards.
    if let Ok(cache) = app.path().app_cache_dir() { let _ = std::fs::remove_file(cache.join("_assets/remover.js")); }
    Ok(bytes)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // The background remover is 60 MB. On Android the program is in the APK once for every kind of
        // processor, so the remover lies beside it and is read only when somebody uses it.
        .register_asynchronous_uri_scheme_protocol("parts", |context, request, responder| {
            let app = context.app_handle().clone();
            let wanted = request.uri().path() == "/remover.js";
            std::thread::spawn(move || {
                let found = wanted.then(|| read_part(&app)).and_then(|r| r.map_err(|e| eprintln!("remover.js: {e}")).ok());
                let answer = tauri::http::Response::builder().header("Content-Type", "text/javascript");
                let answer = match found { Some(bytes) => answer.status(200).body(bytes), None => answer.status(404).body(vec![]) };
                if let Ok(answer) = answer { responder.respond(answer); }
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![save_file])
        .run(tauri::generate_context!())
        .expect("the window could not be opened");
}
