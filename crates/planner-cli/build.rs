use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn assets(root: &Path, folder: &Path, found: &mut Vec<(String, PathBuf)>) {
    let entries = fs::read_dir(folder).unwrap_or_else(|e| panic!("{}: {e}", folder.display()));
    for entry in entries {
        let path = entry.expect("a readable entry").path();
        if path.is_dir() {
            assets(root, &path, found);
        } else {
            let name = path
                .strip_prefix(root)
                .expect("inside the assets")
                .components()
                .map(|part| part.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            found.push((name, path));
        }
    }
}

fn main() {
    let manifest =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"));
    let wanted = manifest.join("../../dist-ops");
    let ops = fs::canonicalize(&wanted).unwrap_or_else(|_| {
        panic!(
            "{} is missing: run `npm run build:ops` first.",
            wanted.display()
        )
    });
    println!("cargo:rerun-if-changed={}", ops.display());
    let mut found = Vec::new();
    assets(&ops.join("assets"), &ops.join("assets"), &mut found);
    found.sort();
    let mut code = format!("pub const OPS: &str = include_str!({:?});\npub const COMMANDS: &str = include_str!({:?});\npub static ASSETS: &[(&str, &[u8])] = &[\n", ops.join("ops.mjs"), ops.join("commands.json"));
    for (name, path) in &found {
        code += &format!("    ({name:?}, include_bytes!({path:?})),\n");
    }
    code += "];\n";
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR")).join("embedded.rs"),
        code,
    )
    .expect("OUT_DIR is writable");
}
