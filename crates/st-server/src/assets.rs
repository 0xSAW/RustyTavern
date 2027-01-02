use axum::{
    body::Body,
    extract::Request,
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use std::{io::SeekFrom, path::PathBuf};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncSeekExt},
};
use tokio_util::io::ReaderStream;

fn content_type(extension: &str) -> Option<&'static str> {
    Some(match extension {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "png" => "image/png",
        "wav" => "audio/wav",
        _ => return None,
    })
}

fn date(headers: &HeaderMap, name: header::HeaderName) -> Option<httpdate::HttpDate> {
    headers.get(name)?.to_str().ok()?.parse().ok()
}

pub async fn serve(root: PathBuf, request: Request) -> Result<Response, StatusCode> {
    let path = percent_encoding::percent_decode_str(request.uri().path())
        .decode_utf8()
        .map_err(|_| StatusCode::NOT_FOUND)?;
    let relative = path.strip_prefix('/').ok_or(StatusCode::NOT_FOUND)?;
    let relative = if relative.is_empty() {
        "index.html"
    } else {
        relative
    };
    // Only accept ordinary UI filenames, including on Windows.
    if relative.split('/').any(|s| {
        s.is_empty()
            || s.starts_with('.')
            || !s
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    }) {
        return Err(StatusCode::NOT_FOUND);
    }
    let mime = relative
        .rsplit_once('.')
        .and_then(|(_, ext)| content_type(ext))
        .ok_or(StatusCode::NOT_FOUND)?;
    let root = fs::canonicalize(root)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;
    let file_path = fs::canonicalize(root.join(relative))
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;
    if !file_path.starts_with(&root) {
        return Err(StatusCode::NOT_FOUND);
    }
    let mut file = fs::File::open(file_path)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;
    let meta = file
        .metadata()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if !meta.is_file() {
        return Err(StatusCode::NOT_FOUND);
    }

    let headers = request.headers();
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes");
    let modified = meta.modified().ok().map(httpdate::HttpDate::from);
    if let Some(time) = modified {
        if date(headers, header::IF_UNMODIFIED_SINCE).is_some_and(|t| time > t) {
            return Err(StatusCode::PRECONDITION_FAILED);
        }
        response = response.header(header::LAST_MODIFIED, time.to_string());
        if date(headers, header::IF_MODIFIED_SINCE).is_some_and(|t| time <= t) {
            return response
                .status(StatusCode::NOT_MODIFIED)
                .body(Body::empty())
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR);
        }
    }

    let size = meta.len();
    let mut length = size;
    if let Some(range) = headers.get(header::RANGE)
        && (!headers.contains_key(header::IF_RANGE)
            || modified.is_some_and(|t| date(headers, header::IF_RANGE) == Some(t)))
    {
        let ranges = range
            .to_str()
            .ok()
            .and_then(|v| http_range_header::parse_range_header(v).ok())
            .filter(|_| size > 0)
            .and_then(|v| v.validate(size).ok());
        let Some([range]) = ranges.as_deref() else {
            return Ok((
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(header::CONTENT_RANGE, format!("bytes */{size}"))],
            )
                .into_response());
        };
        let (start, end) = (*range.start(), *range.end());
        file.seek(SeekFrom::Start(start))
            .await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        length = end - start + 1;
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    let body = if request.method() == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(ReaderStream::new(file.take(length)))
    };
    response
        .header(header::CONTENT_LENGTH, length)
        .body(body)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    fn ui() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../st-desktop/ui")
    }

    async fn fetch(req: axum::http::request::Builder) -> Response {
        serve(ui(), req.body(Body::empty()).unwrap())
            .await
            .into_response()
    }

    #[tokio::test]
    async fn every_shipped_asset_is_served_intact() {
        let mut dirs = vec![ui()];
        while let Some(dir) = dirs.pop() {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    dirs.push(path);
                    continue;
                }
                let name = path
                    .strip_prefix(ui())
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .replace('\\', "/");
                let res = fetch(Request::get(format!("/{name}?v=1"))).await;
                assert_eq!(res.status(), StatusCode::OK, "{name}");
                let bytes = std::fs::read(path).unwrap();
                assert_eq!(to_bytes(res.into_body(), bytes.len()).await.unwrap(), bytes);
            }
        }
    }

    #[tokio::test]
    async fn root_head_cache_and_ranges() {
        let head = fetch(Request::head("/")).await;
        assert_eq!(
            head.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        let modified = head.headers()[header::LAST_MODIFIED].clone();
        assert!(to_bytes(head.into_body(), 0).await.unwrap().is_empty());
        let cached = fetch(Request::get("/").header(header::IF_MODIFIED_SINCE, modified)).await;
        assert_eq!(cached.status(), StatusCode::NOT_MODIFIED);
        let wav = "/sounds/velvet.wav";
        let res = fetch(Request::get(wav).header(header::RANGE, "bytes=8-11")).await;
        assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.headers()[header::CONTENT_TYPE], "audio/wav");
        assert_eq!(res.headers()[header::CONTENT_LENGTH], "4");
        assert_eq!(&to_bytes(res.into_body(), 4).await.unwrap()[..], b"WAVE");
        let invalid = fetch(Request::get(wav).header(header::RANGE, "bytes=99999999-")).await;
        assert_eq!(invalid.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }

    #[tokio::test]
    async fn refuses_missing_and_non_ui_paths() {
        for uri in [
            "/missing.js",
            "/%2e%2e/index.html",
            "/a%5Cb.js",
            "/file.bin",
        ] {
            assert_eq!(
                fetch(Request::get(uri)).await.status(),
                StatusCode::NOT_FOUND
            );
        }
    }
}
