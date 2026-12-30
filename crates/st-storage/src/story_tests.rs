use super::*;
use crate::archive::mark_branch;
use st_domain::{CharacterBookEntry, PromptAssemblyConfig, assemble_prompt_with_trace};

fn setup() -> (UserStore, SessionRef, ChatTranscript) {
    let root = std::env::temp_dir().join(format!("rt-story-test-{}", uid()));
    let store = UserStore::open(root, "synthetic").unwrap();
    let r = SessionRef {
        owner: "world.png".into(),
        group: false,
        file: "a.jsonl".into(),
    };
    fs::write(store.characters_dir().join("world.png"), []).unwrap();
    let mut t = ChatTranscript::default();
    for text in ["Visit Ravenwood", "The siege", "Return to Ravenwood"] {
        t.messages
            .push(ChatMessage::new(MessageRole::User, "Player", text));
    }
    store.save_chat(&r.owner, &r.file, &t).unwrap();
    (store, r, t)
}
fn event(store: &UserStore, r: &SessionRef, title: &str, point: usize) {
    store.save_canon(r.clone(),json!({"title":title,"description":"Only in this branch","keywords":"Ravenwood","point":point})).unwrap();
}
fn branch(store: &UserStore, parent: &SessionRef, file: &str, n: usize, wipe: bool) -> SessionRef {
    let mut t = raw(store, parent).unwrap();
    let len = t.messages.len();
    if wipe {
        t.messages = vec![t.messages.last().unwrap().clone()];
        t.set_summary("Earlier chapter");
    } else {
        t.truncate_branch(n);
    }
    mark_branch(&mut t, &parent.file, file, wipe, len).unwrap();
    store.save_chat(&parent.owner, file, &t).unwrap();
    SessionRef {
        file: file.into(),
        ..parent.clone()
    }
}
fn check(store: &UserStore, r: &SessionRef, expected: &[&str]) {
    let mut card = CharacterCard::new("World", "Fantasy", "Welcome", CardSpec::V3).unwrap();
    card.data.character_book = Some(CharacterBook {
        entries: vec![CharacterBookEntry {
            keys: vec!["Ravenwood".into()],
            content: "Ancient capital".into(),
            ..Default::default()
        }],
        ..Default::default()
    });
    let t = store.load_chat(&r.owner, &r.file).unwrap();
    let (prompt, stats, trace) =
        assemble_prompt_with_trace(&card, &[], &t, &PromptAssemblyConfig::default());
    assert!(prompt.iter().any(|m| m.content.contains("Ancient capital")));
    assert_eq!(stats.contains_key("canonEvents"), !expected.is_empty());
    let hits = trace
        .lore
        .iter()
        .filter(|h| h.source == "canon")
        .collect::<Vec<_>>();
    assert_eq!(hits.len(), expected.len());
    for title in expected {
        assert!(
            hits.iter()
                .any(|h| h.title == *title && h.tokens > 0 && h.book.contains("Ravenwood"))
        );
        assert!(prompt.iter().any(|m| m.content.contains(title)));
    }
    assert!(!t.to_jsonl().unwrap().contains("rt_live_canon"));
}
#[test]
fn isolated_campaigns_wipes_siblings_and_restart() {
    let (store, a, t) = setup();
    let b = SessionRef {
        file: "b.jsonl".into(),
        ..a.clone()
    };
    store.save_chat(&b.owner, &b.file, &t).unwrap();
    let early = branch(&store, &a, "early.jsonl", 1, false);
    let late = branch(&store, &a, "late.jsonl", 3, false);
    let wipe = branch(&store, &a, "wipe.jsonl", 3, true);
    let nested = branch(&store, &wipe, "nested.jsonl", 1, false);
    event(&store, &a, "Destroyed", 1);
    event(&store, &late, "Rebuilt", 2);
    check(&store, &a, &["Destroyed"]);
    check(&store, &b, &[]);
    check(&store, &early, &[]);
    check(&store, &late, &["Destroyed", "Rebuilt"]);
    check(&store, &wipe, &["Destroyed"]);
    let renamed = SessionRef {
        file: store.rename_chat(&a.owner, &a.file, "Chapter One").unwrap(),
        ..a.clone()
    };
    store
        .set_chats_archived(vec![renamed.clone()], true, None)
        .unwrap();
    let reopened = UserStore::open(store.user_root.parent().unwrap(), "synthetic").unwrap();
    check(&reopened, &nested, &["Destroyed"]);
    reopened
        .set_chats_archived(vec![renamed.clone()], false, None)
        .unwrap();
    check(&reopened, &renamed, &["Destroyed"]);
    check(&reopened, &b, &[]);
}
#[test]
fn legacy_catalog_is_repeatable_and_rejects_unverified_parent() {
    let (store, a, mut t) = setup();
    let fork = SessionRef {
        file: "fork.jsonl".into(),
        ..a.clone()
    };
    let bad = SessionRef {
        file: "bad.jsonl".into(),
        ..a.clone()
    };
    mark_branch(&mut t, &a.file, &fork.file, false, 3).unwrap();
    fs::write(fork.path(&store).unwrap(), t.to_jsonl().unwrap()).unwrap();
    t.messages[0].mes = "Unrelated".into();
    fs::write(bad.path(&store).unwrap(), t.to_jsonl().unwrap()).unwrap();
    let rows = vec![fork, a, bad];
    let catalog = store.story_catalog(rows.clone()).unwrap();
    assert_eq!(catalog, store.story_catalog(rows).unwrap());
    assert_eq!(catalog[0]["story"], catalog[1]["story"]);
    assert_ne!(catalog[0]["story"], catalog[2]["story"]);
}
#[test]
fn group_and_solo_with_same_file_are_independent() {
    let (store, a, t) = setup();
    let g = store.save_group(GroupProfile::default()).unwrap();
    let r = SessionRef {
        owner: g.id,
        group: true,
        file: a.file.clone(),
    };
    store.save_group_chat(&r.owner, &r.file, &t).unwrap();
    event(&store, &r, "Saved", 1);
    check(&store, &a, &[]);
    let loaded = store.load_group_chat(&r.owner, &r.file).unwrap();
    assert_eq!(
        loaded.header.chat_metadata["rt_live_canon"][0]["title"],
        "Saved"
    );
}

#[test]
fn cross_card_and_swipe_anchors() {
    let (store, a, mut t) = setup();
    event(&store, &a, "Destroyed", 1);
    mark_branch(&mut t, &a.file, "new.jsonl", false, 3).unwrap();
    t.header.chat_metadata.get_mut("rt_branch").unwrap()["parent_owner"] = json!(a.owner);
    let b = SessionRef {
        owner: "other.png".into(),
        file: "new.jsonl".into(),
        group: false,
    };
    store.save_chat(&b.owner, &b.file, &t).unwrap();
    check(&store, &b, &["Destroyed"]);
    t.messages[1].mes = "An alternative ending".into();
    store.save_chat(&b.owner, &b.file, &t).unwrap();
    check(&store, &b, &[]);
    check(&store, &a, &["Destroyed"]);
}
#[test]
fn fork_before_summary_keeps_only_earlier_memories() {
    let (_, _, mut t) = setup();
    let last = t.messages.pop().unwrap();
    let memory = |text: &str| st_domain::QuickMemoryItem {
        id: text.into(),
        text: text.into(),
        lock_from_compact: false,
    };
    t.set_quick_memories(vec![memory("before")]);
    t.messages.push(last);
    t.set_summary("future");
    t.set_quick_memories(vec![memory("before"), memory("after")]);
    t.truncate_branch(2);
    assert_eq!(t.summary(), "");
    assert_eq!(t.quick_memories(), vec![memory("before")]);
}

#[test]
fn original_index_recovers_display_collection_without_joining_canon() {
    let (store, a, t) = setup();
    let b = SessionRef {
        file: "b.jsonl".into(),
        ..a.clone()
    };
    store.save_chat(&b.owner, &b.file, &t).unwrap();
    event(&store, &a, "Destroyed", 1);
    let path = store.user_root.join("stories-v1.json");
    let mut original: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for c in original["chapters"].as_array_mut().unwrap() {
        c.as_object_mut().unwrap().remove("independent_collection");
    }
    fs::write(path, serde_json::to_vec(&original).unwrap()).unwrap();
    let continued = branch(&store, &a, "chapter.jsonl", 3, true);
    let fresh = SessionRef {
        file: "fresh.jsonl".into(),
        ..a.clone()
    };
    store.save_chat(&fresh.owner, &fresh.file, &t).unwrap();
    let rows = store
        .story_catalog(vec![a.clone(), b.clone(), continued.clone(), fresh.clone()])
        .unwrap();
    assert_eq!(rows[0]["collection"], a.owner);
    assert_eq!(rows[0]["collection"], rows[1]["collection"]);
    assert_eq!(rows[0]["collection"], rows[2]["collection"]);
    assert_ne!(rows[0]["story"], rows[1]["story"]);
    assert_eq!(rows[0]["story"], rows[2]["story"]);
    assert!(rows[3]["collection"].is_null());
    check(&store, &continued, &["Destroyed"]);
    check(&store, &b, &[]);
    check(&store, &fresh, &[]);
}
