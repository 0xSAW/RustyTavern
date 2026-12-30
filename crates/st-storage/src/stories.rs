//! Per-profile story index. Legacy JSONL is never rewritten during discovery.
use super::*;
use crate::archive::SessionRef;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

#[derive(Clone, Serialize, Deserialize)]
struct Chapter {
    session: SessionRef,
    created: String,
    id: String,
    story: String,
    // Display only. Older indexes used the card as the collection.
    #[serde(default)]
    independent_collection: bool,
    parent: Option<String>,
    wipe: bool,
    // Frozen parent prefix. Forks retain these messages, wipes collapse them.
    prefix: Vec<String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Index {
    chapters: Vec<Chapter>,
    events: Vec<Event>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Event {
    id: String,
    origin: String,
    point: usize,
    anchor: String,
    title: String,
    description: String,
    keywords: Vec<String>,
}
fn invalid() -> StorageError {
    StorageError::InvalidPath("Invalid or outdated story reference".into())
}
fn uid() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    format!(
        "{}-{}-{}",
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default(),
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}
fn anchor(m: &ChatMessage) -> String {
    format!(
        "{:x}",
        Sha256::digest(format!(
            "{}\0{}\0{}\0{}",
            m.send_date, m.name, m.is_user, m.mes
        ))
    )
}
fn raw(store: &UserStore, r: &SessionRef) -> Result<ChatTranscript, StorageError> {
    Ok(ChatTranscript::from_jsonl(&fs::read_to_string(
        r.path(store)?,
    )?)?)
}
impl Index {
    fn read(store: &UserStore) -> Result<Self, StorageError> {
        match fs::read(store.user_root.join("stories-v1.json")) {
            Ok(b) => Ok(serde_json::from_slice(&b)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.into()),
        }
    }
    fn save(&self, store: &UserStore) -> Result<(), StorageError> {
        atomic_write(
            &store.user_root.join("stories-v1.json"),
            &serde_json::to_vec(self)?,
        )
    }
    fn find(&self, r: &SessionRef) -> Option<&Chapter> {
        self.chapters.iter().rev().find(|c| c.session == *r)
    }
    fn discover(
        &mut self,
        store: &UserStore,
        r: &SessionRef,
        t: &ChatTranscript,
        seen: &mut HashSet<SessionRef>,
    ) -> Result<Chapter, StorageError> {
        if let Some(c) = self.find(r).filter(|c| c.created == t.header.create_date) {
            return Ok(c.clone());
        }
        if seen.len() > 256 || !seen.insert(r.clone()) {
            return Err(invalid());
        }
        let mut c = Chapter {
            session: r.clone(),
            created: t.header.create_date.clone(),
            id: uid(),
            story: uid(),
            independent_collection: false,
            parent: None,
            wipe: false,
            prefix: vec![],
        };
        if let Some(v) = t.header.chat_metadata.get("rt_branch")
            && let Some(file) = v["parent_file"].as_str()
            && let Some(cut) = v["cut_index"].as_u64()
            && let Some(count) = v["count"].as_u64()
            && let Some(start) = v["start"].as_u64()
            && count > 0
            && start.checked_add(count) == cut.checked_add(1)
            && cut < usize::MAX as u64
            && ((v["operation"] == "wipe" && count == 1)
                || (v["operation"] == "fork" && start == 0))
        {
            let parent = SessionRef {
                file: file.into(),
                owner: v["parent_owner"].as_str().unwrap_or(&r.owner).into(),
                group: r.group,
            };
            if let Ok(p) = raw(store, &parent)
                && let Some(prefix) = p.messages.get(..=cut as usize)
                && let Some(copied) = t.messages.get(..count as usize)
                && v["sha256"] == format!("{:x}", Sha256::digest(serde_json::to_vec(copied)?))
                && prefix[start as usize..]
                    .iter()
                    .map(anchor)
                    .eq(copied.iter().map(anchor))
                && (v["parent_id"].is_null()
                    || p.header
                        .chat_metadata
                        .get("rt_branch")
                        .is_some_and(|b| b["id"] == v["parent_id"]))
            {
                let prior = self.discover(store, &parent, &p, seen)?;
                c.parent = Some(prior.id);
                c.story = prior.story;
                c.wipe = v["operation"] == "wipe";
                c.prefix = prefix.iter().map(anchor).collect();
            }
        }
        self.chapters.push(c.clone());
        Ok(c)
    }
    fn visible(
        &self,
        c: &Chapter,
        points: &HashMap<String, Option<usize>>,
        e: &Event,
    ) -> Option<Option<usize>> {
        let mut cursor = c;
        let mut path = vec![];
        while cursor.id != e.origin {
            if path.len() >= self.chapters.len() {
                return None;
            }
            path.push(cursor);
            let id = cursor.parent.as_ref()?;
            cursor = self
                .chapters
                .iter()
                .find(|p| p.id == *id && p.story == c.story)?;
        }
        let mut collapsed = false;
        for edge in path.into_iter().rev() {
            if !collapsed && !edge.prefix.contains(&e.anchor) {
                return None;
            }
            collapsed |= edge.wipe;
        }
        if collapsed {
            return Some(None);
        }
        points.get(&e.anchor).copied().flatten().map(Some)
    }
}
impl UserStore {
    pub(crate) fn rename_story_ref(
        &self,
        owner: &str,
        old: &str,
        new: &str,
    ) -> Result<(), StorageError> {
        let mut db = Index::read(self)?;
        if let Some(c) = db
            .chapters
            .iter_mut()
            .rev()
            .find(|c| !c.session.group && c.session.owner == owner && c.session.file == old)
        {
            c.session.file = new.into();
            db.save(self)?;
        }
        Ok(())
    }
    pub(crate) fn story_load(
        &self,
        group: bool,
        owner: &str,
        file: &str,
        mut t: ChatTranscript,
    ) -> Result<ChatTranscript, StorageError> {
        let r = SessionRef {
            group,
            owner: owner.into(),
            file: file.into(),
        };
        let db = Index::read(self)?;
        t.header.chat_metadata.remove("rt_live_canon");
        if let Some(c) = db.find(&r).filter(|c| c.created == t.header.create_date) {
            if db.events.is_empty() {
                return Ok(t);
            }
            let mut points = HashMap::new();
            for (i, m) in t.messages.iter().enumerate() {
                points
                    .entry(anchor(m))
                    .and_modify(|p| *p = None)
                    .or_insert(Some(i));
            }
            let mut events = vec![];
            for e in &db.events {
                if let Some(point) = db.visible(c, &points, e) {
                    events.push(json!({"title":e.title,"description":e.description,"keywords":e.keywords,"point":point,"origin":e.point+1}));
                }
            }
            if !events.is_empty() {
                t.header
                    .chat_metadata
                    .insert("rt_live_canon".into(), Value::Array(events));
            }
        }
        Ok(t)
    }
    pub(crate) fn register_chapter(
        &self,
        group: bool,
        owner: &str,
        file: &str,
        t: &ChatTranscript,
    ) -> Result<(), StorageError> {
        let r = SessionRef {
            group,
            owner: owner.into(),
            file: file.into(),
        };
        let mut db = Index::read(self)?;
        if db
            .find(&r)
            .is_some_and(|c| c.created == t.header.create_date)
        {
            return Ok(());
        }
        if db.discover(self, &r, t, &mut HashSet::new()).is_err() {
            let mut isolated = t.clone();
            isolated.header.chat_metadata.remove("rt_branch");
            db.discover(self, &r, &isolated, &mut HashSet::new())?;
        }
        if let Some(root) = db
            .chapters
            .last_mut()
            .filter(|c| c.session == r && c.parent.is_none())
        {
            root.independent_collection = true;
        }
        db.save(self)
    }
    pub fn story_catalog(&self, mut sessions: Vec<SessionRef>) -> Result<Value, StorageError> {
        sessions.extend(self.archived_ids()?);
        let mut db = Index::read(self)?;
        let before = db.chapters.len();
        let mut rows = vec![];
        for r in sessions {
            if db.find(&r).is_none() {
                let Ok(mut t) = raw(self, &r) else { continue };
                if db.discover(self, &r, &t, &mut HashSet::new()).is_err() {
                    t.header.chat_metadata.remove("rt_branch");
                    db.discover(self, &r, &t, &mut HashSet::new())?;
                }
            }
            if let Some(c) = db.find(&r) {
                let collection = db
                    .chapters
                    .iter()
                    .find(|root| {
                        root.story == c.story
                            && root.parent.is_none()
                            && !root.independent_collection
                    })
                    .map(|root| &root.session.owner);
                rows.push(json!({"session":r,"collection":collection,"story":c.story,"id":c.id,"events":db.events.iter().filter(|e|e.origin==c.id).collect::<Vec<_>>() }));
            }
        }
        if before != db.chapters.len() {
            db.save(self)?
        }
        Ok(Value::Array(rows))
    }
    pub fn save_canon(&self, r: SessionRef, input: Value) -> Result<(), StorageError> {
        let mut db = Index::read(self)?;
        let t = raw(self, &r)?;
        let c = db
            .find(&r)
            .filter(|c| c.created == t.header.create_date)
            .ok_or_else(invalid)?;
        let id = input["id"].as_str().unwrap_or_default();
        let old = db.events.iter().position(|e| {
            e.id == id
                && db
                    .chapters
                    .iter()
                    .any(|x| x.story == c.story && x.id == e.origin)
        });
        if !id.is_empty() && old.is_none() {
            return Err(invalid());
        }
        if input["remove"] == true {
            db.events.remove(old.ok_or_else(invalid)?);
        } else {
            let point = input["point"].as_u64().ok_or_else(invalid)? as usize;
            let msg = t.messages.get(point).ok_or_else(invalid)?;
            if input["expected"].as_str().is_some_and(|v| v != msg.mes) {
                return Err(invalid());
            }
            let field = |k: &str| input[k].as_str().unwrap_or_default().trim().to_string();
            let keywords: Vec<String> = field("keywords")
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect();
            let event = Event {
                id: if id.is_empty() { uid() } else { id.into() },
                origin: c.id.clone(),
                point,
                anchor: anchor(msg),
                title: field("title"),
                description: field("description"),
                keywords,
            };
            if event.title.is_empty()
                || event.description.is_empty()
                || event.keywords.is_empty()
                || t.messages
                    .iter()
                    .filter(|m| anchor(m) == event.anchor)
                    .count()
                    != 1
            {
                return Err(invalid());
            }
            if let Some(i) = old {
                db.events[i] = event
            } else {
                db.events.push(event)
            }
        }
        db.save(self)
    }
}

#[cfg(test)]
#[path = "story_tests.rs"]
mod tests;
