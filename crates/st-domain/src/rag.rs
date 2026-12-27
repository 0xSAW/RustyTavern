//! Pure-Rust local Vector / RAG similarity search for chat memory & lore recall.
//!
//! Uses IDF-weighted word tokens + character trigram sparse vectors with cosine
//! similarity so semantic/morphological recall works locally with zero external
//! embedding API or native dependencies.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Arc, LazyLock, Mutex};

use serde::{Deserialize, Serialize};

/// A searchable text chunk stored in the local memory/lore corpus.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MemoryDocument {
    pub id: String,
    pub label: String,
    pub text: String,
}

/// A scored search hit returned from `retrieve_relevant_memories`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MemoryMatch {
    pub id: String,
    pub label: String,
    pub text: String,
    pub score: f32,
}

/// Pre-tokenized corpus: term frequencies and document frequencies only change when the
/// documents do, so they are computed once per corpus instead of once per turn.
#[derive(Debug, Clone)]
pub struct RagIndex {
    fingerprint: u64,
    docs: Vec<MemoryDocument>,
    doc_terms: Vec<BTreeMap<String, f32>>,
    df: HashMap<String, usize>,
    doc_norms: Vec<f32>,
}

impl RagIndex {
    /// Tokenizes `docs` and computes their term/document frequencies.
    pub fn build(docs: &[MemoryDocument]) -> Self {
        let mut doc_terms: Vec<BTreeMap<String, f32>> =
            docs.iter().map(|d| extract_tf(&d.text)).collect();
        let mut df: HashMap<String, usize> = HashMap::new();
        for map in &doc_terms {
            for term in map.keys() {
                *df.entry(term.clone()).or_insert(0) += 1;
            }
        }
        let doc_norms = doc_terms
            .iter_mut()
            .map(|terms| weight_terms(terms, docs.len(), &df))
            .collect();
        Self {
            fingerprint: corpus_fingerprint(docs),
            docs: docs.to_vec(),
            doc_terms,
            df,
            doc_norms,
        }
    }

    pub fn fingerprint(&self) -> u64 {
        self.fingerprint
    }

    pub fn len(&self) -> usize {
        self.docs.len()
    }

    pub fn is_empty(&self) -> bool {
        self.docs.is_empty()
    }

    /// Scores the pre-tokenized corpus against `query` with the same math as
    /// [`retrieve_relevant_memories`].
    pub fn retrieve(&self, query: &str, top_k: usize, min_score: f32) -> Vec<MemoryMatch> {
        if self.docs.is_empty() || top_k == 0 || query.trim().is_empty() {
            return Vec::new();
        }
        let mut q_vec = extract_tf(query);
        let q_norm = weight_terms(&mut q_vec, self.docs.len(), &self.df);
        if q_norm <= f32::EPSILON {
            return Vec::new();
        }

        // Keep references until ranking is complete. Cloning all matching text is expensive.
        let mut scores: Vec<_> = self
            .doc_terms
            .iter()
            .zip(&self.doc_norms)
            .enumerate()
            .filter_map(|(index, (terms, &norm))| {
                if norm <= f32::EPSILON {
                    return None;
                }
                let (small, large) = if terms.len() < q_vec.len() {
                    (terms, &q_vec)
                } else {
                    (&q_vec, terms)
                };
                let dot: f32 = small
                    .iter()
                    .filter_map(|(k, v)| large.get(k).map(|w| v * w))
                    .sum();
                let score = dot / (q_norm * norm);
                (score >= min_score).then_some((index, score))
            })
            .collect();
        scores.sort_by(|a, b| b.1.total_cmp(&a.1));
        scores
            .into_iter()
            .take(top_k)
            .map(|(index, score)| {
                let doc = &self.docs[index];
                MemoryMatch {
                    id: doc.id.clone(),
                    label: doc.label.clone(),
                    text: doc.text.clone(),
                    score,
                }
            })
            .collect()
    }
}

/// Cheap order-sensitive fingerprint of a corpus; changes whenever a document's text or id
/// changes, which is what invalidates the cached index.
fn corpus_fingerprint(docs: &[MemoryDocument]) -> u64 {
    let mut hasher = DefaultHasher::new();
    docs.len().hash(&mut hasher);
    for doc in docs {
        doc.id.hash(&mut hasher);
        doc.text.hash(&mut hasher);
    }
    hasher.finish()
}

static RAG_INDEX_CACHE: LazyLock<Mutex<Option<Arc<RagIndex>>>> = LazyLock::new(|| Mutex::new(None));

/// Same results as [`retrieve_relevant_memories`], reusing the tokenized corpus when the
/// documents have not changed since the previous call (the common case between turns).
pub fn retrieve_relevant_memories_cached(
    docs: &[MemoryDocument],
    query: &str,
    top_k: usize,
    min_score: f32,
) -> Vec<MemoryMatch> {
    if docs.is_empty() || top_k == 0 || query.trim().is_empty() {
        return Vec::new();
    }
    let fingerprint = corpus_fingerprint(docs);
    let cached = RAG_INDEX_CACHE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|index| index.fingerprint == fingerprint)
            .map(Arc::clone)
    });
    let index = match cached {
        Some(index) => index,
        None => {
            let index = Arc::new(RagIndex::build(docs));
            if let Ok(mut slot) = RAG_INDEX_CACHE.lock() {
                *slot = Some(Arc::clone(&index));
            }
            index
        }
    };
    index.retrieve(query, top_k, min_score)
}

/// Retrieves the top-`top_k` most relevant `docs` for `query` whose cosine
/// similarity meets `min_score`.
pub fn retrieve_relevant_memories(
    docs: &[MemoryDocument],
    query: &str,
    top_k: usize,
    min_score: f32,
) -> Vec<MemoryMatch> {
    if docs.is_empty() || top_k == 0 || query.trim().is_empty() {
        return Vec::new();
    }
    RagIndex::build(docs).retrieve(query, top_k, min_score)
}

fn extract_tf(text: &str) -> BTreeMap<String, f32> {
    let mut counts: BTreeMap<String, f32> = BTreeMap::new();
    let lower = text.to_ascii_lowercase();
    let mut seen_tri: HashSet<&str> = HashSet::new();
    let mut total = 0.0f32;

    for w in lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2 && !is_stopword(w))
    {
        *counts.entry(format!("w:{w}")).or_insert(0.0) += 2.0;
        total += 2.0;
        let bytes = w.as_bytes();
        if bytes.len() >= 4 {
            seen_tri.clear();
            for win in bytes.windows(3) {
                if let Ok(tri) = std::str::from_utf8(win)
                    && seen_tri.insert(tri)
                {
                    *counts.entry(format!("g:{tri}")).or_insert(0.0) += 0.6;
                    total += 0.6;
                }
            }
        }
    }

    if total > 0.0 {
        for v in counts.values_mut() {
            *v /= total;
        }
    }
    counts
}

fn weight_terms(terms: &mut BTreeMap<String, f32>, n: usize, df: &HashMap<String, usize>) -> f32 {
    terms
        .iter_mut()
        .map(|(term, weight)| {
            let count = df.get(term).copied().unwrap_or(0) as f32;
            *weight *= ((n as f32 + 1.0) / (count + 1.0)).ln() + 1.0;
            *weight * *weight
        })
        .sum::<f32>()
        .sqrt()
}

fn is_stopword(w: &str) -> bool {
    matches!(
        w,
        "the"
            | "and"
            | "for"
            | "that"
            | "with"
            | "this"
            | "from"
            | "are"
            | "was"
            | "were"
            | "have"
            | "has"
            | "had"
            | "not"
            | "but"
            | "you"
            | "your"
            | "she"
            | "her"
            | "his"
            | "him"
            | "they"
            | "them"
            | "its"
            | "into"
            | "out"
            | "about"
            | "what"
            | "when"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_semantically_closest_memory_highest() {
        let docs = vec![
            MemoryDocument {
                id: "m1".into(),
                label: "Kitchen".into(),
                text: "Michika baked cinnamon cookies in the kitchen oven.".into(),
            },
            MemoryDocument {
                id: "m2".into(),
                label: "Astronomer".into(),
                text: "The brass astrolabe maps forgotten constellations above the coast.".into(),
            },
            MemoryDocument {
                id: "m3".into(),
                label: "Library".into(),
                text: "Ancient scrolls are locked inside the obsidian vault.".into(),
            },
        ];

        let hits = retrieve_relevant_memories(
            &docs,
            "Where did we put the astrolabe and star charts?",
            2,
            0.05,
        );
        assert!(!hits.is_empty());
        assert_eq!(hits[0].id, "m2");
        assert!(hits[0].score > 0.1);
    }

    fn sample_docs() -> Vec<MemoryDocument> {
        vec![
            MemoryDocument {
                id: "m1".into(),
                label: "Kitchen".into(),
                text: "Michika baked cinnamon cookies in the kitchen oven.".into(),
            },
            MemoryDocument {
                id: "m2".into(),
                label: "Astronomer".into(),
                text: "The brass astrolabe maps forgotten constellations above the coast.".into(),
            },
            MemoryDocument {
                id: "m3".into(),
                label: "Library".into(),
                text: "Ancient scrolls are locked inside the obsidian vault.".into(),
            },
        ]
    }

    #[test]
    fn cached_index_returns_identical_rankings() {
        let docs = sample_docs();
        for query in [
            "Where did we put the astrolabe and star charts?",
            "cookies baked in the oven",
            "obsidian vault scrolls",
            "completely unrelated dragon battle",
        ] {
            let direct = retrieve_relevant_memories(&docs, query, 3, 0.05);
            let cached = retrieve_relevant_memories_cached(&docs, query, 3, 0.05);
            assert_eq!(
                direct.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(),
                cached.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(),
                "ranking differs for {query:?}"
            );
            for (a, b) in direct.iter().zip(cached.iter()) {
                assert!(
                    (a.score - b.score).abs() < 1e-6,
                    "score differs for {query:?}"
                );
                assert_eq!(a.label, b.label);
                assert_eq!(a.text, b.text);
            }
        }
    }

    #[test]
    fn cached_index_invalidates_when_the_corpus_changes() {
        let mut docs = sample_docs();
        let first = retrieve_relevant_memories_cached(&docs, "astrolabe", 2, 0.05);
        assert_eq!(first.first().map(|h| h.id.as_str()), Some("m2"));

        // Rewriting a document's text must change the results, not serve the old index.
        docs[1].text = "A plain wooden spoon rests beside the kettle.".into();
        let after_edit = retrieve_relevant_memories_cached(&docs, "astrolabe", 2, 0.05);
        assert!(
            after_edit
                .iter()
                .all(|h| h.id != "m2" || h.text != docs[1].text),
            "stale text served after the corpus changed"
        );
        assert_ne!(first, after_edit);

        // Adding a document invalidates too.
        docs.push(MemoryDocument {
            id: "m4".into(),
            label: "Brass".into(),
            text: "The brass astrolabe is polished every morning.".into(),
        });
        let after_add = retrieve_relevant_memories_cached(&docs, "astrolabe", 2, 0.05);
        assert_eq!(after_add.first().map(|h| h.id.as_str()), Some("m4"));
    }

    #[test]
    fn index_exposes_document_count() {
        let index = RagIndex::build(&sample_docs());
        assert_eq!(index.len(), 3);
        assert!(!index.is_empty());
        assert_eq!(
            index.fingerprint(),
            RagIndex::build(&sample_docs()).fingerprint()
        );
    }
}
