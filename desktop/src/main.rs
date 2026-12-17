#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use mob_deep::{Item, Prefs};
use rusqlite::Connection;
use serde_json::Value;
use std::sync::Mutex;
use tauri::State;

type Library = Mutex<Connection>;

fn with_db<T>(db: &Library, operation: impl FnOnce(&mut Connection)->mob_deep::Result<T>) -> Result<T,String> {
    let mut conn=db.lock().map_err(|_| "Library unavailable".to_owned())?;
    operation(&mut conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_library(db: State<'_, Library>) -> Result<Value,String> {
    with_db(db.inner(),mob_deep::load)
}

#[tauri::command]
fn save_library(db: State<'_, Library>,expected: i64,prefs: Prefs,upserts: Vec<Item>,removed: Vec<String>) -> Result<(),String> {
    with_db(db.inner(),|c|mob_deep::commit(c,expected,prefs,upserts,removed))
}

#[tauri::command]
fn add_preview(db: State<'_, Library>, id: String, url: String) -> Result<(),String> {
    with_db(db.inner(),|c|mob_deep::seed_image(c,&id,&url))
}

fn main() {
    let db=mob_deep::open_writer().expect("Cannot open Mob-Deep library");
    tauri::Builder::default()
        .manage(Mutex::new(db))
        .invoke_handler(tauri::generate_handler![open_library,save_library,add_preview])
        .run(tauri::generate_context!())
        .expect("Cannot launch Mob-Deep Desktop");
}
