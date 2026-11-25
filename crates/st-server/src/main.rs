use st_domain::{CardSpec, CharacterCard};

fn main() {
    let sample = CharacterCard::new(
        "RustyTavern",
        "Rust backend bootstrap.",
        "Server initialized.",
        CardSpec::V3,
    );
    println!("{} ({:?}) ready.", sample.name, sample.spec);
}
