//! Core domain models for RustyTavern.
//!
//! Pure data structures and business rules for character cards,
//! chat histories, lorebooks (World Info), and prompt pipelines.

/// Supported character card specification versions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CardSpec {
    V1,
    V2,
    V3,
}

/// Minimal representation of a character profile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CharacterCard {
    pub name: String,
    pub description: String,
    pub first_message: String,
    pub spec: CardSpec,
}

impl CharacterCard {
    /// Creates a new character card with the given specification version.
    pub fn new(
        name: impl Into<String>,
        description: impl Into<String>,
        first_message: impl Into<String>,
        spec: CardSpec,
    ) -> Self {
        Self {
            name: name.into(),
            description: description.into(),
            first_message: first_message.into(),
            spec,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_character_card() {
        let card = CharacterCard::new("Seraphina", "An archivist.", "Welcome.", CardSpec::V2);
        assert_eq!(card.name, "Seraphina");
        assert_eq!(card.spec, CardSpec::V2);
    }
}
