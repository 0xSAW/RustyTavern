use std::env;
use std::fs;
use std::path::Path;

fn main() {
    let manifest_dir = env::var("CARGO_MANIFEST_DIR").unwrap();
    let presets_dir = Path::new(&manifest_dir).join("presets");
    let out_dir = env::var("OUT_DIR").unwrap();
    let dest_path = Path::new(&out_dir).join("bundled_presets.rs");

    println!("cargo:rerun-if-changed=presets");

    let mut entries = Vec::new();
    for category in [
        "context",
        "instruct",
        "sysprompt",
        "reasoning",
        "textgen",
        "openai",
    ] {
        let cat_dir = presets_dir.join(category);
        if !cat_dir.exists() {
            continue;
        }
        let mut files: Vec<_> = fs::read_dir(&cat_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
            .collect();
        files.sort();
        for path in files {
            let file_name = path.file_name().unwrap().to_string_lossy().into_owned();
            let abs_path = fs::canonicalize(&path).unwrap();
            let abs_str = abs_path
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_string();
            entries.push(format!(
                "    ({:?}, {:?}, include_str!({:?})),",
                category, file_name, abs_str
            ));
        }
    }

    let generated = format!(
        "pub static BUNDLED_PRESETS: &[(&str, &str, &str)] = &[\n{}\n];\n",
        entries.join("\n")
    );
    fs::write(dest_path, generated).unwrap();
}
