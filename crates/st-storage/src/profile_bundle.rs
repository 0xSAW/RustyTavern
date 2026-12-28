//! Full RustyTavern user-profile export & import bundle support.
//!
//! Packages custom characters, custom/modified presets (deduplicating bundled
//! defaults), custom formatting, lorebooks, custom backgrounds (deduplicating by
//! content & filename), personas, groups, embedded images, and all chats along
//! with their Story Summaries, Quick Memories, highlights, and ghost states.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use st_domain::png::read_card_from_png;
use st_domain::{AdvancedFormattingConfig, ChatTranscript, WorldInfoBook};

use crate::{
    AppSettings, BUNDLED_PRESETS, PRESET_CATEGORIES, StorageError, TagDef, UiState, UserStore,
    atomic_write, image_mime_for_path, sanitize_segment,
};

pub const PROFILE_BUNDLE_FORMAT: &str = "rustytavern-profile";
pub const PROFILE_BUNDLE_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedBinaryFile {
    pub rel_path: String,
    pub data_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedTextFile {
    pub rel_path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedPreset {
    pub category: String,
    pub file_name: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileBundle {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub source_handle: String,
    #[serde(default)]
    pub settings: Option<AppSettings>,
    #[serde(default)]
    pub formatting: Option<AdvancedFormattingConfig>,
    #[serde(default)]
    pub ui_state: Option<UiState>,
    #[serde(default)]
    pub custom_presets: Vec<ExportedPreset>,
    #[serde(default)]
    pub characters: Vec<ExportedBinaryFile>,
    #[serde(default)]
    pub personas: Vec<ExportedBinaryFile>,
    #[serde(default)]
    pub lorebooks: Vec<ExportedTextFile>,
    #[serde(default)]
    pub backgrounds: Vec<ExportedBinaryFile>,
    #[serde(default)]
    pub chats: Vec<ExportedTextFile>,
    #[serde(default)]
    pub chat_archive: Vec<crate::archive::ArchiveRecord>,
    #[serde(default)]
    pub groups: Vec<ExportedTextFile>,
    #[serde(default)]
    pub images: Vec<ExportedBinaryFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileExportOptions {
    #[serde(default = "default_true")]
    pub include_characters: bool,
    #[serde(default = "default_true")]
    pub include_presets: bool,
    #[serde(default = "default_true")]
    pub include_formatting: bool,
    #[serde(default = "default_true")]
    pub include_lorebooks: bool,
    #[serde(default = "default_true")]
    pub include_backgrounds: bool,
    #[serde(default = "default_true")]
    pub include_personas: bool,
    #[serde(default = "default_true")]
    pub include_chats: bool,
    #[serde(default = "default_true")]
    pub include_settings: bool,
}

impl Default for ProfileExportOptions {
    fn default() -> Self {
        Self {
            include_characters: true,
            include_presets: true,
            include_formatting: true,
            include_lorebooks: true,
            include_backgrounds: true,
            include_personas: true,
            include_chats: true,
            include_settings: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileImportOptions {
    #[serde(default = "default_true")]
    pub overwrite_existing: bool,
    #[serde(default = "default_true")]
    pub import_characters: bool,
    #[serde(default = "default_true")]
    pub import_presets: bool,
    #[serde(default = "default_true")]
    pub import_formatting: bool,
    #[serde(default = "default_true")]
    pub import_lorebooks: bool,
    #[serde(default = "default_true")]
    pub import_backgrounds: bool,
    #[serde(default = "default_true")]
    pub import_personas: bool,
    #[serde(default = "default_true")]
    pub import_chats: bool,
    #[serde(default = "default_true")]
    pub import_settings: bool,
}

impl Default for ProfileImportOptions {
    fn default() -> Self {
        Self {
            overwrite_existing: true,
            import_characters: true,
            import_presets: true,
            import_formatting: true,
            import_lorebooks: true,
            import_backgrounds: true,
            import_personas: true,
            import_chats: true,
            import_settings: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProfileBundleSummary {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub source_handle: String,
    pub characters: usize,
    pub custom_presets: usize,
    pub has_formatting: bool,
    pub has_settings: bool,
    pub lorebooks: usize,
    pub backgrounds: usize,
    pub personas: usize,
    pub chats: usize,
    pub groups: usize,
    pub images: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProfileImportReport {
    pub characters_imported: usize,
    pub presets_imported: usize,
    pub presets_skipped_defaults: usize,
    pub formatting_applied: bool,
    pub settings_applied: bool,
    pub lorebooks_imported: usize,
    pub backgrounds_imported: usize,
    pub backgrounds_skipped_duplicates: usize,
    pub personas_imported: usize,
    pub chats_imported: usize,
    pub groups_imported: usize,
    pub images_imported: usize,
    pub warnings: Vec<String>,
}

fn default_true() -> bool {
    true
}

/// Checks whether a preset `(category, file_name, payload)` is structurally identical
/// to one of the bundled presets so defaults are never duplicated across exports/imports.
pub fn is_bundled_preset_identical(category: &str, file_name: &str, candidate: &Value) -> bool {
    let lower_file = file_name.to_ascii_lowercase();
    for (cat, bundled_file, raw) in BUNDLED_PRESETS {
        if *cat != category {
            continue;
        }
        let same_name = bundled_file.eq_ignore_ascii_case(&lower_file);
        if let Ok(bundled_val) = serde_json::from_str::<Value>(raw) {
            if same_name && &bundled_val == candidate {
                return true;
            }
            // Also catch renamed duplicates like "Default (1).json" if payload is identical
            if &bundled_val == candidate {
                return true;
            }
        }
    }
    false
}

/// Sanitizes a relative bundle path (e.g. `subdir/file.png`) rejecting traversal or empty segments.
fn sanitize_rel_path(rel: &str) -> Result<PathBuf, StorageError> {
    let normalized = rel.replace('\\', "/");
    let mut out = PathBuf::new();
    let mut count = 0usize;
    for part in normalized.split('/') {
        let trimmed = part.trim();
        if trimmed.is_empty() || trimmed == "." {
            continue;
        }
        if trimmed == ".." || trimmed.contains(':') {
            return Err(StorageError::InvalidPath(rel.to_string()));
        }
        let seg = sanitize_segment(trimmed)?;
        out.push(seg);
        count += 1;
    }
    if count == 0 {
        return Err(StorageError::InvalidPath(rel.to_string()));
    }
    Ok(out)
}

fn collect_files_recursive(
    root: &Path,
    cur: &Path,
    out: &mut Vec<(String, PathBuf)>,
) -> Result<(), StorageError> {
    if !cur.is_dir() {
        return Ok(());
    }
    let mut entries: Vec<PathBuf> = fs::read_dir(cur)?
        .filter_map(|e| e.ok().map(|x| x.path()))
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect_files_recursive(root, &path, out)?;
        } else if path.is_file()
            && let Ok(rel) = path.strip_prefix(root)
        {
            let rel_str = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            out.push((rel_str, path));
        }
    }
    Ok(())
}

pub(crate) fn fnv1a_hash(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub(crate) struct ImageIndex {
    pub by_hash: HashMap<u64, Vec<(String, Vec<u8>)>>,
    pub by_lower_name: HashMap<String, String>,
}

/// Builds a fast `hash -> Vec<(file_name, bytes)>` & `lowercase_name -> actual_file_name`
/// index of all existing image files in `dir` for exact-content & case-insensitive deduplication.
pub(crate) fn index_existing_images(dir: &Path) -> ImageIndex {
    let mut by_hash: HashMap<u64, Vec<(String, Vec<u8>)>> = HashMap::new();
    let mut by_lower_name: HashMap<String, String> = HashMap::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() || image_mime_for_path(&p).is_none() {
                continue;
            }
            if let (Some(fname), Ok(bytes)) = (
                p.file_name()
                    .and_then(|s| s.to_str())
                    .map(ToOwned::to_owned),
                fs::read(&p),
            ) {
                let h = fnv1a_hash(&bytes);
                by_lower_name.insert(fname.to_ascii_lowercase(), fname.clone());
                by_hash.entry(h).or_default().push((fname, bytes));
            }
        }
    }
    ImageIndex {
        by_hash,
        by_lower_name,
    }
}

impl UserStore {
    pub fn inspect_profile_bundle(
        bundle: &ProfileBundle,
    ) -> Result<ProfileBundleSummary, StorageError> {
        if bundle.format != PROFILE_BUNDLE_FORMAT {
            return Err(StorageError::InvalidPath(format!(
                "Unsupported profile bundle format: {}",
                bundle.format
            )));
        }
        let ui_personas = bundle
            .ui_state
            .as_ref()
            .map(|u| u.personas.len())
            .unwrap_or(0);
        Ok(ProfileBundleSummary {
            format: bundle.format.clone(),
            version: bundle.version,
            exported_at: bundle.exported_at.clone(),
            source_handle: bundle.source_handle.clone(),
            characters: bundle.characters.len(),
            custom_presets: bundle.custom_presets.len(),
            has_formatting: bundle.formatting.is_some(),
            has_settings: bundle.settings.is_some(),
            lorebooks: bundle.lorebooks.len(),
            backgrounds: bundle.backgrounds.len(),
            personas: bundle.personas.len().max(ui_personas),
            chats: bundle.chats.len(),
            groups: bundle.groups.len(),
            images: bundle.images.len(),
        })
    }

    /// Exports the active profile into a portable `ProfileBundle` without any API secrets
    /// and without duplicating unchanged bundled presets.
    pub fn export_profile_bundle(
        &self,
        opts: &ProfileExportOptions,
    ) -> Result<ProfileBundle, StorageError> {
        let handle = self
            .user_root
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("default-user")
            .to_string();

        let settings = if opts.include_settings {
            Some(self.load_settings()?)
        } else {
            None
        };

        let formatting = if opts.include_formatting {
            Some(self.load_formatting()?)
        } else {
            None
        };

        let ui_state = if opts.include_formatting
            || opts.include_personas
            || opts.include_characters
            || opts.include_backgrounds
            || opts.include_chats
            || opts.include_settings
        {
            Some(self.load_ui_state()?)
        } else {
            None
        };

        let mut custom_presets = Vec::new();
        if opts.include_presets {
            for cat in PRESET_CATEGORIES {
                let dir = self.presets_dir().join(cat);
                if !dir.is_dir() {
                    continue;
                }
                let mut files: Vec<PathBuf> = fs::read_dir(&dir)?
                    .filter_map(|e| e.ok().map(|x| x.path()))
                    .filter(|p| {
                        p.is_file()
                            && p.extension()
                                .and_then(|s| s.to_str())
                                .is_some_and(|e| e.eq_ignore_ascii_case("json"))
                    })
                    .collect();
                files.sort();
                for path in files {
                    let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
                        continue;
                    };
                    let Ok(raw) = fs::read_to_string(&path) else {
                        continue;
                    };
                    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
                        continue;
                    };
                    // Skip unmodified bundled presets so defaults are never duplicated
                    if is_bundled_preset_identical(cat, fname, &val) {
                        continue;
                    }
                    custom_presets.push(ExportedPreset {
                        category: (*cat).to_string(),
                        file_name: fname.to_string(),
                        payload: val,
                    });
                }
            }
        }

        let mut characters = Vec::new();
        if opts.include_characters && self.characters_dir().is_dir() {
            let mut entries: Vec<PathBuf> = fs::read_dir(self.characters_dir())?
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| {
                    p.is_file()
                        && p.extension()
                            .and_then(|s| s.to_str())
                            .is_some_and(|e| e.eq_ignore_ascii_case("png"))
                })
                .collect();
            entries.sort();
            for p in entries {
                if let (Some(fname), Ok(bytes)) =
                    (p.file_name().and_then(|s| s.to_str()), fs::read(&p))
                {
                    characters.push(ExportedBinaryFile {
                        rel_path: fname.to_string(),
                        data_b64: BASE64.encode(bytes),
                    });
                }
            }
        }

        let mut personas = Vec::new();
        if opts.include_personas && self.personas_dir().is_dir() {
            let mut entries: Vec<PathBuf> = fs::read_dir(self.personas_dir())?
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| p.is_file() && image_mime_for_path(p).is_some())
                .collect();
            entries.sort();
            for p in entries {
                if let (Some(fname), Ok(bytes)) =
                    (p.file_name().and_then(|s| s.to_str()), fs::read(&p))
                {
                    personas.push(ExportedBinaryFile {
                        rel_path: fname.to_string(),
                        data_b64: BASE64.encode(bytes),
                    });
                }
            }
        }

        let mut lorebooks = Vec::new();
        if opts.include_lorebooks && self.worlds_dir().is_dir() {
            let mut entries: Vec<PathBuf> = fs::read_dir(self.worlds_dir())?
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| {
                    p.is_file()
                        && p.extension()
                            .and_then(|s| s.to_str())
                            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
                })
                .collect();
            entries.sort();
            for p in entries {
                if let (Some(fname), Ok(raw)) = (
                    p.file_name().and_then(|s| s.to_str()),
                    fs::read_to_string(&p),
                ) {
                    lorebooks.push(ExportedTextFile {
                        rel_path: fname.to_string(),
                        content: raw,
                    });
                }
            }
        }

        let mut backgrounds = Vec::new();
        if opts.include_backgrounds && self.backgrounds_dir().is_dir() {
            let mut entries: Vec<PathBuf> = fs::read_dir(self.backgrounds_dir())?
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| p.is_file() && image_mime_for_path(p).is_some())
                .collect();
            entries.sort();
            for p in entries {
                if let (Some(fname), Ok(bytes)) =
                    (p.file_name().and_then(|s| s.to_str()), fs::read(&p))
                {
                    backgrounds.push(ExportedBinaryFile {
                        rel_path: fname.to_string(),
                        data_b64: BASE64.encode(bytes),
                    });
                }
            }
        }

        let mut chats = Vec::new();
        if opts.include_chats {
            let mut rel_files = Vec::new();
            collect_files_recursive(&self.chats_dir(), &self.chats_dir(), &mut rel_files)?;
            for (rel_path, path) in rel_files {
                if !path
                    .extension()
                    .and_then(|s| s.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("jsonl"))
                {
                    continue;
                }
                if let Ok(content) = fs::read_to_string(&path) {
                    chats.push(ExportedTextFile { rel_path, content });
                }
            }
        }

        let mut groups = Vec::new();
        if (opts.include_chats || opts.include_characters) && self.groups_dir().is_dir() {
            let mut rel_files = Vec::new();
            collect_files_recursive(&self.groups_dir(), &self.groups_dir(), &mut rel_files)?;
            for (rel_path, path) in rel_files {
                if !path
                    .extension()
                    .and_then(|s| s.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("json"))
                {
                    continue;
                }
                if let Ok(content) = fs::read_to_string(&path) {
                    groups.push(ExportedTextFile { rel_path, content });
                }
            }
        }

        let mut images = Vec::new();
        if opts.include_characters || opts.include_chats {
            let mut rel_files = Vec::new();
            collect_files_recursive(&self.images_dir(), &self.images_dir(), &mut rel_files)?;
            for (rel_path, path) in rel_files {
                if let Ok(bytes) = fs::read(&path) {
                    images.push(ExportedBinaryFile {
                        rel_path,
                        data_b64: BASE64.encode(bytes),
                    });
                }
            }
        }

        Ok(ProfileBundle {
            format: PROFILE_BUNDLE_FORMAT.to_string(),
            version: PROFILE_BUNDLE_VERSION,
            exported_at: chrono::Utc::now().to_rfc3339(),
            source_handle: handle,
            settings,
            formatting,
            ui_state,
            custom_presets,
            characters,
            personas,
            lorebooks,
            backgrounds,
            chats,
            chat_archive: if opts.include_chats {
                self.archive_entries()?
            } else {
                vec![]
            },
            groups,
            images,
        })
    }

    /// Imports a `ProfileBundle` into this `UserStore`, ensuring bundled presets and
    /// duplicate backgrounds are never duplicated.
    pub fn import_profile_bundle(
        &self,
        bundle: &ProfileBundle,
        opts: &ProfileImportOptions,
        fallback_avatar_png: &[u8],
    ) -> Result<ProfileImportReport, StorageError> {
        if bundle.format != PROFILE_BUNDLE_FORMAT {
            return Err(StorageError::InvalidPath(format!(
                "Unsupported profile bundle format: {}",
                bundle.format
            )));
        }

        let mut report = ProfileImportReport::default();

        // 1. Custom Presets (deduplicate bundled defaults + existing case-insensitive names)
        if opts.import_presets {
            for item in &bundle.custom_presets {
                let Ok(cat_dir) = self.preset_category_dir(&item.category) else {
                    report.warnings.push(format!(
                        "Skipped unknown preset category: {}",
                        item.category
                    ));
                    continue;
                };
                let Ok(mut fname) = sanitize_segment(&item.file_name) else {
                    report.warnings.push(format!(
                        "Skipped invalid preset filename: {}",
                        item.file_name
                    ));
                    continue;
                };
                if !fname.to_ascii_lowercase().ends_with(".json") {
                    fname.push_str(".json");
                }
                if is_bundled_preset_identical(&item.category, &fname, &item.payload) {
                    report.presets_skipped_defaults += 1;
                    continue;
                }
                fs::create_dir_all(&cat_dir)?;

                // Match existing file case-insensitively so e.g. "Default.json" vs "default.json" never duplicates
                let existing_name = fs::read_dir(&cat_dir)?
                    .filter_map(|e| e.ok())
                    .filter_map(|e| e.file_name().into_string().ok())
                    .find(|n| n.eq_ignore_ascii_case(&fname));
                let target_name = existing_name.unwrap_or(fname);
                let target_path = cat_dir.join(&target_name);
                if target_path.exists() && !opts.overwrite_existing {
                    continue;
                }
                let json = serde_json::to_string_pretty(&item.payload)?;
                atomic_write(&target_path, json.as_bytes())?;
                report.presets_imported += 1;
            }
        }

        // 2. Backgrounds (deduplicate by exact byte content & case-insensitive filename)
        let mut bg_remap: BTreeMap<String, String> = BTreeMap::new();
        if opts.import_backgrounds {
            fs::create_dir_all(self.backgrounds_dir())?;
            let mut img_idx = index_existing_images(&self.backgrounds_dir());
            for item in &bundle.backgrounds {
                let Ok(fname) = sanitize_segment(&item.rel_path) else {
                    report.warnings.push(format!(
                        "Skipped invalid background path: {}",
                        item.rel_path
                    ));
                    continue;
                };
                let Ok(bytes) = BASE64.decode(item.data_b64.trim()) else {
                    report
                        .warnings
                        .push(format!("Skipped corrupted background base64: {fname}"));
                    continue;
                };
                let h = fnv1a_hash(&bytes);
                if let Some(bucket) = img_idx.by_hash.get(&h)
                    && let Some((existing_fname, _)) = bucket.iter().find(|(_, b)| b == &bytes)
                {
                    if existing_fname != &fname {
                        bg_remap.insert(fname, existing_fname.clone());
                    }
                    report.backgrounds_skipped_duplicates += 1;
                    continue;
                }
                let lower = fname.to_ascii_lowercase();
                let target_name = img_idx
                    .by_lower_name
                    .get(&lower)
                    .cloned()
                    .unwrap_or_else(|| fname.clone());
                let target = self.backgrounds_dir().join(&target_name);
                if target.exists() && !opts.overwrite_existing {
                    if target_name != fname {
                        bg_remap.insert(fname, target_name);
                    }
                    continue;
                }
                atomic_write(&target, &bytes)?;
                img_idx.by_lower_name.insert(lower, target_name.clone());
                img_idx
                    .by_hash
                    .entry(h)
                    .or_default()
                    .push((target_name.clone(), bytes));
                if target_name != fname {
                    bg_remap.insert(fname, target_name);
                }
                report.backgrounds_imported += 1;
            }
        }

        // 3. Lorebooks (worlds/)
        if opts.import_lorebooks {
            fs::create_dir_all(self.worlds_dir())?;
            for item in &bundle.lorebooks {
                let Ok(mut fname) = sanitize_segment(&item.rel_path) else {
                    report
                        .warnings
                        .push(format!("Skipped invalid lorebook path: {}", item.rel_path));
                    continue;
                };
                if !fname.to_ascii_lowercase().ends_with(".json") {
                    fname.push_str(".json");
                }
                if serde_json::from_str::<WorldInfoBook>(&item.content).is_err() {
                    report
                        .warnings
                        .push(format!("Skipped invalid lorebook JSON: {fname}"));
                    continue;
                }
                let target = self.worlds_dir().join(&fname);
                if target.exists() && !opts.overwrite_existing {
                    continue;
                }
                atomic_write(&target, item.content.as_bytes())?;
                report.lorebooks_imported += 1;
            }
        }

        // 4. Characters
        if opts.import_characters {
            fs::create_dir_all(self.characters_dir())?;
            let mut existing_names: HashMap<String, String> = fs::read_dir(self.characters_dir())?
                .filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .map(|n| (n.to_ascii_lowercase(), n))
                .collect();

            for item in &bundle.characters {
                let Ok(fname) = sanitize_segment(&item.rel_path) else {
                    report
                        .warnings
                        .push(format!("Skipped invalid character path: {}", item.rel_path));
                    continue;
                };
                let Ok(bytes) = BASE64.decode(item.data_b64.trim()) else {
                    report
                        .warnings
                        .push(format!("Skipped corrupted character base64: {fname}"));
                    continue;
                };
                if read_card_from_png(&bytes).is_err() {
                    report.warnings.push(format!(
                        "Skipped PNG without valid character card chunk: {fname}"
                    ));
                    continue;
                }
                let target_name = existing_names
                    .get(&fname.to_ascii_lowercase())
                    .cloned()
                    .unwrap_or_else(|| fname.clone());
                let target = self.characters_dir().join(&target_name);
                if target.exists() && !opts.overwrite_existing {
                    continue;
                }
                atomic_write(&target, &bytes)?;
                existing_names.insert(target_name.to_ascii_lowercase(), target_name);
                report.characters_imported += 1;
            }
        }

        // 5. Personas (avatars + UI state profiles)
        if opts.import_personas {
            fs::create_dir_all(self.personas_dir())?;
            for item in &bundle.personas {
                let Ok(fname) = sanitize_segment(&item.rel_path) else {
                    report.warnings.push(format!(
                        "Skipped invalid persona avatar path: {}",
                        item.rel_path
                    ));
                    continue;
                };
                let Ok(bytes) = BASE64.decode(item.data_b64.trim()) else {
                    continue;
                };
                let target = self.personas_dir().join(&fname);
                if target.exists() && !opts.overwrite_existing {
                    continue;
                }
                atomic_write(&target, &bytes)?;
                report.personas_imported += 1;
            }
        }

        // 6. Groups & Chats + Memories & Embedded Images
        if opts.import_chats || opts.import_characters {
            for item in &bundle.images {
                let Ok(rel) = sanitize_rel_path(&item.rel_path) else {
                    continue;
                };
                let Ok(bytes) = BASE64.decode(item.data_b64.trim()) else {
                    continue;
                };
                let target = self.images_dir().join(rel);
                if target.exists() && !opts.overwrite_existing {
                    continue;
                }
                atomic_write(&target, &bytes)?;
                report.images_imported += 1;
            }
        }

        if opts.import_chats {
            fs::create_dir_all(self.groups_dir())?;
            for item in &bundle.groups {
                let Ok(rel) = sanitize_rel_path(&item.rel_path) else {
                    continue;
                };
                if serde_json::from_str::<Value>(&item.content).is_err() {
                    continue;
                }
                let target = self.groups_dir().join(rel);
                if target.exists() && !opts.overwrite_existing {
                    continue;
                }
                atomic_write(&target, item.content.as_bytes())?;
                report.groups_imported += 1;
            }

            self.validate_entries(&bundle.chat_archive)?;
            let mut existing = self.archive_entries()?;
            let mut imported = HashSet::new();
            for item in &bundle.chats {
                let Ok(rel) = sanitize_rel_path(&item.rel_path) else {
                    report
                        .warnings
                        .push(format!("Skipped invalid chat path: {}", item.rel_path));
                    continue;
                };
                if ChatTranscript::from_jsonl(&item.content).is_err() {
                    report
                        .warnings
                        .push(format!("Skipped invalid chat JSONL: {}", item.rel_path));
                    continue;
                }
                let target = self.chats_dir().join(rel);
                if target.exists() && !opts.overwrite_existing {
                    continue;
                }
                atomic_write(&target, item.content.as_bytes())?;
                imported.insert(target);
                report.chats_imported += 1;
            }
            if !imported.is_empty() {
                existing.retain(|r| !r.session.path(self).is_ok_and(|p| imported.contains(&p)));
                for r in &bundle.chat_archive {
                    if imported.contains(&r.session.path(self)?) {
                        existing.push(r.clone())
                    }
                }
                self.write_archive(existing)?;
            }
        }

        // 7. Custom Formatting (`advanced_formatting.json`)
        if opts.import_formatting
            && let Some(fmt) = &bundle.formatting
        {
            self.save_formatting(fmt)?;
            report.formatting_applied = true;
        }

        // 8. Non-secret App Settings (`settings.json`)
        if opts.import_settings
            && let Some(imp_settings) = &bundle.settings
        {
            self.save_settings(imp_settings)?;
            report.settings_applied = true;
        }

        // 9. UI State (personas metadata, custom UI formatting, backgrounds map, tags, last_opened_chats)
        let _ = self.list_personas(fallback_avatar_png)?;
        let mut ui = self.load_ui_state()?;
        if let Some(imp_ui) = &bundle.ui_state {
            if opts.import_personas {
                let mut merged_personas = if opts.overwrite_existing {
                    Vec::new()
                } else {
                    ui.personas.clone()
                };
                let mut seen_ids: HashSet<String> = merged_personas
                    .iter()
                    .map(|p| p.avatar_id.clone())
                    .collect();
                for p in &imp_ui.personas {
                    if let Some(existing) = merged_personas
                        .iter_mut()
                        .find(|x| x.avatar_id == p.avatar_id)
                    {
                        if opts.overwrite_existing {
                            *existing = p.clone();
                        }
                    } else if seen_ids.insert(p.avatar_id.clone()) {
                        merged_personas.push(p.clone());
                    }
                }
                if !merged_personas.is_empty() {
                    ui.personas = merged_personas;
                }
                if let Some(act) = &imp_ui.active_persona
                    && ui.personas.iter().any(|p| &p.avatar_id == act)
                    && (opts.overwrite_existing || ui.active_persona.is_none())
                {
                    ui.active_persona = Some(act.clone());
                }
                if let Some(def_p) = &imp_ui.default_persona
                    && ui.personas.iter().any(|p| &p.avatar_id == def_p)
                    && (opts.overwrite_existing || ui.default_persona.is_none())
                {
                    ui.default_persona = Some(def_p.clone());
                }
                for (k, v) in &imp_ui.prefs.persona_dialogue_colors {
                    ui.prefs
                        .persona_dialogue_colors
                        .insert(k.clone(), v.clone());
                }
            }

            if opts.import_characters {
                for raw_tag in &imp_ui.tags {
                    if raw_tag.id.is_empty() || raw_tag.name.trim().is_empty() {
                        continue;
                    }
                    if let Some(ex) = ui
                        .tags
                        .iter_mut()
                        .find(|t| t.id == raw_tag.id || t.name.eq_ignore_ascii_case(&raw_tag.name))
                    {
                        if opts.overwrite_existing {
                            *ex = raw_tag.clone();
                        }
                    } else {
                        ui.tags.push(raw_tag.clone() as TagDef);
                    }
                }
                for (char_file, ids) in &imp_ui.tag_map {
                    let entry = ui.tag_map.entry(char_file.clone()).or_default();
                    for id in ids {
                        if !entry.contains(id) {
                            entry.push(id.clone());
                        }
                    }
                }
                for (k, v) in &imp_ui.prefs.dialogue_colors {
                    ui.prefs.dialogue_colors.insert(k.clone(), v.clone());
                }
            }

            if opts.import_backgrounds {
                for (char_file, bg_name) in &imp_ui.prefs.character_backgrounds {
                    let resolved = bg_remap.get(bg_name).unwrap_or(bg_name).clone();
                    ui.prefs
                        .character_backgrounds
                        .insert(char_file.clone(), resolved);
                }
                let gbg = imp_ui.prefs.global_background.trim();
                if !gbg.is_empty() {
                    let resolved = bg_remap.get(gbg).map(|s| s.as_str()).unwrap_or(gbg);
                    ui.prefs.global_background = resolved.to_string();
                }
            }

            if opts.import_chats {
                ui.prefs
                    .chat_collection_names
                    .extend(imp_ui.prefs.chat_collection_names.clone());
                for (char_file, chat_name) in &imp_ui.prefs.last_opened_chats {
                    ui.prefs
                        .last_opened_chats
                        .insert(char_file.clone(), chat_name.clone());
                }
            }

            if opts.import_formatting {
                // Apply custom UI formatting & appearance preferences without clobbering
                // per-category maps that were filtered above
                let saved_char_bgs = ui.prefs.character_backgrounds.clone();
                let saved_global_bg = ui.prefs.global_background.clone();
                let saved_char_cols = ui.prefs.dialogue_colors.clone();
                let saved_per_cols = ui.prefs.persona_dialogue_colors.clone();
                let saved_names = ui.prefs.chat_collection_names.clone();
                let saved_last_chats = ui.prefs.last_opened_chats.clone();

                ui.prefs = imp_ui.prefs.clone();
                ui.prefs.character_backgrounds = saved_char_bgs;
                ui.prefs.global_background = saved_global_bg;
                ui.prefs.dialogue_colors = saved_char_cols;
                ui.prefs.persona_dialogue_colors = saved_per_cols;
                ui.prefs.last_opened_chats = saved_last_chats;
                ui.prefs.chat_collection_names = saved_names;
            }
        }
        self.save_ui_state(&ui)?;

        // Sync active persona name/description into settings.json if personas were imported
        if opts.import_personas
            && let Some(act_id) = ui.active_persona.as_deref()
            && let Some(p) = ui.personas.iter().find(|x| x.avatar_id == act_id)
        {
            let mut s = self.load_settings()?;
            s.user_name = p.name.clone();
            s.persona_description = p.description.clone();
            self.save_settings(&s)?;
        }

        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use st_domain::{CardSpec, CharacterCard, ChatMessage, MessageRole, QuickMemoryItem};

    fn minimal_png(tag_byte: u8) -> Vec<u8> {
        let mut png = vec![137, 80, 78, 71, 13, 10, 26, 10];
        let ihdr_data = [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0];
        let mut crc = crc32fast::Hasher::new();
        crc.update(b"IHDR");
        crc.update(&ihdr_data);
        png.extend_from_slice(&(ihdr_data.len() as u32).to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&ihdr_data);
        png.extend_from_slice(&crc.finalize().to_be_bytes());

        // Inject distinct tEXt chunk so background images have distinct byte payloads
        let mut txt_data = b"Comment\0".to_vec();
        txt_data.push(tag_byte);
        let mut tcrc = crc32fast::Hasher::new();
        tcrc.update(b"tEXt");
        tcrc.update(&txt_data);
        png.extend_from_slice(&(txt_data.len() as u32).to_be_bytes());
        png.extend_from_slice(b"tEXt");
        png.extend_from_slice(&txt_data);
        png.extend_from_slice(&tcrc.finalize().to_be_bytes());

        let mut iend_crc = crc32fast::Hasher::new();
        iend_crc.update(b"IEND");
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&iend_crc.finalize().to_be_bytes());
        png
    }

    #[test]
    fn exports_imports_and_deduplicates_defaults_and_backgrounds() {
        let root_a = std::env::temp_dir().join(format!(
            "rt_bundle_src_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let root_b = std::env::temp_dir().join(format!(
            "rt_bundle_dst_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));

        let src = UserStore::open(&root_a, "alice").unwrap();
        let fallback = minimal_png(0);

        // Create character, chat with summary + quick_memories, custom preset, custom formatting, lorebook, persona, background
        let card =
            CharacterCard::new("Lyra", "Sky navigator", "Anchors aweigh!", CardSpec::V3).unwrap();
        let ch = src.create_character_png(&fallback, &card).unwrap();
        let (chat_file, mut tr) = src.create_chat(&ch.file_name, "Captain").unwrap();
        tr.messages.push(ChatMessage::new(
            MessageRole::User,
            "Captain",
            "Set course north.",
        ));
        tr.set_summary("Lyra and Captain set sail from Port Nimbus.");
        tr.set_quick_memories(vec![QuickMemoryItem {
            id: "qm_1".to_string(),
            text: "Captain carries the brass compass.".to_string(),
            lock_from_compact: true,
        }]);
        src.save_chat(&ch.file_name, &chat_file, &tr).unwrap();

        src.save_preset(
            "openai",
            "MyCustomPreset",
            &serde_json::json!({ "name": "MyCustomPreset", "temperature": 0.91 }),
        )
        .unwrap();
        src.import_world_json(
            "SkyLore.json",
            r#"{"name":"SkyLore","entries":{"0":{"uid":0,"key":["compass"],"content":"Points to lost islands."}}}"#,
        )
        .unwrap();
        let bg_bytes = minimal_png(42);
        src.upload_background("airship_deck.png", &bg_bytes)
            .unwrap();
        let mut fmt = src.load_formatting().unwrap();
        fmt.prompt_guidance_mode = "sillytavern-legacy".to_string();
        src.save_formatting(&fmt).unwrap();

        let bundle = src
            .export_profile_bundle(&ProfileExportOptions::default())
            .unwrap();
        // Bundled defaults like Default.json were skipped; only custom preset exported
        assert_eq!(bundle.custom_presets.len(), 1);
        assert_eq!(bundle.custom_presets[0].file_name, "MyCustomPreset.json");

        // Import into target store that ALREADY has the same background bytes under another filename
        let dst = UserStore::open(&root_b, "bob").unwrap();
        dst.upload_background("default_deck.png", &bg_bytes)
            .unwrap();

        let report = dst
            .import_profile_bundle(&bundle, &ProfileImportOptions::default(), &fallback)
            .unwrap();

        assert_eq!(report.characters_imported, 1);
        assert_eq!(report.presets_imported, 1);
        assert_eq!(report.lorebooks_imported, 1);
        assert_eq!(report.chats_imported, 1);
        assert!(report.formatting_applied);
        // Same-byte background was deduplicated instead of saved twice
        assert_eq!(report.backgrounds_imported, 0);
        assert_eq!(report.backgrounds_skipped_duplicates, 1);
        assert_eq!(dst.list_backgrounds().unwrap().len(), 1);

        // Verify chat + memories survived intact
        let imported_tr = dst.load_chat(&ch.file_name, &chat_file).unwrap();
        assert_eq!(
            imported_tr.summary(),
            "Lyra and Captain set sail from Port Nimbus."
        );
        assert_eq!(imported_tr.quick_memories().len(), 1);
        assert!(imported_tr.quick_memories()[0].lock_from_compact);
        assert_eq!(
            dst.load_formatting().unwrap().prompt_guidance_mode,
            "sillytavern-legacy"
        );

        let _ = fs::remove_dir_all(root_a);
        let _ = fs::remove_dir_all(root_b);
    }
}
