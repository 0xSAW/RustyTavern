//! Non-destructive SillyTavern data importer & full user data purge.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use st_domain::WorldInfoBook;
use st_domain::png::read_card_from_png;

use crate::{
    AppSettings, PersonaConnection, PersonaProfile, StorageError, TagDef, UiState, UserStore,
    atomic_write, image_mime_for_path,
    profile_bundle::{fnv1a_hash, index_existing_images},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SillyTavernScan {
    pub detected_root: String,
    pub user_handle: String,
    pub available_handles: Vec<String>,
    pub user_dir: String,
    pub backgrounds: usize,
    pub characters: usize,
    pub personas: usize,
    pub lorebooks: usize,
    pub formatting_presets: usize,
    pub generation_presets: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SillyTavernImportOptions {
    pub source_path: String,
    pub user_handle: Option<String>,
    #[serde(default = "default_true")]
    pub overwrite_existing: bool,
    #[serde(default = "default_true")]
    pub import_backgrounds: bool,
    #[serde(default = "default_true")]
    pub import_characters: bool,
    #[serde(default = "default_true")]
    pub import_personas: bool,
    #[serde(default = "default_true")]
    pub import_lorebooks: bool,
    #[serde(default = "default_true")]
    pub import_formatting_presets: bool,
    #[serde(default = "default_true")]
    pub import_generation_presets: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SillyTavernImportReport {
    pub backgrounds_copied: usize,
    pub characters_copied: usize,
    pub personas_copied: usize,
    pub lorebooks_copied: usize,
    pub formatting_presets_copied: usize,
    pub generation_presets_copied: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PurgeReport {
    pub removed_entries: usize,
    pub secrets_cleared: bool,
}

struct ResolvedSource {
    detected_root: PathBuf,
    user_handle: String,
    available_handles: Vec<String>,
    user_dir: PathBuf,
}

fn looks_like_user_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    [
        "characters",
        "worlds",
        "backgrounds",
        "User Avatars",
        "settings.json",
        "context",
        "instruct",
        "OpenAI Settings",
        "TextGen Settings",
    ]
    .iter()
    .any(|marker| dir.join(marker).exists())
}

fn collect_handles(data_dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    let mut handles: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter(|e| looks_like_user_dir(&e.path()))
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    handles.sort_by_key(|h| (h != "default-user", h.to_ascii_lowercase()));
    handles
}

fn resolve_sillytavern_source(
    source_path: &str,
    requested_handle: Option<&str>,
) -> Result<ResolvedSource, StorageError> {
    let trimmed = source_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err(StorageError::InvalidPath(
            "SillyTavern directory path is empty".to_string(),
        ));
    }
    let root = PathBuf::from(trimmed);
    if !root.is_dir() {
        return Err(StorageError::InvalidPath(format!(
            "Directory does not exist: {}",
            root.display()
        )));
    }

    // Case 1: User selected `<ST>/data` directly
    if root.file_name().and_then(|s| s.to_str()) == Some("data") {
        let handles = collect_handles(&root);
        if !handles.is_empty() {
            let chosen = requested_handle
                .filter(|h| handles.iter().any(|x| x == h))
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| handles[0].clone());
            let user_dir = root.join(&chosen);
            return Ok(ResolvedSource {
                detected_root: root.parent().unwrap_or(&root).to_path_buf(),
                user_handle: chosen,
                available_handles: handles,
                user_dir,
            });
        }
    }

    // Case 2: User selected top-level SillyTavern root containing `data/<handle>`
    let data_dir = root.join("data");
    if data_dir.is_dir() {
        let handles = collect_handles(&data_dir);
        if !handles.is_empty() {
            let chosen = requested_handle
                .filter(|h| handles.iter().any(|x| x == h))
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| handles[0].clone());
            let user_dir = data_dir.join(&chosen);
            return Ok(ResolvedSource {
                detected_root: root,
                user_handle: chosen,
                available_handles: handles,
                user_dir,
            });
        }
    }

    // Case 3: User selected a user directory directly (`data/<handle>` or `public`)
    if looks_like_user_dir(&root) {
        let handle = root
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("default-user")
            .to_string();
        return Ok(ResolvedSource {
            detected_root: root.clone(),
            user_handle: handle.clone(),
            available_handles: vec![handle],
            user_dir: root,
        });
    }

    // Case 4: Legacy SillyTavern root with `public/`
    let legacy_public = root.join("public");
    if looks_like_user_dir(&legacy_public) {
        return Ok(ResolvedSource {
            detected_root: root,
            user_handle: "public".to_string(),
            available_handles: vec!["public".to_string()],
            user_dir: legacy_public,
        });
    }

    Err(StorageError::InvalidPath(format!(
        "No SillyTavern user data (data/<user>/ or characters/backgrounds/worlds) found in {}",
        root.display()
    )))
}

fn count_matching_files(dir: &Path, pred: impl Fn(&Path) -> bool) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && pred(p))
        .count()
}

fn is_json_file(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("json"))
}

fn is_png_file(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("png"))
}

fn is_image_file(path: &Path) -> bool {
    image_mime_for_path(path).is_some()
}

fn copy_json_dir(
    src_dir: &Path,
    dst_dir: &Path,
    overwrite: bool,
    warnings: &mut Vec<String>,
) -> Result<usize, StorageError> {
    if !src_dir.is_dir() {
        return Ok(0);
    }
    fs::create_dir_all(dst_dir)?;
    let mut copied = 0;
    for entry in fs::read_dir(src_dir)? {
        let path = entry?.path();
        if !path.is_file() || !is_json_file(&path) {
            continue;
        }
        let Some(name) = path.file_name() else {
            continue;
        };
        let target = dst_dir.join(name);
        if target.exists() && !overwrite {
            continue;
        }
        match fs::read_to_string(&path) {
            Ok(raw) if serde_json::from_str::<Value>(&raw).is_ok() => {
                atomic_write(&target, raw.as_bytes())?;
                copied += 1;
            }
            Ok(_) => warnings.push(format!("Skipped invalid JSON file: {}", path.display())),
            Err(err) => warnings.push(format!("Could not read {}: {err}", path.display())),
        }
    }
    Ok(copied)
}

fn copy_image_dir(src_dir: &Path, dst_dir: &Path, overwrite: bool) -> Result<usize, StorageError> {
    if !src_dir.is_dir() {
        return Ok(0);
    }
    fs::create_dir_all(dst_dir)?;
    let mut img_idx = index_existing_images(dst_dir);
    let mut copied = 0;
    for entry in fs::read_dir(src_dir)? {
        let path = entry?.path();
        if !path.is_file() || !is_image_file(&path) {
            continue;
        }
        let Some(fname) = path
            .file_name()
            .and_then(|s| s.to_str())
            .map(ToOwned::to_owned)
        else {
            continue;
        };
        let Ok(bytes) = fs::read(&path) else {
            continue;
        };
        let h = fnv1a_hash(&bytes);
        // Never duplicate identical images already present (even under a different filename)
        if let Some(bucket) = img_idx.by_hash.get(&h)
            && bucket.iter().any(|(_, b)| b == &bytes)
        {
            continue;
        }
        let lower = fname.to_ascii_lowercase();
        let target_name = img_idx.by_lower_name.get(&lower).cloned().unwrap_or(fname);
        let target = dst_dir.join(&target_name);
        if target.exists() && !overwrite {
            continue;
        }
        atomic_write(&target, &bytes)?;
        img_idx.by_lower_name.insert(lower, target_name.clone());
        img_idx
            .by_hash
            .entry(h)
            .or_default()
            .push((target_name, bytes));
        copied += 1;
    }
    Ok(copied)
}

impl UserStore {
    /// Inspects a SillyTavern installation or user directory without modifying any files.
    pub fn scan_sillytavern_dir(
        &self,
        source_path: &str,
        user_handle: Option<&str>,
    ) -> Result<SillyTavernScan, StorageError> {
        let resolved = resolve_sillytavern_source(source_path, user_handle)?;
        let u = &resolved.user_dir;

        let backgrounds = count_matching_files(&u.join("backgrounds"), is_image_file);
        let characters =
            count_matching_files(&u.join("characters"), |p| is_png_file(p) || is_json_file(p));
        let avatars_count = count_matching_files(&u.join("User Avatars"), is_image_file);
        let settings_personas = read_st_settings(&u.join("settings.json"))
            .and_then(|v| {
                v.get("power_user")?
                    .get("personas")?
                    .as_object()
                    .map(|m| m.len())
            })
            .unwrap_or(0);
        let personas = avatars_count.max(settings_personas);
        let lorebooks = count_matching_files(&u.join("worlds"), is_json_file);

        let formatting_presets = ["context", "instruct", "sysprompt", "reasoning"]
            .iter()
            .map(|sub| count_matching_files(&u.join(sub), is_json_file))
            .sum();

        let generation_presets = ["TextGen Settings", "OpenAI Settings"]
            .iter()
            .map(|sub| count_matching_files(&u.join(sub), is_json_file))
            .sum();

        Ok(SillyTavernScan {
            detected_root: resolved.detected_root.to_string_lossy().into_owned(),
            user_handle: resolved.user_handle,
            available_handles: resolved.available_handles,
            user_dir: u.to_string_lossy().into_owned(),
            backgrounds,
            characters,
            personas,
            lorebooks,
            formatting_presets,
            generation_presets,
        })
    }

    /// Non-destructively copies selected SillyTavern user data into this RustyTavern `UserStore`.
    pub fn import_sillytavern_data(
        &self,
        opts: &SillyTavernImportOptions,
        default_avatar_png: &[u8],
    ) -> Result<SillyTavernImportReport, StorageError> {
        let resolved = resolve_sillytavern_source(&opts.source_path, opts.user_handle.as_deref())?;
        let u = &resolved.user_dir;
        let mut report = SillyTavernImportReport::default();

        if opts.import_backgrounds {
            report.backgrounds_copied = copy_image_dir(
                &u.join("backgrounds"),
                &self.backgrounds_dir(),
                opts.overwrite_existing,
            )?;
        }

        if opts.import_characters {
            report.characters_copied = self.copy_st_characters(
                &u.join("characters"),
                opts.overwrite_existing,
                default_avatar_png,
                &mut report.warnings,
            )?;
            self.copy_st_tags(u, opts.overwrite_existing)?;
        }

        if opts.import_personas {
            report.personas_copied = self.copy_st_personas(
                u,
                opts.overwrite_existing,
                default_avatar_png,
                &mut report.warnings,
            )?;
        }

        if opts.import_lorebooks {
            report.lorebooks_copied = self.copy_st_lorebooks(
                &u.join("worlds"),
                opts.overwrite_existing,
                &mut report.warnings,
            )?;
        }

        if opts.import_formatting_presets {
            for cat in ["context", "instruct", "sysprompt", "reasoning"] {
                report.formatting_presets_copied += copy_json_dir(
                    &u.join(cat),
                    &self.presets_dir().join(cat),
                    opts.overwrite_existing,
                    &mut report.warnings,
                )?;
            }
        }

        if opts.import_generation_presets {
            report.generation_presets_copied += copy_json_dir(
                &u.join("TextGen Settings"),
                &self.presets_dir().join("textgen"),
                opts.overwrite_existing,
                &mut report.warnings,
            )?;
            report.generation_presets_copied += copy_json_dir(
                &u.join("OpenAI Settings"),
                &self.presets_dir().join("openai"),
                opts.overwrite_existing,
                &mut report.warnings,
            )?;
        }

        Ok(report)
    }

    fn copy_st_characters(
        &self,
        src_dir: &Path,
        overwrite: bool,
        default_avatar_png: &[u8],
        warnings: &mut Vec<String>,
    ) -> Result<usize, StorageError> {
        if !src_dir.is_dir() {
            return Ok(0);
        }
        fs::create_dir_all(self.characters_dir())?;
        let mut copied = 0;

        for entry in fs::read_dir(src_dir)? {
            let path = entry?.path();
            if !path.is_file() || !is_png_file(&path) {
                continue;
            }
            let Some(file_name) = path.file_name() else {
                continue;
            };
            let target = self.characters_dir().join(file_name);
            if target.exists() && !overwrite {
                continue;
            }
            match fs::read(&path) {
                Ok(bytes) if read_card_from_png(&bytes).is_ok() => {
                    atomic_write(&target, &bytes)?;
                    copied += 1;
                }
                Ok(_) => warnings.push(format!(
                    "Skipped PNG without valid character card chunk: {}",
                    path.display()
                )),
                Err(err) => warnings.push(format!(
                    "Failed to read character {}: {err}",
                    path.display()
                )),
            }
        }

        // Import standalone JSON character cards that do not have a matching PNG file
        for entry in fs::read_dir(src_dir)? {
            let path = entry?.path();
            if !path.is_file() || !is_json_file(&path) {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let target_png = self.characters_dir().join(format!("{stem}.png"));
            if src_dir.join(format!("{stem}.png")).exists() || (target_png.exists() && !overwrite) {
                continue;
            }
            match fs::read_to_string(&path) {
                Ok(raw) => {
                    if self.import_character_json(default_avatar_png, &raw).is_ok() {
                        copied += 1;
                    } else {
                        warnings.push(format!(
                            "Skipped unrecognized JSON in characters/: {}",
                            path.display()
                        ));
                    }
                }
                Err(err) => warnings.push(format!(
                    "Failed to read JSON card {}: {err}",
                    path.display()
                )),
            }
        }

        Ok(copied)
    }

    fn copy_st_lorebooks(
        &self,
        src_dir: &Path,
        overwrite: bool,
        warnings: &mut Vec<String>,
    ) -> Result<usize, StorageError> {
        if !src_dir.is_dir() {
            return Ok(0);
        }
        fs::create_dir_all(self.worlds_dir())?;
        let mut copied = 0;

        for entry in fs::read_dir(src_dir)? {
            let path = entry?.path();
            if !path.is_file() || !is_json_file(&path) {
                continue;
            }
            let Some(name) = path.file_name() else {
                continue;
            };
            let target = self.worlds_dir().join(name);
            if target.exists() && !overwrite {
                continue;
            }
            match fs::read_to_string(&path) {
                Ok(raw) if serde_json::from_str::<WorldInfoBook>(&raw).is_ok() => {
                    atomic_write(&target, raw.as_bytes())?;
                    copied += 1;
                }
                Ok(_) => warnings.push(format!(
                    "Skipped invalid World Info JSON: {}",
                    path.display()
                )),
                Err(err) => {
                    warnings.push(format!("Could not read lorebook {}: {err}", path.display()))
                }
            }
        }

        Ok(copied)
    }

    fn copy_st_personas(
        &self,
        user_dir: &Path,
        overwrite: bool,
        default_avatar_png: &[u8],
        warnings: &mut Vec<String>,
    ) -> Result<usize, StorageError> {
        let avatars_dir = user_dir.join("User Avatars");
        let copied_avatars = copy_image_dir(&avatars_dir, &self.personas_dir(), overwrite)?;

        let st_settings = read_st_settings(&user_dir.join("settings.json"));
        let power_user = st_settings.as_ref().and_then(|s| s.get("power_user"));

        let st_names: BTreeMap<String, String> = power_user
            .and_then(|p| p.get("personas"))
            .and_then(|v| v.as_object())
            .map(|obj| {
                obj.iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                    .collect()
            })
            .unwrap_or_default();

        let st_descs = power_user
            .and_then(|p| p.get("persona_descriptions"))
            .and_then(|v| v.as_object());

        let _ = self.list_personas(default_avatar_png)?;
        let mut ui = self.load_ui_state()?;

        let mut imported_profiles = 0usize;

        // Gather all avatar filenames present in User Avatars/ as well as entries in power_user.personas
        let mut candidate_ids: Vec<String> = Vec::new();
        if avatars_dir.is_dir() {
            for entry in fs::read_dir(&avatars_dir)? {
                let path = entry?.path();
                if path.is_file()
                    && is_image_file(&path)
                    && let Some(fname) = path.file_name().and_then(|s| s.to_str())
                {
                    candidate_ids.push(fname.to_string());
                }
            }
        }
        for key in st_names.keys() {
            if !candidate_ids.iter().any(|k| k == key) {
                candidate_ids.push(key.clone());
            }
        }

        for avatar_id in candidate_ids {
            let target_avatar = self.personas_dir().join(&avatar_id);
            if !target_avatar.exists() {
                // Only create placeholder image if metadata existed without image file
                if st_names.contains_key(&avatar_id) && is_image_file(Path::new(&avatar_id)) {
                    let _ = atomic_write(&target_avatar, default_avatar_png);
                } else {
                    continue;
                }
            }

            let meta = st_descs.and_then(|m| m.get(&avatar_id));
            let name = st_names
                .get(&avatar_id)
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| {
                    Path::new(&avatar_id)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("Persona")
                        .to_string()
                });

            let description = meta
                .and_then(|m| m.get("description"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let title = meta
                .and_then(|m| m.get("title"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let position = meta
                .and_then(|m| m.get("position"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0) as i32;
            let depth = meta
                .and_then(|m| m.get("depth"))
                .and_then(|v| v.as_i64())
                .unwrap_or(2) as i32;
            let role = meta
                .and_then(|m| m.get("role"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0) as i32;
            let lorebook = meta
                .and_then(|m| m.get("lorebook"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let connections: Vec<PersonaConnection> = meta
                .and_then(|m| m.get("connections"))
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();

            let profile = PersonaProfile {
                avatar_id: avatar_id.clone(),
                name,
                title,
                description,
                position,
                depth,
                role,
                lorebook,
                connections,
            };

            if let Some(existing) = ui.personas.iter_mut().find(|p| p.avatar_id == avatar_id) {
                if overwrite {
                    *existing = profile;
                    imported_profiles += 1;
                }
            } else {
                ui.personas.push(profile);
                imported_profiles += 1;
            }
        }

        if let Some(default_p) = power_user
            .and_then(|p| p.get("default_persona"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            && ui.personas.iter().any(|p| p.avatar_id == default_p)
        {
            ui.default_persona = Some(default_p.to_string());
            if ui.active_persona.is_none() || overwrite {
                ui.active_persona = Some(default_p.to_string());
            }
        }

        if st_settings.is_none() && avatars_dir.is_dir() && copied_avatars > 0 {
            warnings.push(
                "SillyTavern settings.json not found; imported persona avatars with filename-based names."
                    .to_string(),
            );
        }

        self.save_ui_state(&ui)?;
        Ok(imported_profiles.max(copied_avatars))
    }

    /// Imports SillyTavern `tags` / `tag_map` from `settings.json` plus embedded character `data.tags`.
    fn copy_st_tags(&self, user_dir: &Path, overwrite: bool) -> Result<(), StorageError> {
        let mut ui = self.load_ui_state()?;
        let st_settings = read_st_settings(&user_dir.join("settings.json"));

        if let Some(settings) = &st_settings {
            if let Some(arr) = settings.get("tags").and_then(|v| v.as_array()) {
                for raw_tag in arr {
                    let Ok(parsed) = serde_json::from_value::<TagDef>(raw_tag.clone()) else {
                        continue;
                    };
                    if parsed.id.is_empty() || parsed.name.trim().is_empty() {
                        continue;
                    }
                    if let Some(existing) = ui
                        .tags
                        .iter_mut()
                        .find(|t| t.id == parsed.id || t.name.eq_ignore_ascii_case(&parsed.name))
                    {
                        if overwrite {
                            if parsed.color.is_some() {
                                existing.color = parsed.color;
                            }
                            if parsed.color2.is_some() {
                                existing.color2 = parsed.color2;
                            }
                            if parsed.border_color.is_some() {
                                existing.border_color = parsed.border_color;
                            }
                        }
                    } else {
                        ui.tags.push(parsed);
                    }
                }
            }

            if let Some(map) = settings.get("tag_map").and_then(|v| v.as_object()) {
                for (char_file, ids_val) in map {
                    let Some(ids) = ids_val.as_array() else {
                        continue;
                    };
                    let entry = ui.tag_map.entry(char_file.clone()).or_default();
                    for id_val in ids {
                        if let Some(id) = id_val.as_str()
                            && !entry.iter().any(|x| x == id)
                        {
                            entry.push(id.to_string());
                        }
                    }
                }
            }
        }

        // Also map embedded PNG `data.tags` if character doesn't already have those tags linked
        if let Ok(chars) = self.list_characters() {
            for ch in chars {
                for raw_name in &ch.tags {
                    let name = raw_name.trim();
                    if name.is_empty() {
                        continue;
                    }
                    let tag_id = if let Some(found) =
                        ui.tags.iter().find(|t| t.name.eq_ignore_ascii_case(name))
                    {
                        found.id.clone()
                    } else {
                        let id = format!("tag_imp_{}", ui.tags.len() + 1);
                        ui.tags.push(TagDef {
                            id: id.clone(),
                            name: name.to_string(),
                            color: None,
                            color2: None,
                            border_color: None,
                            filter_state: String::new(),
                            create_date: chrono::Utc::now().timestamp_millis(),
                        });
                        id
                    };
                    let mapped = ui.tag_map.entry(ch.file_name.clone()).or_default();
                    if !mapped.contains(&tag_id) {
                        mapped.push(tag_id);
                    }
                }
            }
        }

        self.save_ui_state(&ui)?;
        Ok(())
    }

    /// Deletes all user data and restores clean default settings & bundled presets.
    pub fn purge_all_data(&self, purge_secrets: bool) -> Result<PurgeReport, StorageError> {
        let mut removed = 0usize;

        let dirs = [
            self.characters_dir(),
            self.chats_dir(),
            self.groups_dir(),
            self.worlds_dir(),
            self.backgrounds_dir(),
            self.personas_dir(),
            self.images_dir(),
            self.presets_dir(),
        ];
        for dir in &dirs {
            if dir.exists() {
                removed += count_dir_entries_recursive(dir);
                fs::remove_dir_all(dir)?;
            }
        }

        let files = [
            self.settings_path(),
            self.ui_state_path(),
            self.user_root.join("character-imports.json"),
            self.formatting_path(),
            self.legacy_secrets_path(),
        ];
        for file in &files {
            if file.exists() {
                fs::remove_file(file)?;
                removed += 1;
            }
        }

        // Remove any stray custom files/folders inside the profile root (preserving `machines/` unless requested)
        if let Ok(entries) = fs::read_dir(&self.user_root) {
            for entry in entries.flatten() {
                let p = entry.path();
                let is_machines = p.file_name().and_then(|s| s.to_str()) == Some("machines");
                if is_machines && !purge_secrets {
                    continue;
                }
                if p.is_dir() {
                    removed += count_dir_entries_recursive(&p);
                    let _ = fs::remove_dir_all(&p);
                } else if p.is_file() {
                    let _ = fs::remove_file(&p);
                    removed += 1;
                }
            }
        }

        self.ensure_directories()?;
        self.save_settings(&AppSettings::default())?;
        self.save_ui_state(&UiState::default())?;
        let _ = self.load_formatting()?;

        Ok(PurgeReport {
            removed_entries: removed,
            secrets_cleared: purge_secrets,
        })
    }
}

fn read_st_settings(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn count_dir_entries_recursive(dir: &Path) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0usize;
    for entry in entries.flatten() {
        let p = entry.path();
        total += 1;
        if p.is_dir() {
            total += count_dir_entries_recursive(&p);
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    use st_domain::{CardSpec, CharacterCard, png::write_card_to_png};

    fn minimal_png() -> Vec<u8> {
        let mut png = vec![137, 80, 78, 71, 13, 10, 26, 10];
        let ihdr_data = [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0];
        let mut crc = crc32fast::Hasher::new();
        crc.update(b"IHDR");
        crc.update(&ihdr_data);
        png.extend_from_slice(&(ihdr_data.len() as u32).to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&ihdr_data);
        png.extend_from_slice(&crc.finalize().to_be_bytes());
        let mut iend_crc = crc32fast::Hasher::new();
        iend_crc.update(b"IEND");
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&iend_crc.finalize().to_be_bytes());
        png
    }

    #[test]
    fn imports_sillytavern_data_without_modifying_source_and_purges_cleanly() {
        let now = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
        let st_root = std::env::temp_dir().join(format!("st_mock_src_{now}"));
        let rt_root = std::env::temp_dir().join(format!("rt_mock_dst_{now}"));

        let st_user = st_root.join("data").join("default-user");
        fs::create_dir_all(st_user.join("backgrounds")).unwrap();
        fs::create_dir_all(st_user.join("characters")).unwrap();
        fs::create_dir_all(st_user.join("User Avatars")).unwrap();
        fs::create_dir_all(st_user.join("worlds")).unwrap();
        fs::create_dir_all(st_user.join("instruct")).unwrap();
        fs::create_dir_all(st_user.join("OpenAI Settings")).unwrap();
        fs::create_dir_all(st_user.join("TextGen Settings")).unwrap();

        let img = minimal_png();
        fs::write(st_user.join("backgrounds").join("tavern_night.png"), &img).unwrap();

        let card =
            CharacterCard::new("Lyra", "Bard of silver strings", "Hello!", CardSpec::V3).unwrap();
        let card_png = write_card_to_png(&img, &card).unwrap();
        fs::write(st_user.join("characters").join("Lyra.png"), &card_png).unwrap();

        fs::write(st_user.join("User Avatars").join("traveler.png"), &img).unwrap();
        fs::write(
            st_user.join("settings.json"),
            r#"{
                "power_user": {
                    "default_persona": "traveler.png",
                    "personas": { "traveler.png": "Aria the Traveler" },
                    "persona_descriptions": {
                        "traveler.png": {
                            "description": "Wanderer with an obsidian compass.",
                            "title": "Wayfarer",
                            "position": 1,
                            "depth": 3,
                            "role": 0
                        }
                    }
                }
            }"#,
        )
        .unwrap();

        fs::write(
            st_user.join("worlds").join("Aethelgard.json"),
            r#"{"entries":{"0":{"uid":0,"key":["spire"],"content":"Ancient floating spire."}}}"#,
        )
        .unwrap();
        fs::write(
            st_user.join("instruct").join("CustomChatML.json"),
            r#"{"name":"CustomChatML","input_sequence":"<|im_start|>user\n"}"#,
        )
        .unwrap();
        fs::write(
            st_user.join("OpenAI Settings").join("DeepSeekRP.json"),
            r#"{"temperature":0.7,"openai_max_tokens":1024}"#,
        )
        .unwrap();
        fs::write(
            st_user.join("TextGen Settings").join("MidnightCream.json"),
            r#"{"temp":0.9,"min_p":0.06}"#,
        )
        .unwrap();

        let store = UserStore::open(&rt_root, "default-user").unwrap();
        store
            .set_api_key("deepseek", "sk-keep-during-soft-purge")
            .unwrap();

        let scan = store
            .scan_sillytavern_dir(&st_root.to_string_lossy(), None)
            .unwrap();
        assert_eq!(scan.user_handle, "default-user");
        assert_eq!(scan.backgrounds, 1);
        assert_eq!(scan.characters, 1);
        assert_eq!(scan.personas, 1);
        assert_eq!(scan.lorebooks, 1);
        assert_eq!(scan.formatting_presets, 1);
        assert_eq!(scan.generation_presets, 2);

        let report = store
            .import_sillytavern_data(
                &SillyTavernImportOptions {
                    source_path: st_root.to_string_lossy().into_owned(),
                    user_handle: None,
                    overwrite_existing: true,
                    import_backgrounds: true,
                    import_characters: true,
                    import_personas: true,
                    import_lorebooks: true,
                    import_formatting_presets: true,
                    import_generation_presets: true,
                },
                &img,
            )
            .unwrap();

        assert_eq!(report.backgrounds_copied, 1);
        assert_eq!(report.characters_copied, 1);
        assert_eq!(report.personas_copied, 1);
        assert_eq!(report.lorebooks_copied, 1);
        assert_eq!(report.formatting_presets_copied, 1);
        assert_eq!(report.generation_presets_copied, 2);

        // Verify source files in SillyTavern are untouched
        assert!(st_user.join("characters").join("Lyra.png").exists());
        assert!(st_user.join("worlds").join("Aethelgard.json").exists());

        // Verify destination items exist
        assert!(
            store
                .list_characters()
                .unwrap()
                .iter()
                .any(|c| c.name == "Lyra")
        );
        assert!(
            store
                .list_backgrounds()
                .unwrap()
                .iter()
                .any(|b| b.file_name == "tavern_night.png")
        );
        assert!(
            store
                .list_worlds()
                .unwrap()
                .iter()
                .any(|w| w.file_name == "Aethelgard.json")
        );
        assert!(
            store
                .list_presets("instruct")
                .unwrap()
                .contains(&"CustomChatML".to_string())
        );
        assert!(
            store
                .list_presets("openai")
                .unwrap()
                .contains(&"DeepSeekRP".to_string())
        );
        assert!(
            store
                .list_presets("textgen")
                .unwrap()
                .contains(&"MidnightCream".to_string())
        );
        let personas = store.list_personas(&img).unwrap();
        assert!(
            personas
                .iter()
                .any(|p| p.name == "Aria the Traveler" && p.is_default)
        );

        // Soft purge keeps secrets, wipes imported data, restores bundled presets
        let purge_soft = store.purge_all_data(false).unwrap();
        assert!(purge_soft.removed_entries > 0);
        assert!(store.list_characters().unwrap().is_empty());
        assert!(store.list_worlds().unwrap().is_empty());
        assert!(store.list_backgrounds().unwrap().is_empty());
        assert!(
            store
                .list_presets("openai")
                .unwrap()
                .contains(&"Rusty-Tavern-AI-Guidance".to_string())
        );
        assert!(
            !store
                .list_presets("openai")
                .unwrap()
                .contains(&"DeepSeekRP".to_string())
        );
        assert_eq!(
            store.get_api_key("deepseek").unwrap(),
            "sk-keep-during-soft-purge"
        );

        // Full purge clears secrets too
        let purge_full = store.purge_all_data(true).unwrap();
        assert!(purge_full.secrets_cleared);
        assert!(store.get_api_key("deepseek").unwrap().is_empty());

        let _ = fs::remove_dir_all(st_root);
        let _ = fs::remove_dir_all(rt_root);
    }
}
