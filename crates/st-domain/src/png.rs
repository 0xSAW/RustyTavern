//! Lossless PNG `tEXt` chunk reader/writer for SillyTavern `chara` and `ccv3` cards.
//!
//! Matches `src/character-card-parser.js` in upstream SillyTavern:
//! - Reading checks `ccv3` first, falling back to `chara`.
//! - Writing strips existing `chara`/`ccv3` chunks and inserts both before `IEND`.

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};

use crate::{CharacterCard, DomainError};

const PNG_SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];

#[derive(Debug, Clone)]
struct PngChunk {
    kind: [u8; 4],
    data: Vec<u8>,
}

impl PngChunk {
    fn encode(&self) -> Vec<u8> {
        let len = (self.data.len() as u32).to_be_bytes();
        let mut hasher = crc32fast::Hasher::new();
        hasher.update(&self.kind);
        hasher.update(&self.data);
        let crc = hasher.finalize().to_be_bytes();

        let mut out = Vec::with_capacity(12 + self.data.len());
        out.extend_from_slice(&len);
        out.extend_from_slice(&self.kind);
        out.extend_from_slice(&self.data);
        out.extend_from_slice(&crc);
        out
    }
}

fn parse_chunks(bytes: &[u8]) -> Result<Vec<PngChunk>, DomainError> {
    if bytes.len() < 8 || bytes[..8] != PNG_SIGNATURE {
        return Err(DomainError::InvalidPng);
    }

    let mut offset = 8;
    let mut chunks = Vec::new();
    while offset + 12 <= bytes.len() {
        let len = u32::from_be_bytes(
            bytes[offset..offset + 4]
                .try_into()
                .map_err(|_| DomainError::InvalidPng)?,
        ) as usize;
        offset += 4;

        let kind: [u8; 4] = bytes[offset..offset + 4]
            .try_into()
            .map_err(|_| DomainError::InvalidPng)?;
        offset += 4;

        if offset + len + 4 > bytes.len() {
            return Err(DomainError::InvalidPng);
        }

        let data = bytes[offset..offset + len].to_vec();
        offset += len;

        // Skip CRC verification on read to tolerate quirky third-party PNG exporters,
        // while always emitting valid CRCs on write.
        offset += 4;

        let is_iend = kind == *b"IEND";
        chunks.push(PngChunk { kind, data });
        if is_iend {
            break;
        }
    }

    if chunks.is_empty() || chunks.last().map(|c| c.kind) != Some(*b"IEND") {
        return Err(DomainError::InvalidPng);
    }

    Ok(chunks)
}

fn decode_text_chunk(data: &[u8]) -> Option<(String, String)> {
    let nul_pos = data.iter().position(|&b| b == 0)?;
    let keyword = String::from_utf8_lossy(&data[..nul_pos]).into_owned();
    let text = String::from_utf8_lossy(&data[nul_pos + 1..]).into_owned();
    Some((keyword, text))
}

fn encode_text_chunk(keyword: &str, text: &str) -> PngChunk {
    let mut data = Vec::with_capacity(keyword.len() + 1 + text.len());
    data.extend_from_slice(keyword.as_bytes());
    data.push(0);
    data.extend_from_slice(text.as_bytes());
    PngChunk {
        kind: *b"tEXt",
        data,
    }
}

fn decode_payload_permissive(raw: &str) -> Result<String, DomainError> {
    let trimmed = raw.trim();
    if trimmed.starts_with('{') && trimmed.ends_with('}') {
        return Ok(trimmed.to_string());
    }

    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(trimmed)
        && let Ok(s) = String::from_utf8(bytes)
    {
        return Ok(s);
    }
    if let Ok(bytes) = base64::engine::general_purpose::STANDARD_NO_PAD.decode(trimmed)
        && let Ok(s) = String::from_utf8(bytes)
    {
        return Ok(s);
    }
    if let Ok(bytes) = base64::engine::general_purpose::URL_SAFE.decode(trimmed)
        && let Ok(s) = String::from_utf8(bytes)
    {
        return Ok(s);
    }
    if let Ok(bytes) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(trimmed)
        && let Ok(s) = String::from_utf8(bytes)
    {
        return Ok(s);
    }

    let decoded = base64::engine::general_purpose::STANDARD.decode(trimmed)?;
    Ok(String::from_utf8(decoded)?)
}

/// Extracts raw character JSON from a PNG card buffer (`ccv3` takes precedence over `chara`).
pub fn read_card_json_from_png(png_bytes: &[u8]) -> Result<String, DomainError> {
    let chunks = parse_chunks(png_bytes)?;

    let mut chara_payload: Option<String> = None;
    for chunk in &chunks {
        if chunk.kind != *b"tEXt" {
            continue;
        }
        if let Some((keyword, text)) = decode_text_chunk(&chunk.data) {
            let lower = keyword.to_ascii_lowercase();
            if lower == "ccv3" {
                return decode_payload_permissive(&text);
            } else if lower == "chara" && chara_payload.is_none() {
                chara_payload = Some(text);
            }
        }
    }

    let payload = chara_payload.ok_or(DomainError::MissingCardMetadata)?;
    decode_payload_permissive(&payload)
}

/// Parses a `CharacterCard` directly from a PNG buffer.
pub fn read_card_from_png(png_bytes: &[u8]) -> Result<CharacterCard, DomainError> {
    let json = read_card_json_from_png(png_bytes)?;
    CharacterCard::from_card_json(&json)
}

/// Embeds a `CharacterCard` into an existing PNG buffer as both `chara` (V2) and `ccv3` (V3) chunks.
pub fn write_card_to_png(png_bytes: &[u8], card: &CharacterCard) -> Result<Vec<u8>, DomainError> {
    let mut chunks = parse_chunks(png_bytes)?;

    chunks.retain(|chunk| {
        if chunk.kind != *b"tEXt" {
            return true;
        }
        match decode_text_chunk(&chunk.data) {
            Some((kw, _)) => {
                let lower = kw.to_ascii_lowercase();
                lower != "chara" && lower != "ccv3"
            }
            None => true,
        }
    });

    let v2_b64 = BASE64.encode(card.to_v2_json()?.as_bytes());
    let v3_b64 = BASE64.encode(card.to_v3_json()?.as_bytes());

    let insert_at = chunks.len() - 1; // Right before IEND
    chunks.insert(insert_at, encode_text_chunk("chara", &v2_b64));
    chunks.insert(insert_at + 1, encode_text_chunk("ccv3", &v3_b64));

    let mut out = Vec::from(PNG_SIGNATURE);
    for chunk in &chunks {
        out.extend_from_slice(&chunk.encode());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CardSpec;

    fn minimal_png() -> Vec<u8> {
        let mut out = Vec::from(PNG_SIGNATURE);
        // Minimal 1x1 IHDR
        out.extend_from_slice(
            &PngChunk {
                kind: *b"IHDR",
                data: vec![0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0],
            }
            .encode(),
        );
        out.extend_from_slice(
            &PngChunk {
                kind: *b"IEND",
                data: Vec::new(),
            }
            .encode(),
        );
        out
    }

    #[test]
    fn roundtrips_character_card_in_png() {
        let base_png = minimal_png();
        let mut card = CharacterCard::new(
            "Lyra",
            "Spacefaring navigator.",
            "Coordinates locked.",
            CardSpec::V2,
        )
        .unwrap();
        card.data.tags = vec!["sci-fi".to_string(), "navigator".to_string()];

        let encoded_png = write_card_to_png(&base_png, &card).unwrap();
        let decoded = read_card_from_png(&encoded_png).unwrap();

        assert_eq!(decoded.spec, CardSpec::V3); // ccv3 takes precedence on read
        assert_eq!(decoded.data.name, "Lyra");
        assert_eq!(decoded.data.description, "Spacefaring navigator.");
        assert_eq!(decoded.data.tags, vec!["sci-fi", "navigator"]);
    }

    #[test]
    fn errors_when_png_has_no_card_chunks() {
        let err = read_card_from_png(&minimal_png()).unwrap_err();
        assert!(matches!(err, DomainError::MissingCardMetadata));
    }
}
