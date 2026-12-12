use tauri::Manager;

/// Writes an exported report to the Downloads folder, never over an existing file.
/// Returns the file name used.
#[tauri::command]
fn save_export(app: tauri::AppHandle, name: String, contents: String) -> Result<String, String> {
    let stem = name.strip_suffix(".csv").unwrap_or(&name);
    if stem.is_empty() || !stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("That file name can't be used.".into());
    }
    let folder = app.path().download_dir().map_err(|e| e.to_string())?;
    for n in 1..1000 {
        let file = if n == 1 { format!("{stem}.csv") } else { format!("{stem}-{n}.csv") };
        match std::fs::File::create_new(folder.join(&file)) {
            Ok(mut out) => {
                use std::io::Write;
                return out.write_all(contents.as_bytes()).map(|_| file).map_err(|e| e.to_string());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("There are too many exports with this name in Downloads.".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![save_export])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
