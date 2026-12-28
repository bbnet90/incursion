// The desktop window. On Android the system starts run() in lib.rs by itself.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tasarim_atolyesi_lib::run()
}
