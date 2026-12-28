//! A small shell around the page: it opens the window and saves files. Everything else is in ../src.

use std::io::Write;

use base64::{Engine, engine::general_purpose::STANDARD};
use tauri::AppHandle;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![save_file])
        .run(tauri::generate_context!())
        .expect("the window could not be opened");
}
