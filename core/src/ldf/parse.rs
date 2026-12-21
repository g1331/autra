//! Hand-written LIN 2.1 / 2.2 LDF lexer and recursive-descent parser.

use super::{
    LdfDiagnostic, LdfDiagnosticSeverity, LdfEncodingRule, LdfFrame, LdfFrameDirection,
    LdfFrameSignal, LdfMasterNode, LdfNodeAttribute, LdfProductId, LdfScheduleEntry,
    LdfScheduleSlotKind, LdfScheduleTable, LdfSignal, LdfSignalEncoding, LdfSignalInitValue,
    LdfSignalRepresentation, ParsedLdf,
};
use std::fs;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Eq)]
enum TokenKind {
    Ident(String),
    StringLit(String),
    Number(String),
    LBrace,
    RBrace,
    Colon,
    Semicolon,
    Comma,
    Equals,
}

#[derive(Clone, Debug)]
struct Token {
    kind: TokenKind,
    line: usize,
}

fn lex(source: &str) -> Result<Vec<Token>, LdfDiagnostic> {
    let bytes = source.as_bytes();
    let mut i = 0usize;
    let mut line = 1usize;
    let mut tokens = Vec::new();
    while let Some(character) = source[i..].chars().next() {
        let ch = bytes[i];
        if ch == b'\n' {
            line += 1;
            i += 1;
        } else if ch.is_ascii_whitespace() {
            i += 1;
        } else if ch == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
        } else if ch == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            let start_line = line;
            i += 2;
            let mut closed = false;
            while i + 1 < bytes.len() {
                if bytes[i] == b'\n' {
                    line += 1;
                }
                if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    i += 2;
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                return Err(LdfDiagnostic {
                    severity: LdfDiagnosticSeverity::Error,
                    code: "LDF_UNTERMINATED_COMMENT".into(),
                    line: start_line,
                    message: "unterminated block comment".into(),
                });
            }
        } else if ch == b'"' {
            let start_line = line;
            i += 1;
            let mut text = String::new();
            let mut closed = false;
            let mut escaped = false;
            for c in source[i..].chars() {
                i += c.len_utf8();
                if c == '\n' {
                    line += 1;
                }
                if escaped {
                    escaped = false;
                } else if c == '\\' {
                    escaped = true;
                    continue;
                } else if c == '"' {
                    closed = true;
                    break;
                }
                text.push(c);
            }
            if !closed {
                return Err(LdfDiagnostic {
                    severity: LdfDiagnosticSeverity::Error,
                    code: "LDF_UNTERMINATED_STRING".into(),
                    line: start_line,
                    message: "unterminated string literal".into(),
                });
            }
            tokens.push(Token {
                kind: TokenKind::StringLit(text),
                line: start_line,
            });
        } else if matches!(ch, b'{' | b'}' | b':' | b';' | b',' | b'=') {
            let kind = match ch {
                b'{' => TokenKind::LBrace,
                b'}' => TokenKind::RBrace,
                b':' => TokenKind::Colon,
                b';' => TokenKind::Semicolon,
                b',' => TokenKind::Comma,
                _ => TokenKind::Equals,
            };
            tokens.push(Token { kind, line });
            i += 1;
        } else if ch.is_ascii_digit()
            || (ch == b'-' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit())
        {
            let start = i;
            if ch == b'-' {
                i += 1;
            }
            if i + 1 < bytes.len() && bytes[i] == b'0' && matches!(bytes[i + 1], b'x' | b'X') {
                i += 2;
                while i < bytes.len() && bytes[i].is_ascii_hexdigit() {
                    i += 1;
                }
            } else {
                while i < bytes.len() && bytes[i].is_ascii_digit() {
                    i += 1;
                }
                if i < bytes.len() && bytes[i] == b'.' {
                    i += 1;
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                }
                if i < bytes.len() && matches!(bytes[i], b'e' | b'E') {
                    i += 1;
                    if i < bytes.len() && matches!(bytes[i], b'+' | b'-') {
                        i += 1;
                    }
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                }
            }
            tokens.push(Token {
                kind: TokenKind::Number(source[start..i].to_owned()),
                line,
            });
        } else if ch.is_ascii_alphabetic() || ch == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            tokens.push(Token {
                kind: TokenKind::Ident(source[start..i].to_owned()),
                line,
            });
        } else {
            return Err(LdfDiagnostic {
                severity: LdfDiagnosticSeverity::Error,
                code: "LDF_UNEXPECTED_CHAR".into(),
                line,
                message: format!("unexpected character '{character}'"),
            });
        }
    }
    Ok(tokens)
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    diagnostics: Vec<LdfDiagnostic>,
}

impl Parser {
    fn new(tokens: Vec<Token>) -> Self {
        Self {
            tokens,
            pos: 0,
            diagnostics: Vec::new(),
        }
    }

    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn current_line(&self) -> usize {
        self.peek()
            .map(|t| t.line)
            .or_else(|| self.tokens.last().map(|t| t.line))
            .unwrap_or(1)
    }

    fn next(&mut self) -> Option<Token> {
        let tok = self.tokens.get(self.pos)?.clone();
        self.pos += 1;
        Some(tok)
    }

    fn err(&self, code: &str, line: usize, message: impl Into<String>) -> LdfDiagnostic {
        LdfDiagnostic {
            severity: LdfDiagnosticSeverity::Error,
            code: code.into(),
            line,
            message: message.into(),
        }
    }

    fn warn(&mut self, code: &str, line: usize, message: impl Into<String>) {
        self.diagnostics.push(LdfDiagnostic {
            severity: LdfDiagnosticSeverity::Warning,
            code: code.into(),
            line,
            message: message.into(),
        });
    }

    fn expect(&mut self, expected: &TokenKind, label: &str) -> Result<usize, LdfDiagnostic> {
        let line = self.current_line();
        match self.next() {
            Some(tok) if &tok.kind == expected => Ok(tok.line),
            Some(tok) => Err(self.err(
                "LDF_SYNTAX_ERROR",
                tok.line,
                format!("expected {label}, found {:?}", tok.kind),
            )),
            None => Err(self.err(
                "LDF_SYNTAX_ERROR",
                line,
                format!("unexpected end of file; expected {label}"),
            )),
        }
    }

    fn expect_ident(&mut self, label: &str) -> Result<(String, usize), LdfDiagnostic> {
        let line = self.current_line();
        match self.next() {
            Some(Token {
                kind: TokenKind::Ident(s),
                line,
            }) => Ok((s, line)),
            Some(tok) => Err(self.err(
                "LDF_SYNTAX_ERROR",
                tok.line,
                format!("expected {label}, found {:?}", tok.kind),
            )),
            None => Err(self.err(
                "LDF_SYNTAX_ERROR",
                line,
                format!("unexpected end of file; expected {label}"),
            )),
        }
    }

    fn expect_string_or_number(&mut self, label: &str) -> Result<(String, usize), LdfDiagnostic> {
        let line = self.current_line();
        match self.next() {
            Some(Token {
                kind: TokenKind::StringLit(s) | TokenKind::Number(s),
                line,
            }) => Ok((s, line)),
            Some(tok) => Err(self.err(
                "LDF_SYNTAX_ERROR",
                tok.line,
                format!("expected {label}, found {:?}", tok.kind),
            )),
            None => Err(self.err(
                "LDF_SYNTAX_ERROR",
                line,
                format!("unexpected end of file; expected {label}"),
            )),
        }
    }

    fn expect_number(&mut self, label: &str) -> Result<(String, usize), LdfDiagnostic> {
        let line = self.current_line();
        match self.next() {
            Some(Token {
                kind: TokenKind::Number(s),
                line,
            }) => Ok((s, line)),
            Some(tok) => Err(self.err(
                "LDF_SYNTAX_ERROR",
                tok.line,
                format!("expected {label}, found {:?}", tok.kind),
            )),
            None => Err(self.err(
                "LDF_SYNTAX_ERROR",
                line,
                format!("unexpected end of file; expected {label}"),
            )),
        }
    }

    fn parse_u64(&self, raw: &str, line: usize, label: &str) -> Result<u64, LdfDiagnostic> {
        let parsed = if let Some(hex) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
            u64::from_str_radix(hex, 16)
        } else {
            raw.parse::<u64>()
        };
        parsed.map_err(|_| {
            self.err(
                "LDF_INVALID_NUMBER",
                line,
                format!("invalid unsigned integer '{raw}' for {label}"),
            )
        })
    }

    fn parse_i64(&self, raw: &str, line: usize, label: &str) -> Result<i64, LdfDiagnostic> {
        let parsed = if let Some(hex) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
            i64::from_str_radix(hex, 16)
        } else {
            raw.parse::<i64>()
        };
        parsed.map_err(|_| {
            self.err(
                "LDF_INVALID_NUMBER",
                line,
                format!("invalid signed integer '{raw}' for {label}"),
            )
        })
    }

    fn parse_f64(&self, raw: &str, line: usize, label: &str) -> Result<f64, LdfDiagnostic> {
        raw.parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .ok_or_else(|| {
                self.err(
                    "LDF_INVALID_NUMBER",
                    line,
                    format!("invalid numeric value '{raw}' for {label}"),
                )
            })
    }

    fn skip_braced_block(&mut self) -> Result<(), LdfDiagnostic> {
        let start_line = self.expect(&TokenKind::LBrace, "'{'")?;
        let mut depth = 1usize;
        while depth > 0 {
            let Some(tok) = self.next() else {
                return Err(self.err(
                    "LDF_UNCLOSED_BLOCK",
                    start_line,
                    "unclosed '{' block before end of file",
                ));
            };
            match tok.kind {
                TokenKind::LBrace => depth += 1,
                TokenKind::RBrace => depth -= 1,
                _ => {}
            }
        }
        Ok(())
    }

    fn skip_until_semicolon(&mut self) {
        while let Some(tok) = self.next() {
            if tok.kind == TokenKind::Semicolon {
                break;
            }
            if tok.kind == TokenKind::LBrace {
                let mut depth = 1usize;
                while depth > 0 {
                    match self.next().map(|t| t.kind) {
                        Some(TokenKind::LBrace) => depth += 1,
                        Some(TokenKind::RBrace) => depth -= 1,
                        None => break,
                        _ => {}
                    }
                }
                break;
            }
        }
    }

    fn parse_nodes(&mut self) -> Result<(LdfMasterNode, Vec<String>), LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Nodes")?;
        let mut master = None;
        let mut slaves = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (kw, line) = self.expect_ident("Master or Slaves")?;
            self.expect(&TokenKind::Colon, "':'")?;
            if kw.eq_ignore_ascii_case("Master") {
                let (name, _) = self.expect_ident("master node name")?;
                self.expect(&TokenKind::Comma, "','")?;
                let (tb_raw, tb_line) = self.expect_number("master timebase")?;
                let timebase_ms = self.parse_f64(&tb_raw, tb_line, "master timebase")?;
                let (tb_unit, tb_u_line) = self.expect_ident("ms")?;
                if !tb_unit.eq_ignore_ascii_case("ms") {
                    return Err(self.err(
                        "LDF_INVALID_UNIT",
                        tb_u_line,
                        format!("expected 'ms' unit for master timebase, found '{tb_unit}'"),
                    ));
                }
                self.expect(&TokenKind::Comma, "','")?;
                let (j_raw, j_line) = self.expect_number("master jitter")?;
                let jitter_ms = self.parse_f64(&j_raw, j_line, "master jitter")?;
                let (j_unit, j_u_line) = self.expect_ident("ms")?;
                if !j_unit.eq_ignore_ascii_case("ms") {
                    return Err(self.err(
                        "LDF_INVALID_UNIT",
                        j_u_line,
                        format!("expected 'ms' unit for master jitter, found '{j_unit}'"),
                    ));
                }
                self.expect(&TokenKind::Semicolon, "';'")?;
                master = Some(LdfMasterNode {
                    name,
                    timebase_ms,
                    jitter_ms,
                });
            } else if kw.eq_ignore_ascii_case("Slaves") {
                loop {
                    let (slave, _) = self.expect_ident("slave node name")?;
                    slaves.push(slave);
                    if self.peek().is_some_and(|t| t.kind == TokenKind::Comma) {
                        self.next();
                    } else {
                        break;
                    }
                }
                self.expect(&TokenKind::Semicolon, "';'")?;
            } else {
                return Err(self.err(
                    "LDF_SYNTAX_ERROR",
                    line,
                    format!("unexpected entry '{kw}' in Nodes section"),
                ));
            }
        }
        let master = master.ok_or_else(|| {
            self.err(
                "LDF_MISSING_MASTER",
                self.current_line(),
                "Nodes section is missing a Master declaration",
            )
        })?;
        Ok((master, slaves))
    }

    fn parse_signals(&mut self) -> Result<Vec<LdfSignal>, LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Signals")?;
        let mut signals = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (name, line) = self.expect_ident("signal name")?;
            self.expect(&TokenKind::Colon, "':'")?;
            let (size_raw, size_line) = self.expect_number("signal size")?;
            let bit_size = u16::try_from(self.parse_u64(&size_raw, size_line, "signal size")?)
                .map_err(|_| {
                    self.err(
                        "LDF_INVALID_NUMBER",
                        size_line,
                        format!("signal '{name}' size out of range"),
                    )
                })?;
            self.expect(&TokenKind::Comma, "','")?;
            let init_value = if self.peek().is_some_and(|t| t.kind == TokenKind::LBrace) {
                self.next();
                let mut bytes = Vec::new();
                while let Some(btok) = self.peek() {
                    if btok.kind == TokenKind::RBrace {
                        self.next();
                        break;
                    }
                    let (b_raw, b_line) = self.expect_number("init byte")?;
                    let b = u8::try_from(self.parse_u64(&b_raw, b_line, "init byte")?).map_err(
                        |_| {
                            self.err(
                                "LDF_INVALID_NUMBER",
                                b_line,
                                format!("signal '{name}' init byte '{b_raw}' exceeds 255"),
                            )
                        },
                    )?;
                    bytes.push(b);
                    if self.peek().is_some_and(|t| t.kind == TokenKind::Comma) {
                        self.next();
                    }
                }
                LdfSignalInitValue::Bytes(bytes)
            } else {
                let (init_raw, init_line) = self.expect_number("signal initial value")?;
                LdfSignalInitValue::Scalar(self.parse_u64(
                    &init_raw,
                    init_line,
                    "signal initial value",
                )?)
            };
            self.expect(&TokenKind::Comma, "','")?;
            let (publisher, _) = self.expect_ident("signal publisher")?;
            let mut subscribers = Vec::new();
            while self.peek().is_some_and(|t| t.kind == TokenKind::Comma) {
                self.next();
                let (sub, _) = self.expect_ident("signal subscriber")?;
                subscribers.push(sub);
            }
            self.expect(&TokenKind::Semicolon, "';'")?;
            signals.push(LdfSignal {
                name,
                bit_size,
                init_value,
                publisher,
                subscribers,
                line,
            });
        }
        Ok(signals)
    }

    fn parse_frames(&mut self) -> Result<Vec<LdfFrame>, LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Frames")?;
        let mut frames = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (name, line) = self.expect_ident("frame name")?;
            self.expect(&TokenKind::Colon, "':'")?;
            let (id_raw, id_line) = self.expect_number("frame id")?;
            let id = u8::try_from(self.parse_u64(&id_raw, id_line, "frame id")?)
                .ok()
                .filter(|&v| v <= 59)
                .ok_or_else(|| {
                    self.err(
                        "LDF_INVALID_FRAME_ID",
                        id_line,
                        format!("unconditional frame '{name}' id '{id_raw}' must be in 0..=59"),
                    )
                })?;
            self.expect(&TokenKind::Comma, "','")?;
            let (publisher, _) = self.expect_ident("frame publisher")?;
            self.expect(&TokenKind::Comma, "','")?;
            let (len_raw, len_line) = self.expect_number("frame length")?;
            let length = u8::try_from(self.parse_u64(&len_raw, len_line, "frame length")?)
                .ok()
                .filter(|&v| (1..=8).contains(&v))
                .ok_or_else(|| {
                    self.err(
                        "LDF_INVALID_FRAME_LENGTH",
                        len_line,
                        format!("frame '{name}' length '{len_raw}' must be in 1..=8 bytes"),
                    )
                })?;
            self.expect(&TokenKind::LBrace, "'{' for frame signals")?;
            let mut frame_signals = Vec::new();
            while let Some(stok) = self.peek() {
                if stok.kind == TokenKind::RBrace {
                    self.next();
                    break;
                }
                let (sig_name, sig_line) = self.expect_ident("frame signal name")?;
                self.expect(&TokenKind::Comma, "','")?;
                let (off_raw, off_line) = self.expect_number("signal bit offset")?;
                let bit_offset =
                    u16::try_from(self.parse_u64(&off_raw, off_line, "signal bit offset")?)
                        .ok()
                        .filter(|&off| off < u16::from(length) * 8)
                        .ok_or_else(|| {
                            self.err(
                                "LDF_INVALID_BIT_OFFSET",
                                off_line,
                                format!(
                                    "signal '{sig_name}' bit offset '{off_raw}' exceeds frame size"
                                ),
                            )
                        })?;
                self.expect(&TokenKind::Semicolon, "';'")?;
                frame_signals.push(LdfFrameSignal {
                    signal_name: sig_name,
                    bit_offset,
                    line: sig_line,
                });
            }
            frames.push(LdfFrame {
                name,
                id,
                publisher,
                length,
                direction: LdfFrameDirection::Rx,
                signals: frame_signals,
                line,
            });
        }
        Ok(frames)
    }

    fn parse_schedule_tables(&mut self) -> Result<Vec<LdfScheduleTable>, LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Schedule_tables")?;
        let mut tables = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (table_name, table_line) = self.expect_ident("schedule table name")?;
            self.expect(&TokenKind::LBrace, "'{' for schedule entries")?;
            let mut entries = Vec::new();
            while let Some(etok) = self.peek() {
                if etok.kind == TokenKind::RBrace {
                    self.next();
                    break;
                }
                let (item, item_line) = self.expect_ident("schedule entry frame or command")?;
                let kind = if item == "MasterReq" {
                    LdfScheduleSlotKind::MasterReq
                } else if item == "SlaveResp" {
                    LdfScheduleSlotKind::SlaveResp
                } else if matches!(
                    item.as_str(),
                    "AssignNAD"
                        | "AssignFrameId"
                        | "AssignFrameIdRange"
                        | "ConditionalChangeNAD"
                        | "DataDump"
                        | "SaveConfiguration"
                        | "FreeFormat"
                ) {
                    // Skip command arguments inside '{ ... }' before 'delay'.
                    if self.peek().is_some_and(|t| t.kind == TokenKind::LBrace) {
                        self.skip_braced_block()?;
                    }
                    self.warn(
                        "LDF_UNCONSUMED_SCHEDULE_COMMAND",
                        item_line,
                        format!(
                            "schedule table '{table_name}' command '{item}' is parsed but not consumed in generated master ECUC"
                        ),
                    );
                    LdfScheduleSlotKind::UnsupportedCommand(item)
                } else {
                    LdfScheduleSlotKind::Frame(item)
                };
                let (delay_kw, delay_line) = self.expect_ident("'delay'")?;
                if !delay_kw.eq_ignore_ascii_case("delay") {
                    return Err(self.err(
                        "LDF_SYNTAX_ERROR",
                        delay_line,
                        format!("expected 'delay' in schedule entry, found '{delay_kw}'"),
                    ));
                }
                let (ms_raw, ms_line) = self.expect_number("slot delay")?;
                let delay_ms = self.parse_f64(&ms_raw, ms_line, "slot delay")?;
                let (unit, unit_line) = self.expect_ident("'ms'")?;
                if !unit.eq_ignore_ascii_case("ms") {
                    return Err(self.err(
                        "LDF_INVALID_UNIT",
                        unit_line,
                        format!("expected 'ms' unit for schedule delay, found '{unit}'"),
                    ));
                }
                self.expect(&TokenKind::Semicolon, "';'")?;
                entries.push(LdfScheduleEntry {
                    kind,
                    delay_ms,
                    line: item_line,
                });
            }
            tables.push(LdfScheduleTable {
                name: table_name,
                entries,
                line: table_line,
            });
        }
        Ok(tables)
    }

    fn parse_node_attributes(&mut self) -> Result<Vec<LdfNodeAttribute>, LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Node_attributes")?;
        let mut attrs = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (slave_name, line) = self.expect_ident("slave name in Node_attributes")?;
            self.expect(&TokenKind::LBrace, "'{' for slave attributes")?;
            let mut attr = LdfNodeAttribute {
                slave_name: slave_name.clone(),
                lin_protocol: None,
                configured_nad: None,
                initial_nad: None,
                product_id: None,
                response_error: None,
                line,
            };
            while let Some(atok) = self.peek() {
                if atok.kind == TokenKind::RBrace {
                    self.next();
                    break;
                }
                let (field, fline) = self.expect_ident("node attribute field")?;
                match field.as_str() {
                    "LIN_protocol" => {
                        self.expect(&TokenKind::Equals, "'='")?;
                        let (val, _) = self.expect_string_or_number("LIN_protocol")?;
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        attr.lin_protocol = Some(val);
                    }
                    "configured_NAD" => {
                        self.expect(&TokenKind::Equals, "'='")?;
                        let (raw, nl) = self.expect_number("configured_NAD")?;
                        let nad = u8::try_from(self.parse_u64(&raw, nl, "configured_NAD")?)
                            .map_err(|_| {
                                self.err("LDF_INVALID_NUMBER", nl, "configured_NAD out of range")
                            })?;
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        attr.configured_nad = Some(nad);
                    }
                    "initial_NAD" => {
                        self.expect(&TokenKind::Equals, "'='")?;
                        let (raw, nl) = self.expect_number("initial_NAD")?;
                        let nad = u8::try_from(self.parse_u64(&raw, nl, "initial_NAD")?).map_err(
                            |_| self.err("LDF_INVALID_NUMBER", nl, "initial_NAD out of range"),
                        )?;
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        attr.initial_nad = Some(nad);
                    }
                    "product_id" => {
                        self.expect(&TokenKind::Equals, "'='")?;
                        let (s_raw, sl) = self.expect_number("supplier_id")?;
                        let supplier_id =
                            u16::try_from(self.parse_u64(&s_raw, sl, "supplier_id")?).map_err(
                                |_| self.err("LDF_INVALID_NUMBER", sl, "supplier_id out of range"),
                            )?;
                        self.expect(&TokenKind::Comma, "','")?;
                        let (f_raw, fl) = self.expect_number("function_id")?;
                        let function_id =
                            u16::try_from(self.parse_u64(&f_raw, fl, "function_id")?).map_err(
                                |_| self.err("LDF_INVALID_NUMBER", fl, "function_id out of range"),
                            )?;
                        let variant_id =
                            if self.peek().is_some_and(|t| t.kind == TokenKind::Comma) {
                                self.next();
                                let (v_raw, vl) = self.expect_number("variant_id")?;
                                Some(
                                    u8::try_from(self.parse_u64(&v_raw, vl, "variant_id")?)
                                        .map_err(|_| {
                                            self.err(
                                                "LDF_INVALID_NUMBER",
                                                vl,
                                                "variant_id out of range",
                                            )
                                        })?,
                                )
                            } else {
                                None
                            };
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        attr.product_id = Some(LdfProductId {
                            supplier_id,
                            function_id,
                            variant_id,
                        });
                    }
                    "response_error" => {
                        self.expect(&TokenKind::Equals, "'='")?;
                        let (sig, _) = self.expect_ident("response_error signal")?;
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        attr.response_error = Some(sig);
                    }
                    "configurable_frames" => {
                        self.warn(
                            "LDF_UNCONSUMED_CONFIGURABLE_FRAMES",
                            fline,
                            format!(
                                "Node_attributes '{slave_name}' configurable_frames block is parsed but not consumed in master ECUC"
                            ),
                        );
                        self.skip_braced_block()?;
                    }
                    _ => {
                        // Other optional LIN 2.1/2.2 slave attributes (P2_min, ST_min, N_As_timeout, fault_state_signals, etc.).
                        self.skip_until_semicolon();
                    }
                }
            }
            attrs.push(attr);
        }
        Ok(attrs)
    }

    fn parse_signal_encoding_types(&mut self) -> Result<Vec<LdfSignalEncoding>, LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Signal_encoding_types")?;
        let mut encodings = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (name, line) = self.expect_ident("signal encoding type name")?;
            self.expect(&TokenKind::LBrace, "'{' for encoding rules")?;
            let mut rules = Vec::new();
            while let Some(rtok) = self.peek() {
                if rtok.kind == TokenKind::RBrace {
                    self.next();
                    break;
                }
                let (kind, kline) = self.expect_ident("encoding rule kind")?;
                match kind.as_str() {
                    "physical_value" => {
                        self.expect(&TokenKind::Comma, "','")?;
                        let (min_raw, min_l) = self.expect_number("physical min")?;
                        let min_value = self.parse_i64(&min_raw, min_l, "physical min")?;
                        self.expect(&TokenKind::Comma, "','")?;
                        let (max_raw, max_l) = self.expect_number("physical max")?;
                        let max_value = self.parse_i64(&max_raw, max_l, "physical max")?;
                        self.expect(&TokenKind::Comma, "','")?;
                        let (sc_raw, sc_l) = self.expect_number("scale")?;
                        let scale = self.parse_f64(&sc_raw, sc_l, "scale")?;
                        self.expect(&TokenKind::Comma, "','")?;
                        let (off_raw, off_l) = self.expect_number("offset")?;
                        let offset = self.parse_f64(&off_raw, off_l, "offset")?;
                        let unit = if self.peek().is_some_and(|t| t.kind == TokenKind::Comma) {
                            self.next();
                            let (u, _) = self.expect_string_or_number("unit")?;
                            Some(u)
                        } else {
                            None
                        };
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        rules.push(LdfEncodingRule::Physical {
                            min_value,
                            max_value,
                            scale,
                            offset,
                            unit,
                        });
                    }
                    "logical_value" => {
                        self.expect(&TokenKind::Comma, "','")?;
                        let (val_raw, vl) = self.expect_number("logical value")?;
                        let value = self.parse_i64(&val_raw, vl, "logical value")?;
                        let description = if self.peek().is_some_and(|t| t.kind == TokenKind::Comma)
                        {
                            self.next();
                            let (d, _) = self.expect_string_or_number("logical description")?;
                            Some(d)
                        } else {
                            None
                        };
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        rules.push(LdfEncodingRule::Logical { value, description });
                    }
                    "bcd_value" => {
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        rules.push(LdfEncodingRule::Bcd);
                    }
                    "ascii_value" => {
                        self.expect(&TokenKind::Semicolon, "';'")?;
                        rules.push(LdfEncodingRule::Ascii);
                    }
                    _ => {
                        return Err(self.err(
                            "LDF_SYNTAX_ERROR",
                            kline,
                            format!("unknown encoding rule '{kind}' in Signal_encoding_types"),
                        ));
                    }
                }
            }
            encodings.push(LdfSignalEncoding { name, rules, line });
        }
        Ok(encodings)
    }

    fn parse_signal_representation(
        &mut self,
    ) -> Result<Vec<LdfSignalRepresentation>, LdfDiagnostic> {
        self.expect(&TokenKind::LBrace, "'{' after Signal_representation")?;
        let mut reps = Vec::new();
        while let Some(tok) = self.peek() {
            if tok.kind == TokenKind::RBrace {
                self.next();
                break;
            }
            let (encoding_name, line) = self.expect_ident("encoding name")?;
            self.expect(&TokenKind::Colon, "':'")?;
            let mut signals = Vec::new();
            loop {
                let (sig, _) = self.expect_ident("signal name")?;
                signals.push(sig);
                if self.peek().is_some_and(|t| t.kind == TokenKind::Comma) {
                    self.next();
                } else {
                    break;
                }
            }
            self.expect(&TokenKind::Semicolon, "';'")?;
            reps.push(LdfSignalRepresentation {
                encoding_name,
                signals,
                line,
            });
        }
        Ok(reps)
    }

    fn parse_file(mut self) -> Result<ParsedLdf, LdfDiagnostic> {
        let mut protocol_version = None;
        let mut language_version = None;
        let mut speed_bps = None;
        let mut channel_name = None;
        let mut nodes = None;
        let mut signals = Vec::new();
        let mut frames = Vec::new();
        let mut schedule_tables = Vec::new();
        let mut node_attributes = Vec::new();
        let mut signal_encodings = Vec::new();
        let mut signal_representations = Vec::new();

        while self.peek().is_some() {
            let (kw, line) = self.expect_ident("top-level LDF keyword")?;
            match kw.as_str() {
                "LIN_description_file" => {
                    self.expect(&TokenKind::Semicolon, "';'")?;
                }
                "LIN_protocol_version" => {
                    self.expect(&TokenKind::Equals, "'='")?;
                    let (v, _) = self.expect_string_or_number("LIN_protocol_version")?;
                    self.expect(&TokenKind::Semicolon, "';'")?;
                    protocol_version = Some(v);
                }
                "LIN_language_version" => {
                    self.expect(&TokenKind::Equals, "'='")?;
                    let (v, _) = self.expect_string_or_number("LIN_language_version")?;
                    self.expect(&TokenKind::Semicolon, "';'")?;
                    language_version = Some(v);
                }
                "LIN_speed" => {
                    self.expect(&TokenKind::Equals, "'='")?;
                    let (raw, nl) = self.expect_number("LIN_speed")?;
                    let val = self.parse_f64(&raw, nl, "LIN_speed")?;
                    let (unit, ul) = self.expect_ident("kbps or bps")?;
                    let bps = if unit.eq_ignore_ascii_case("kbps") {
                        (val * 1000.0).round() as u64
                    } else if unit.eq_ignore_ascii_case("bps") {
                        val.round() as u64
                    } else {
                        return Err(self.err(
                            "LDF_INVALID_UNIT",
                            ul,
                            format!("expected 'kbps' or 'bps' for LIN_speed, found '{unit}'"),
                        ));
                    };
                    if !(1000..=20_000).contains(&bps) {
                        return Err(self.err(
                            "LDF_INVALID_SPEED",
                            nl,
                            format!("LIN_speed {bps} bps is outside standard 1000..=20000 bps"),
                        ));
                    }
                    self.expect(&TokenKind::Semicolon, "';'")?;
                    speed_bps = Some(bps as u32);
                }
                "Channel_name" => {
                    self.expect(&TokenKind::Equals, "'='")?;
                    let (v, _) = self.expect_string_or_number("Channel_name")?;
                    self.expect(&TokenKind::Semicolon, "';'")?;
                    channel_name = Some(v);
                }
                "Nodes" => {
                    nodes = Some(self.parse_nodes()?);
                }
                "Signals" => {
                    signals = self.parse_signals()?;
                }
                "Diagnostic_signals" | "Diagnostic_frames" => {
                    self.skip_braced_block()?;
                }
                "Frames" => {
                    frames = self.parse_frames()?;
                }
                "Schedule_tables" => {
                    schedule_tables = self.parse_schedule_tables()?;
                }
                "Node_attributes" => {
                    node_attributes = self.parse_node_attributes()?;
                }
                "Signal_encoding_types" => {
                    signal_encodings = self.parse_signal_encoding_types()?;
                }
                "Signal_representation" => {
                    signal_representations = self.parse_signal_representation()?;
                }
                "Sporadic_frames" | "Event_triggered_frames" => {
                    self.warn(
                        "LDF_UNCONSUMED_SECTION",
                        line,
                        format!(
                            "LDF section '{kw}' is not consumed by the supported AUTOSAR R24-11 LIN master profile"
                        ),
                    );
                    self.skip_braced_block()?;
                }
                other => {
                    self.warn(
                        "LDF_UNKNOWN_SECTION",
                        line,
                        format!("unrecognized LDF top-level section '{other}' was skipped"),
                    );
                    if self.peek().is_some_and(|t| t.kind == TokenKind::LBrace) {
                        self.skip_braced_block()?;
                    } else {
                        self.skip_until_semicolon();
                    }
                }
            }
        }

        let protocol_version = protocol_version.ok_or_else(|| {
            self.err(
                "LDF_MISSING_HEADER",
                1,
                "missing required LIN_protocol_version declaration",
            )
        })?;
        let language_version = language_version.ok_or_else(|| {
            self.err(
                "LDF_MISSING_HEADER",
                1,
                "missing required LIN_language_version declaration",
            )
        })?;
        let speed_bps = speed_bps.ok_or_else(|| {
            self.err(
                "LDF_MISSING_HEADER",
                1,
                "missing required LIN_speed declaration",
            )
        })?;
        let (master, slaves) = nodes
            .ok_or_else(|| self.err("LDF_MISSING_NODES", 1, "missing required Nodes section"))?;

        for frame in &mut frames {
            frame.direction = if frame.publisher == master.name {
                LdfFrameDirection::Tx
            } else {
                LdfFrameDirection::Rx
            };
        }

        Ok(ParsedLdf {
            protocol_version,
            language_version,
            speed_bps,
            channel_name,
            master,
            slaves,
            signals,
            frames,
            schedule_tables,
            node_attributes,
            signal_encodings,
            signal_representations,
            diagnostics: self.diagnostics,
        })
    }
}

/// Parse an LDF 2.1 / 2.2 document from UTF-8 text.
pub fn parse_ldf(source: &str) -> Result<ParsedLdf, LdfDiagnostic> {
    let tokens = lex(source.strip_prefix('\u{feff}').unwrap_or(source))?;
    Parser::new(tokens).parse_file()
}

/// Read and parse an LDF 2.1 / 2.2 file from disk.
pub fn parse_ldf_file(path: &Path) -> Result<ParsedLdf, LdfDiagnostic> {
    let bytes = fs::read(path).map_err(|err| LdfDiagnostic {
        severity: LdfDiagnosticSeverity::Error,
        code: "LDF_IO_ERROR".into(),
        line: 0,
        message: format!("failed to read LDF '{}': {err}", path.display()),
    })?;
    parse_ldf(&crate::network_text::decode(&bytes))
}
