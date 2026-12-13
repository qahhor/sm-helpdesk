//! Служба расшифровки речи портала (план VC1, решение 0446). Один адрес: POST /v1/transcribe, тело - звук (Ogg Opus,
//! WebM, MP4/AAC, MP3, WAV), заголовок X-Language: ru, uz или en (пусто: язык по умолчанию службы). Ответ JSON:
//! {"text": "...", "language": "ru", "durationS": 12}. GET /health: готовность.
//!
//! Звук нигде не сохраняется: тело запроса в памяти идёт в ffmpeg через канал, PCM 16 кГц возвращается в память,
//! распознаётся и отбрасывается. Временных файлов нет, сеть наружу службе не нужна (своя внутренняя сеть compose).
//! Запросы обрабатываются по одному: распознавание занимает все ядра, очередь держит фоновый процесс портала.

use std::io::{Read, Write};
use std::process::{Command, Stdio};

/// Предел звука, байт: час разговора в MP3 128 кбит/с около 58 МБ.
const MAX_BYTES: usize = 80_000_000;
/// Предел длительности после разбора, секунд.
const MAX_SECONDS: usize = 3_600;

struct Model {
    /// Код языка в запросе: ru, uz, en.
    code: &'static str,
    /// Место в списке загруженных моделей: русский и английский делят одну модель en-ru-uk.
    models: usize,
    /// Языки модели, из которых распознаватель выбирает для каждого куска.
    langs: Vec<&'static str>,
}

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

fn load(dir: &str, file: &str, vad: &[u8], threads: usize) -> tinyasr::Models {
    let asr = std::fs::read(format!("{dir}/{file}")).unwrap_or_else(|e| panic!("asr: нет файла модели {file}: {e}"));
    let mut m = tinyasr::Models::load(tinyasr::Files { asr: &asr, vad }).unwrap_or_else(|e| panic!("asr: модель {file} не загружена: {e}"));
    m.set_threads(threads);
    m
}

/// Звук любого формата в PCM 16 кГц моно float через ffmpeg: тело в stdin, f32le из stdout, без файлов.
fn decode(audio: Vec<u8>) -> Result<Vec<f32>, String> {
    let mut child = Command::new("ffmpeg")
        .args(["-nostdin", "-loglevel", "error", "-i", "pipe:0", "-vn", "-ac", "1", "-ar", "16000", "-t", &MAX_SECONDS.to_string(), "-f", "f32le", "pipe:1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("ffmpeg: нет stdin")?;
    // Запись в отдельном потоке: иначе ffmpeg, заполнив stdout, ждёт чтения, а мы ждём конца записи.
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&audio);
    });
    let mut raw = Vec::new();
    child.stdout.take().ok_or("ffmpeg: нет stdout")?.read_to_end(&mut raw).map_err(|e| format!("ffmpeg: {e}"))?;
    let _ = writer.join();
    let status = child.wait().map_err(|e| format!("ffmpeg: {e}"))?;
    if !status.success() || raw.is_empty() {
        return Err("ffmpeg: звук не разобран".into());
    }
    Ok(raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

/// Строка JSON без библиотек: кавычки, обратная косая черта и управляющие знаки.
fn json_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Слова кусков в текст: пробел между словами, кроме слов "без пробела перед" (join).
fn text_of(pieces: impl Iterator<Item = Vec<tinyasr::Word>>) -> String {
    let mut text = String::new();
    for words in pieces {
        for w in words {
            if !text.is_empty() && !w.join {
                text.push(' ');
            }
            text.push_str(&w.text);
        }
    }
    text
}

fn transcribe(loaded: &[tinyasr::Models], models: &[Model], default_lang: &str, lang: &str, audio: Vec<u8>) -> Result<String, (u16, &'static str)> {
    let code = if lang.is_empty() { default_lang } else { lang };
    let model = models.iter().find(|m| m.code == code).ok_or((400, "language"))?;
    let pcm = decode(audio).map_err(|_| (422, "audio"))?;
    let duration = pcm.len() / tinyasr::SAMPLE_RATE as usize;
    let text = text_of(tinyasr::Transcription::new(&loaded[model.models], &pcm, &model.langs, tinyasr::DEFAULT_BEAM));
    Ok(format!("{{\"text\":{},\"language\":{},\"durationS\":{}}}", json_str(&text), json_str(model.code), duration))
}

/// Проверка готовности для docker healthcheck (в образе нет curl): `hub-asr health` спрашивает свой /health.
fn health() -> ! {
    let port = env("ASR_LISTEN", "0.0.0.0:8090").rsplit(':').next().unwrap_or("8090").to_string();
    let ok = std::net::TcpStream::connect(format!("127.0.0.1:{port}")).ok().and_then(|mut s| {
        s.set_read_timeout(Some(std::time::Duration::from_secs(2))).ok()?;
        s.write_all(b"GET /health HTTP/1.0\r\nHost: localhost\r\n\r\n").ok()?;
        let mut head = [0u8; 12];
        s.read_exact(&mut head).ok()?;
        Some(head.ends_with(b"200"))
    });
    std::process::exit(if ok == Some(true) { 0 } else { 1 })
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("health") {
        health();
    }
    let dir = env("ASR_MODELS", "/models");
    let threads: usize = env("ASR_THREADS", "4").parse().unwrap_or(4);
    let default_lang = env("ASR_DEFAULT_LANGUAGE", "ru");
    let vad = std::fs::read(format!("{dir}/silero_vad.onnx")).expect("asr: нет silero_vad.onnx");
    // Русский: модель en-ru-uk. Узбекский: латиница и узбекская речь с русскими словами (модель uz). Английский: en.
    let loaded = vec![load(&dir, "en-ru-uk.tzf", &vad, threads), load(&dir, "uz.tzf", &vad, threads)];
    let models = vec![
        Model { code: "ru", models: 0, langs: vec!["ru"] },
        Model { code: "uz", models: 1, langs: vec!["uz-Latn", "uz-Latin-Russian"] },
        Model { code: "en", models: 0, langs: vec!["en"] },
    ];
    let addr = env("ASR_LISTEN", "0.0.0.0:8090");
    let server = tiny_http::Server::http(&addr).expect("asr: адрес не открыт");
    eprintln!("asr: готов на {addr}, языки ru, uz, en, по умолчанию {default_lang}");
    let json = tiny_http::Header::from_bytes("Content-Type", "application/json; charset=utf-8").expect("заголовок");
    for mut request in server.incoming_requests() {
        let reply = |status: u16, body: String| tiny_http::Response::from_string(body).with_status_code(status).with_header(json.clone());
        let response = match (request.method(), request.url()) {
            (tiny_http::Method::Get, "/health") => reply(200, "{\"ok\":true}".into()),
            (tiny_http::Method::Post, "/v1/transcribe") => {
                let lang = request.headers().iter().find(|h| h.field.equiv("X-Language")).map(|h| h.value.as_str().trim().to_ascii_lowercase()).unwrap_or_default();
                if request.body_length().is_some_and(|n| n > MAX_BYTES) {
                    reply(413, "{\"error\":\"too_large\"}".into())
                } else {
                    let mut audio = Vec::new();
                    let read = request.as_reader().take(MAX_BYTES as u64 + 1).read_to_end(&mut audio);
                    if read.is_err() || audio.is_empty() {
                        reply(400, "{\"error\":\"body\"}".into())
                    } else if audio.len() > MAX_BYTES {
                        reply(413, "{\"error\":\"too_large\"}".into())
                    } else {
                        match transcribe(&loaded, &models, &default_lang, &lang, audio) {
                            Ok(body) => reply(200, body),
                            Err((status, code)) => reply(status, format!("{{\"error\":{}}}", json_str(code))),
                        }
                    }
                }
            }
            _ => reply(404, "{\"error\":\"not_found\"}".into()),
        };
        let _ = request.respond(response);
    }
}
