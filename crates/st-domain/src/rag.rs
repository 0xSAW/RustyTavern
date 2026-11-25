//! Pure-Rust local Vector / RAG similarity search for chat memory & lore recall.
//!
//! Uses IDF-weighted word tokens + character trigram sparse vectors with cosine
//! similarity so semantic/morphological recall works locally with zero external
//! embedding API or native dependencies.

use std::collections::{HashMap, HashSet};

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

    let doc_terms: Vec<HashMap<String, f32>> = docs.iter().map(|d| extract_tf(&d.text)).collect();
    let query_tf = extract_tf(query);
    if query_tf.is_empty() {
        return Vec::new();
    }

    let mut df: HashMap<&str, usize> = HashMap::new();
    for map in &doc_terms {
        for term in map.keys() {
            *df.entry(term.as_str()).or_insert(0) += 1;
        }
    }

    let n = docs.len() as f32;
    let idf = |term: &str| -> f32 {
        let count = df.get(term).copied().unwrap_or(0) as f32;
        ((n + 1.0) / (count + 1.0)).ln() + 1.0
    };

    let q_vec = weight_tfidf(&query_tf, &idf);
    let q_norm = l2_norm(&q_vec);
    if q_norm <= f32::EPSILON {
        return Vec::new();
    }

    let mut scored: Vec<MemoryMatch> = docs
        .iter()
        .zip(doc_terms.iter())
        .filter_map(|(doc, tf)| {
            let d_vec = weight_tfidf(tf, &idf);
            let d_norm = l2_norm(&d_vec);
            if d_norm <= f32::EPSILON {
                return None;
            }
            let dot: f32 = q_vec
                .iter()
                .filter_map(|(term, qw)| d_vec.get(term).map(|dw| qw * dw))
                .sum();
            let score = dot / (q_norm * d_norm);
            (score >= min_score).then(|| MemoryMatch {
                id: doc.id.clone(),
                label: doc.label.clone(),
                text: doc.text.clone(),
                score,
            })
        })
        .collect();

    scored.sort_by(|a, b| b.score.total_cmp(&a.score));
    scored.truncate(top_k);
    scored
}

fn extract_tf(text: &str) -> HashMap<String, f32> {
    let mut counts: HashMap<String, f32> = HashMap::new();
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

fn weight_tfidf<'a>(
    tf: &'a HashMap<String, f32>,
    idf: &dyn Fn(&str) -> f32,
) -> HashMap<&'a str, f32> {
    tf.iter()
        .map(|(k, v)| (k.as_str(), *v * idf(k.as_str())))
        .collect()
}

fn l2_norm(vec: &HashMap<&str, f32>) -> f32 {
    vec.values().map(|v| v * v).sum::<f32>().sqrt()
}

fn is_stopword(w: &str) -> bool {
    matches!(
        w,
        "the" | "and" | "for" | "that" | "with" | "this" | "from" | "are" | "was" | "were"
            | "have" | "has" | "had" | "not" | "but" | "you" | "your" | "she" | "her" | "his"
            | "him" | "they" | "them" | "its" | "into" | "out" | "about" | "what" | "when"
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

        let hits = retrieve_relevant_memories(&docs, "Where did we put the astrolabe and star charts?", 2, 0.05);
        assert!(!hits.is_empty());
        assert_eq!(hits[0].id, "m2");
        assert!(hits[0].score > 0.1);
    }
}
