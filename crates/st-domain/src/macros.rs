//! SillyTavern-compatible macro substitution engine.
//!
//! Supports core template macros such as `{{user}}`, `{{char}}`,
//! `{{description}}`, `{{personality}}`, `{{scenario}}`, `{{persona}}`,
//! `{{time}}`, `{{date}}`, `{{weekday}}`, `{{newline}}`, `{{trim}}`,
//! `{{// comment}}`, `{{random:a,b,c}}`, and `{{roll:XdY}}`.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::Local;
use regex::{Captures, Regex};

use crate::CharacterCard;

static RNG_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Context values available during macro expansion.
#[derive(Debug, Clone, Default)]
pub struct MacroContext<'a> {
    pub user_name: &'a str,
    pub char_name: &'a str,
    pub persona: &'a str,
    pub description: &'a str,
    pub personality: &'a str,
    pub scenario: &'a str,
}

impl<'a> MacroContext<'a> {
    /// Builds a macro context from a character card and user persona details.
    pub fn from_card(card: &'a CharacterCard, user_name: &'a str, persona: &'a str) -> Self {
        Self {
            user_name,
            char_name: &card.data.name,
            persona,
            description: &card.data.description,
            personality: &card.data.personality,
            scenario: &card.data.scenario,
        }
    }
}

/// Expands SillyTavern `{{...}}` and legacy `<USER>` / `<BOT>` macros inside `input`.
pub fn substitute_macros(input: &str, ctx: &MacroContext<'_>) -> String {
    let pre = if input.contains('<') {
        let tag_re = Regex::new(r"(?i)<(user|bot|char)>").expect("valid tag macro regex");
        tag_re
            .replace_all(input, |caps: &Captures<'_>| {
                if caps[1].eq_ignore_ascii_case("user") {
                    ctx.user_name.to_string()
                } else {
                    ctx.char_name.to_string()
                }
            })
            .into_owned()
    } else {
        input.to_string()
    };

    if !pre.contains("{{") {
        return pre;
    }

    let now = Local::now();
    let re = Regex::new(r"\{\{([^{}]+)\}\}").expect("valid macro regex");

    let replaced = re.replace_all(&pre, |caps: &Captures<'_>| {
        let raw_expr = caps[1].trim();
        let lower = raw_expr.to_ascii_lowercase();

        if raw_expr.starts_with("//") {
            return String::new();
        }

        match lower.as_str() {
            "user" => ctx.user_name.to_string(),
            "char" => ctx.char_name.to_string(),
            "persona" => ctx.persona.to_string(),
            "description" => ctx.description.to_string(),
            "personality" => ctx.personality.to_string(),
            "scenario" => ctx.scenario.to_string(),
            "newline" => "\n".to_string(),
            "trim" => "{{__ST_TRIM__}}".to_string(),
            "time" => now.format("%H:%M").to_string(),
            "date" => now.format("%Y-%m-%d").to_string(),
            "weekday" => now.format("%A").to_string(),
            _ if lower.starts_with("random:") || lower.starts_with("pick:") => {
                let (_, rest) = raw_expr.split_once(':').unwrap_or(("", ""));
                let options: Vec<&str> = rest
                    .split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .collect();
                if options.is_empty() {
                    String::new()
                } else {
                    let idx = (next_pseudo_random() as usize) % options.len();
                    options[idx].to_string()
                }
            }
            _ if lower.starts_with("roll:") => {
                let (_, dice_expr) = raw_expr.split_once(':').unwrap_or(("", ""));
                roll_dice(dice_expr).to_string()
            }
            _ => caps[0].to_string(),
        }
    });

    // Apply {{trim}} behavior by collapsing surrounding whitespace around markers.
    if replaced.contains("{{__ST_TRIM__}}") {
        let trim_re = Regex::new(r"\s*\{\{__ST_TRIM__\}\}\s*").expect("valid trim regex");
        trim_re.replace_all(&replaced, "").into_owned()
    } else {
        replaced.into_owned()
    }
}

fn next_pseudo_random() -> u64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9e37_79b9_7f4a_7c15);
    let seq = RNG_COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut x = nanos ^ seq.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    x.wrapping_mul(0x2545_f491_4f6c_dd1d)
}

fn roll_dice(expr: &str) -> i64 {
    let clean = expr.trim().to_ascii_lowercase();
    let Some((count_str, sides_str)) = clean.split_once('d') else {
        return 0;
    };
    let count = count_str.trim().parse::<u32>().unwrap_or(1).clamp(1, 100);
    let sides = sides_str.trim().parse::<u64>().unwrap_or(6).clamp(1, 10_000);
    let mut total: i64 = 0;
    for _ in 0..count {
        total += ((next_pseudo_random() % sides) + 1) as i64;
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn substitutes_core_and_utility_macros() {
        let ctx = MacroContext {
            user_name: "Alex",
            char_name: "Seraphina",
            persona: "Traveler",
            description: "Archivist",
            personality: "Calm",
            scenario: "Library",
        };

        let out = substitute_macros(
            "Hello {{USER}}, I am {{char}}!{{// hidden}}  {{trim}}  Pick: {{random:tea,coffee}}",
            &ctx,
        );
        assert!(out.starts_with("Hello Alex, I am Seraphina!Pick: "));
        assert!(out.ends_with("tea") || out.ends_with("coffee"));
    }

    #[test]
    fn rolls_dice_within_bounds() {
        let ctx = MacroContext::default();
        let out = substitute_macros("{{roll:2d6}}", &ctx);
        let value: i64 = out.parse().expect("numeric roll output");
        assert!((2..=12).contains(&value));
    }
}
