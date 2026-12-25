fn main() {
    // sqlx::migrate! embeds migrations at compile time. A new file need not
    // change any Rust source, so Cargo must watch the directory too.
    println!("cargo:rerun-if-changed=migrations");
}
