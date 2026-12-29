use super::*;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct SessionRef {
    pub group: bool,
    pub owner: String,
    pub file: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ArchiveRecord {
    pub session: SessionRef,
    pub archived_at: Option<i64>,
    pub rating: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection_rating: Option<u8>,
}

#[derive(Serialize, Deserialize)]
struct Index {
    version: u32,
    entries: Vec<ArchiveRecord>,
}

#[derive(Serialize)]
pub struct ArchivedChat {
    #[serde(flatten)]
    pub record: ArchiveRecord,
    pub chat: ChatSummary,
    pub parent_file: Option<String>,
    pub operation: Option<String>,
}

#[derive(Serialize)]
pub struct GroupSessions {
    pub id: String,
    pub chats: Vec<ChatSummary>,
    pub has_archived: bool,
}

fn invalid() -> StorageError {
    StorageError::Io(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        "Invalid session or archive index",
    ))
}

impl SessionRef {
    pub(crate) fn path(&self, store: &UserStore) -> Result<PathBuf, StorageError> {
        if !self.file.ends_with(".jsonl")
            || sanitize_segment(&self.file)? != self.file
            || sanitize_segment(&self.owner)? != self.owner
            || self.file.contains(':')
            || self.owner.contains(':')
            || !self
                .owner
                .ends_with(if self.group { ".json" } else { ".png" })
        {
            return Err(invalid());
        }
        let dir = if self.group {
            store.group_chat_dir(&self.owner)?
        } else {
            store.character_chat_dir(&self.owner)?
        };
        Ok(dir.join(&self.file))
    }
}

impl UserStore {
    pub(crate) fn archive_entries(&self) -> Result<Vec<ArchiveRecord>, StorageError> {
        let bytes = match fs::read(self.user_root.join("chat_archive.json")) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(e.into()),
        };
        let index: Index = serde_json::from_slice(&bytes)?;
        if index.version != 1 {
            return Err(invalid());
        }
        self.validate_entries(&index.entries)?;
        Ok(index.entries)
    }

    pub(crate) fn validate_entries(&self, entries: &[ArchiveRecord]) -> Result<(), StorageError> {
        let mut seen = HashSet::new();
        for r in entries {
            r.session.path(self)?;
            if !seen.insert(&r.session)
                || r.collection_rating.is_some_and(|v| !(1..=5).contains(&v))
                || r.rating.is_some_and(|v| !(1..=5).contains(&v))
            {
                return Err(invalid());
            }
        }
        Ok(())
    }

    pub(crate) fn write_archive(
        &self,
        mut entries: Vec<ArchiveRecord>,
    ) -> Result<(), StorageError> {
        self.validate_entries(&entries)?;
        // Keep owner ratings portable when exporting or importing a subset of sessions.
        let mut scores = std::collections::HashMap::new();
        for r in &entries {
            if let Some(score) = r.collection_rating {
                scores.entry(r.session.owner.clone()).or_insert(score);
            }
        }
        for r in &mut entries {
            r.collection_rating = scores.get(&r.session.owner).copied();
        }
        atomic_write(
            &self.user_root.join("chat_archive.json"),
            &serde_json::to_vec(&Index {
                version: 1,
                entries,
            })?,
        )
    }

    pub(crate) fn forget_sessions(
        &self,
        group: bool,
        owner: &str,
        file: Option<&str>,
    ) -> Result<(), StorageError> {
        let mut entries = self.archive_entries()?;
        let old = entries.len();
        entries.retain(|r| {
            !(r.session.group == group
                && r.session.owner == owner
                && file.is_none_or(|f| f == r.session.file))
        });
        if old != entries.len() {
            self.write_archive(entries)?
        }
        Ok(())
    }

    pub fn remove_session(&self, id: &SessionRef, archived: bool) -> Result<(), StorageError> {
        self.check_session(id)?;
        let ids = self.archived_ids()?;
        if ids.contains(id) != archived {
            return Err(invalid());
        }
        let path = id.path(self)?;
        if id.group {
            let mut g = self.get_group(&id.owner)?;
            if g.chat_file == id.file {
                g.chat_file = self
                    .session_summaries(self.group_chat_dir(&id.owner)?)?
                    .into_iter()
                    .map(|s| s.file_name)
                    .find(|f| {
                        *f != id.file
                            && !ids.contains(&SessionRef {
                                file: f.clone(),
                                ..id.clone()
                            })
                    })
                    .unwrap_or_default();
                self.save_group(g)?;
            }
        }
        fs::remove_file(&path)?;
        invalidate_chat_summary(&path);
        self.forget_sessions(id.group, &id.owner, Some(&id.file))
    }

    fn check_session(&self, id: &SessionRef) -> Result<(), StorageError> {
        let path = id.path(self)?;
        let owner = if id.group {
            self.groups_dir()
        } else {
            self.characters_dir()
        }
        .join(&id.owner);
        if !owner.is_file() || !path.is_file() {
            return Err(invalid());
        }
        Ok(())
    }

    pub fn set_chats_archived(
        &self,
        sessions: Vec<SessionRef>,
        archived: bool,
        rating: Option<u8>,
    ) -> Result<(), StorageError> {
        self.update_archive(sessions, archived, rating, false)
    }

    pub fn update_archive(
        &self,
        sessions: Vec<SessionRef>,
        archived: bool,
        rating: Option<u8>,
        collection: bool,
    ) -> Result<(), StorageError> {
        if collection
            && (!archived
                || sessions
                    .iter()
                    .any(|s| s.group != sessions[0].group || s.owner != sessions[0].owner))
        {
            return Err(invalid());
        }
        let collection_score = if collection { rating } else { None };
        let rating = if collection { None } else { rating };
        if sessions.is_empty() || (rating.is_some() && (!archived || sessions.len() != 1)) {
            return Err(invalid());
        }
        let mut entries = self.archive_entries()?;
        let owner = sessions[0].owner.clone();
        let stamp = chrono::Utc::now().timestamp_millis();
        let mut pending = HashSet::new();
        for id in sessions {
            self.check_session(&id)?;
            pending.insert(id);
        }
        for r in &mut entries {
            if pending.remove(&r.session) {
                r.archived_at = archived.then_some(stamp);
                if rating.is_some() {
                    r.rating = rating;
                }
            }
        }
        entries.retain(|r| {
            r.collection_rating.is_some() || r.rating.is_some() || r.archived_at.is_some()
        });
        if archived {
            entries.extend(pending.into_iter().map(|session| ArchiveRecord {
                session,
                archived_at: Some(stamp),
                collection_rating: None,
                rating,
            }));
        }
        if let Some(score) = collection_score {
            for r in entries.iter_mut().filter(|r| r.session.owner == owner) {
                r.collection_rating = Some(score);
            }
        }
        self.write_archive(entries)
    }

    pub fn set_collection_rating(
        &self,
        session: SessionRef,
        rating: Option<u8>,
    ) -> Result<(), StorageError> {
        self.check_session(&session)?;
        let mut entries = self.archive_entries()?;
        if !entries
            .iter()
            .any(|r| r.session == session && r.archived_at.is_some())
        {
            return Err(invalid());
        }
        for r in entries
            .iter_mut()
            .filter(|r| r.session.owner == session.owner)
        {
            r.collection_rating = rating;
        }
        self.write_archive(entries)
    }

    pub fn set_chat_rating(
        &self,
        session: SessionRef,
        rating: Option<u8>,
    ) -> Result<(), StorageError> {
        self.check_session(&session)?;
        let mut entries = self.archive_entries()?;
        let r = entries
            .iter_mut()
            .find(|r| r.session == session && r.archived_at.is_some())
            .ok_or_else(invalid)?;
        r.rating = rating;
        self.write_archive(entries)
    }

    pub fn archived_ids(&self) -> Result<HashSet<SessionRef>, StorageError> {
        Ok(self
            .archive_entries()?
            .into_iter()
            .filter(|r| r.archived_at.is_some())
            .map(|r| r.session)
            .collect())
    }

    pub fn archived_chats(&self) -> Result<Vec<ArchivedChat>, StorageError> {
        let mut out = Vec::new();
        for record in self
            .archive_entries()?
            .into_iter()
            .filter(|r| r.archived_at.is_some())
        {
            let path = record.session.path(self)?;
            if !path.is_file() {
                continue;
            }
            let JsonlSummary {
                title,
                message_count,
                token_count,
                preview,
                participants,
                cast,
            } = summarize_jsonl_file(&path)?;
            let chat = ChatSummary {
                participants,
                cast,
                file_name: record.session.file.clone(),
                title,
                message_count,
                token_count,
                preview,
                last_mes: file_modified_ms(&path),
                file_size_bytes: fs::metadata(path)?.len(),
            };
            let mut first = String::new();
            BufReader::new(fs::File::open(record.session.path(self)?)?).read_line(&mut first)?;
            let header =
                serde_json::from_str::<ChatHeader>(first.trim_start_matches('\u{feff}')).ok();
            let branch = header
                .as_ref()
                .and_then(|h| h.chat_metadata.get("rt_branch"));
            let field = |key: &str| branch?.get(key)?.as_str().map(String::from);
            out.push(ArchivedChat {
                record,
                chat,
                parent_file: field("parent_file"),
                operation: field("operation"),
            });
        }
        Ok(out)
    }

    pub fn group_sessions(&self) -> Result<Vec<GroupSessions>, StorageError> {
        let archived = self.archived_ids()?;
        let mut out = Vec::new();
        for g in self.list_groups()? {
            let mut chats = self.session_summaries(self.group_chat_dir(&g.id)?)?;
            let count = chats.len();
            chats.retain(|c| {
                !archived.contains(&SessionRef {
                    group: true,
                    owner: g.id.clone(),
                    file: c.file_name.clone(),
                })
            });
            out.push(GroupSessions {
                id: g.id,
                has_archived: count != chats.len(),
                chats,
            });
        }
        Ok(out)
    }
}

// Only the child changes. Record the exact copied range before any later edits.
pub fn mark_branch(
    child: &mut ChatTranscript,
    parent: &str,
    file: &str,
    wipe: bool,
    parent_count: usize,
) -> Result<(), StorageError> {
    let meta = &mut child.header.chat_metadata;
    let parent_id = meta.get("rt_branch").and_then(|v| v.get("id")).cloned();
    let digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&child.messages)?));
    let start = if wipe {
        parent_count.saturating_sub(1)
    } else {
        0
    };
    meta.insert(
        "rt_branch".into(),
        serde_json::json!({
            "version":1,"id":file,"parent_file":parent,"parent_id":parent_id,
            "operation":if wipe {"wipe"}else{"fork"},"start":start,"count":child.messages.len(),
            "cut_index":(start+child.messages.len()).checked_sub(1),"sha256":digest
        }),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (UserStore, SessionRef, SessionRef) {
        let root = std::env::temp_dir().join(format!(
            "rt-archive-{}-{}",
            std::process::id(),
            TMP_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        let s = UserStore::open(root, "synthetic").unwrap();
        let solo = SessionRef {
            group: false,
            owner: "demo.png".into(),
            file: "same.jsonl".into(),
        };
        let g = s.save_group(GroupProfile::default()).unwrap();
        let group = SessionRef {
            group: true,
            owner: g.id,
            file: solo.file.clone(),
        };
        fs::write(s.characters_dir().join("demo.png"), []).unwrap();
        let mut tr = ChatTranscript {
            header: ChatHeader::default(),
            messages: vec![ChatMessage::new(MessageRole::User, "User", "Hello")],
        };
        tr.set_chat_title("Same");
        s.save_chat(&solo.owner, &solo.file, &tr).unwrap();
        s.save_group_chat(&group.owner, &group.file, &tr).unwrap();
        (s, solo, group)
    }
    #[test]
    fn cast_is_per_session_in_solo_and_group_summaries() {
        let (store, solo, group) = fixture();
        let mut tr = store.load_chat(&solo.owner, &solo.file).unwrap();
        for (session, name) in [(&solo, "Pilot"), (&group, "Captain")] {
            tr.header.chat_metadata.insert(
                "side_characters".into(),
                serde_json::json!([{"name":name,"description":"private","photo":null}]),
            );
            if session.group {
                store
                    .save_group_chat(&session.owner, &session.file, &tr)
                    .unwrap()
            } else {
                store.save_chat(&session.owner, &session.file, &tr).unwrap()
            }
        }
        for (session, name) in [(&solo, "Pilot"), (&group, "Captain")] {
            let info = summarize_jsonl_file(&session.path(&store).unwrap()).unwrap();
            assert_eq!(info.cast, vec![(name.to_owned(), String::new())]);
        }
    }
    #[test]
    fn deletion_checks_archive_state_and_summary_tracks_personas() {
        let (store, solo, group) = fixture();
        let mut tr = store.load_chat(&solo.owner, &solo.file).unwrap();
        tr.messages[0]
            .extra
            .insert("persona_id".into(), serde_json::json!("blue"));
        tr.messages.push(tr.messages[0].clone());
        tr.messages
            .push(ChatMessage::new(MessageRole::User, "Guest", "Hi"));
        store.save_chat(&solo.owner, &solo.file, &tr).unwrap();
        let expected = vec![
            ("blue".to_owned(), "User".to_owned()),
            ("".into(), "Guest".into()),
        ];
        for _ in 0..2 {
            assert_eq!(
                summarize_jsonl_file(&solo.path(&store).unwrap())
                    .unwrap()
                    .participants,
                expected
            );
        }
        store
            .set_chats_archived(vec![solo.clone()], true, None)
            .unwrap();
        assert!(store.remove_session(&solo, false).is_err());
        assert!(store.remove_session(&group, true).is_err());
        store.remove_session(&solo, true).unwrap();
        assert!(store.archived_ids().unwrap().is_empty());
        assert!(group.path(&store).unwrap().is_file());
        store.remove_session(&group, false).unwrap();
        assert!(!group.path(&store).unwrap().exists());
    }

    #[test]
    fn collection_scores_survive_restore_and_do_not_replace_session_scores() {
        let (s, a, g) = fixture();
        let mut b = a.clone();
        b.file = "fork.jsonl".into();
        let mut child = s.load_chat(&a.owner, &a.file).unwrap();
        mark_branch(&mut child, &a.file, &b.file, false, 1).unwrap();
        s.save_chat(&b.owner, &b.file, &child).unwrap();
        s.set_chats_archived(vec![a.clone()], true, Some(2))
            .unwrap();
        assert!(
            s.update_archive(vec![a.clone(), g.clone()], true, Some(4), true)
                .is_err()
        );
        s.update_archive(vec![b.clone()], true, Some(5), true)
            .unwrap();
        s.update_archive(vec![g.clone()], true, Some(3), true)
            .unwrap();
        let all = s.archived_chats().unwrap();
        let fork = all.iter().find(|r| r.record.session == b).unwrap();
        assert_eq!(fork.parent_file.as_deref(), Some("same.jsonl"));
        assert_eq!(fork.operation.as_deref(), Some("fork"));
        let solo = all.iter().find(|r| r.record.session == a).unwrap();
        assert_eq!(
            (solo.record.rating, solo.record.collection_rating),
            (Some(2), Some(5))
        );
        s.set_chats_archived(vec![a.clone(), b.clone()], false, None)
            .unwrap();
        s.set_chats_archived(vec![a.clone()], true, None).unwrap();
        assert!(s.set_collection_rating(a.clone(), Some(6)).is_err());
        assert_eq!(
            s.archived_chats()
                .unwrap()
                .iter()
                .find(|r| r.record.session == a)
                .unwrap()
                .record
                .collection_rating,
            Some(5)
        );
        s.set_collection_rating(a, None).unwrap();
        for r in s.archived_chats().unwrap() {
            assert_eq!(
                r.record.collection_rating,
                if r.record.session.group {
                    Some(3)
                } else {
                    None
                }
            );
        }
    }

    #[test]
    fn archive_is_atomic_and_never_edits_transcripts() {
        let (s, a, b) = fixture();
        let snapshot = |id: &SessionRef| {
            let p = id.path(&s).unwrap();
            (
                fs::metadata(&p).unwrap().modified().unwrap(),
                Sha256::digest(fs::read(p).unwrap()),
            )
        };
        let before = (snapshot(&a), snapshot(&b));
        let bad = SessionRef {
            file: "missing.jsonl".into(),
            ..a.clone()
        };
        assert!(
            s.set_chats_archived(vec![a.clone(), bad], true, None)
                .is_err()
        );
        assert!(s.archived_ids().unwrap().is_empty());
        s.set_chats_archived(vec![a.clone()], true, Some(4))
            .unwrap();
        assert_eq!(s.group_sessions().unwrap()[0].chats.len(), 1);
        s.set_chats_archived(vec![a.clone(), b.clone()], true, None)
            .unwrap();
        assert!(s.group_sessions().unwrap()[0].chats.is_empty());
        assert_eq!(s.archived_chats().unwrap().len(), 2);
        assert!(s.set_chat_rating(a.clone(), Some(6)).is_err());
        assert!(s.set_chat_rating(a.clone(), Some(0)).is_err());
        s.set_chats_archived(vec![a.clone(), b.clone()], false, None)
            .unwrap();
        assert!(s.archived_chats().unwrap().is_empty());
        s.set_chats_archived(vec![a.clone()], true, None).unwrap();
        assert_eq!(s.archived_chats().unwrap()[0].record.rating, Some(4));
        s.set_chat_rating(a.clone(), None).unwrap();
        assert_eq!(s.archived_chats().unwrap()[0].record.rating, None);
        assert_eq!(before, (snapshot(&a), snapshot(&b)));
    }
    #[test]
    fn archive_tracks_renames_and_refuses_corruption() {
        let (s, a, _) = fixture();
        s.set_chats_archived(vec![a.clone()], true, Some(2))
            .unwrap();
        let file = s.rename_chat(&a.owner, &a.file, "renamed").unwrap();
        assert_eq!(s.archived_chats().unwrap()[0].record.session.file, file);
        s.delete_chat(&a.owner, &file).unwrap();
        assert!(s.archive_entries().unwrap().is_empty());
        let p = s.user_root.join("chat_archive.json");
        fs::write(&p, "invalid").unwrap();
        assert!(s.set_chats_archived(vec![a], true, None).is_err());
        assert_eq!(fs::read_to_string(p).unwrap(), "invalid");
    }
    #[test]
    fn archive_follows_imported_sessions_only() {
        let (s, _, b) = fixture();
        s.set_chats_archived(vec![b.clone()], true, Some(5))
            .unwrap();
        let bundle = s
            .export_profile_bundle(&ProfileExportOptions::default())
            .unwrap();
        let target = UserStore::open(s.user_root.parent().unwrap(), "import").unwrap();
        let opts = ProfileImportOptions {
            import_characters: false,
            import_chats: true,
            overwrite_existing: false,
            ..Default::default()
        };
        target.import_profile_bundle(&bundle, &opts, &[]).unwrap();
        assert_eq!(target.archived_chats().unwrap()[0].record.rating, Some(5));
        target.set_chat_rating(b, Some(3)).unwrap();
        target.import_profile_bundle(&bundle, &opts, &[]).unwrap();
        assert_eq!(target.archived_chats().unwrap()[0].record.rating, Some(3));
    }
    #[test]
    fn nested_branch_replaces_inherited_origin() {
        let (s, a, _) = fixture();
        let mut t = s.load_chat(&a.owner, &a.file).unwrap();
        mark_branch(&mut t, &a.file, "fork.jsonl", false, 4).unwrap();
        let first = t.header.chat_metadata["rt_branch"].clone();
        assert_eq!(first["cut_index"], 0);
        mark_branch(&mut t, "fork.jsonl", "wipe.jsonl", true, 5).unwrap();
        let next = &t.header.chat_metadata["rt_branch"];
        assert_eq!(next["parent_id"], first["id"]);
        assert_eq!(next["cut_index"], 4);
        assert_eq!(next["count"], 1);
        assert_eq!(first["sha256"], next["sha256"]);
    }
}
