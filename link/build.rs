//! Gives the program its icons, version details and Windows settings.
fn main() {
    println!("cargo:rerun-if-changed=assets");
    if std::env::var("CARGO_CFG_WINDOWS").is_ok() {
        winresource::WindowsResource::new()
            .set_icon_with_id("assets/app.ico", "1")
            .set_icon_with_id("assets/trouble.ico", "2")
            .set("ProductName", "Cobalt Link")
            .set("FileDescription", "Cobalt Link")
            .set("OriginalFilename", "cobalt-link.exe")
            .set_manifest_file("assets/app.manifest")
            .compile()
            .expect("couldn't add the icons");
    }
}
