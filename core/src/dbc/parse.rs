use super::{
    DbcChannelInput, DbcChannelSummary, DbcDirection, DbcFinding, DbcFindingCode,
    DbcInspectionReport, DbcMessageSummary, DbcNoticeSeverity, DbcSignalSummary, DbcTextInput,
    DbcValueDescription, channel_source_id, frame_source_id, occupied_bits, signal_group_source_id,
    signal_source_id, valid_wire_length,
};
use crate::NetworkTextEncoding;
use crate::message::LocalizedText;
use can_dbc::{
    AttributeDefinition, AttributeValue, AttributeValueType, ByteOrder, Dbc, Message, MessageId,
    MultiplexIndicator, NumericValue, Signal, SignalExtendedValueType, ValueType,
};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const STANDARD_CAN_MAX: u32 = 0x7FF;
const EXTENDED_CAN_MAX: u32 = 0x1FFF_FFFF;
const DEFAULT_NOMINAL_BITRATE: u32 = 500_000;
const DEFAULT_FD_DATA_BITRATE: u32 = 2_000_000;
const DEFAULT_ECU_TX_PERIOD_MS: u32 = 10;
const MAX_PERIOD_MS: u32 = 65_535;
const VECTOR_INDEPENDENT_SIGNAL_MSG: &str = "VECTOR__INDEPENDENT_SIG_MSG";
const VECTOR_DUMMY_NODE: &str = "Vector__XXX";

/// Internal normalized signal ready for AUTOSAR ARXML emission.
#[derive(Clone, Debug)]
pub(crate) struct ParsedSignal {
    pub name: String,
    pub source_id: String,
    pub direction: DbcDirection,
    pub start_bit: u16,
    pub bit_length: u16,
    pub big_endian: bool,
    pub signed: bool,
    pub native_type: Option<&'static str>,
    pub initial_value: String,
    pub factor: f64,
    pub offset: f64,
    pub min: String,
    pub max: String,
    pub unit: String,
    pub receivers: Vec<String>,
    pub comment: Option<String>,
    pub value_descriptions: Vec<DbcValueDescription>,
    pub timeout_ms: u32,
    pub supported: bool,
}

/// Internal normalized `SIG_GROUP_` definition ready for AUTOSAR `ComSignalGroup` emission.
#[derive(Clone, Debug)]
pub(crate) struct ParsedSignalGroup {
    pub name: String,
    pub source_id: String,
    pub repetitions: u64,
    pub signal_names: Vec<String>,
}

/// Internal normalized frame ready for AUTOSAR ARXML emission.
#[derive(Clone, Debug)]
pub(crate) struct ParsedMessage {
    pub name: String,
    pub source_id: String,
    pub can_id: u32,
    pub extended: bool,
    pub fd: bool,
    pub dlc: u8,
    pub transmitter: String,
    pub has_regular_receivers: bool,
    pub direction: DbcDirection,
    pub cycle_time_ms: Option<u32>,
    pub comment: Option<String>,
    pub signals: Vec<ParsedSignal>,
    pub signal_groups: Vec<ParsedSignalGroup>,
}

/// Internal normalized CAN channel ready for AUTOSAR ARXML emission.
#[derive(Clone, Debug)]
pub(crate) struct ParsedChannel {
    pub channel_name: String,
    pub source_id: String,
    pub file_name: String,
    pub detected_encoding: NetworkTextEncoding,
    pub nominal_bitrate: u32,
    pub nominal_bitrate_explicit: bool,
    pub fd_enabled: bool,
    pub data_bitrate: Option<u32>,
    pub data_bitrate_explicit: bool,
    pub nodes: Vec<String>,
    pub messages: Vec<ParsedMessage>,
}

/// Complete parsed DBC bundle paired with its inspection report.
#[derive(Clone, Debug)]
pub(crate) struct ParsedDbcBundle {
    pub channels: Vec<ParsedChannel>,
    pub report: DbcInspectionReport,
}

/// Parsed input snapshot reusable across ECU selection, preview and publication.
/// This owns the source bytes and syntax trees; it is never serialized over IPC.
pub struct DbcImportSession {
    pub(super) inputs: Vec<DbcTextInput>,
    pub(super) channels: Vec<DbcChannelInput>,
    databases: Vec<(Dbc, NetworkTextEncoding)>,
    pub(super) encoding: NetworkTextEncoding,
}

impl DbcImportSession {
    /// Read and parse each input exactly once.
    pub fn read(
        channels: &[DbcChannelInput],
        encoding: NetworkTextEncoding,
    ) -> Result<Self, LocalizedText> {
        let inputs = read_channel_inputs(channels)?;
        let databases = inputs
            .iter()
            .map(|input| parse_single_dbc(input, encoding))
            .collect::<Result<_, _>>()?;
        Ok(Self {
            channels: channels.to_vec(),
            inputs,
            databases,
            encoding,
        })
    }

    pub(super) fn bundle(&self, ecu: Option<&str>) -> Result<ParsedDbcBundle, LocalizedText> {
        summarize_dbc_bundle(
            &self.inputs,
            self.databases.iter().map(|(dbc, enc)| Ok((dbc, *enc))),
            ecu,
            true,
        )
    }

    /// Source signal totals in input channel order, including omitted messages.
    pub fn channel_signal_counts(&self) -> impl Iterator<Item = u32> + '_ {
        self.databases.iter().map(|(dbc, _)| {
            dbc.messages.iter().fold(0u32, |total, message| {
                total.saturating_add(u32::try_from(message.signals.len()).unwrap_or(u32::MAX))
            })
        })
    }

    /// Inspect a candidate without repeating decoding or syntax parsing.
    pub fn inspect(&self, ecu: Option<&str>) -> Result<DbcInspectionReport, LocalizedText> {
        Ok(self.bundle(ecu)?.report)
    }
}

/// Inspect one or more `.dbc` files on disk and return a structured pre-import report.
pub fn inspect_dbc_files(
    channels: &[DbcChannelInput],
    ecu_node: Option<&str>,
) -> Result<DbcInspectionReport, LocalizedText> {
    inspect_dbc_files_with_encoding(channels, ecu_node, NetworkTextEncoding::Auto)
}

/// Inspect one or more `.dbc` files on disk using an explicit text encoding (or `Auto`).
pub fn inspect_dbc_files_with_encoding(
    channels: &[DbcChannelInput],
    ecu_node: Option<&str>,
    encoding: NetworkTextEncoding,
) -> Result<DbcInspectionReport, LocalizedText> {
    let inputs = read_channel_inputs(channels)?;
    Ok(parse_dbc_bundle_with_encoding(&inputs, ecu_node, encoding)?.report)
}

/// Inspect one or more in-memory `.dbc` byte buffers (used by tests and callers).
pub fn inspect_dbc_texts(
    channels: &[DbcTextInput],
    ecu_node: Option<&str>,
) -> Result<DbcInspectionReport, LocalizedText> {
    inspect_dbc_texts_with_encoding(channels, ecu_node, NetworkTextEncoding::Auto)
}

/// Inspect one or more in-memory `.dbc` byte buffers using an explicit text encoding (or `Auto`).
pub fn inspect_dbc_texts_with_encoding(
    channels: &[DbcTextInput],
    ecu_node: Option<&str>,
    encoding: NetworkTextEncoding,
) -> Result<DbcInspectionReport, LocalizedText> {
    Ok(parse_dbc_bundle_with_encoding(channels, ecu_node, encoding)?.report)
}

pub(crate) fn read_channel_inputs(
    channels: &[DbcChannelInput],
) -> Result<Vec<DbcTextInput>, LocalizedText> {
    if channels.is_empty() {
        return Err(crate::product_message!("backend.dbc.channels_required"));
    }
    let mut inputs = Vec::with_capacity(channels.len());
    for entry in channels {
        let path = Path::new(&entry.path);
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("dbc"))
        {
            return Err(crate::product_message!(
                "backend.dbc.extension_required",
                "path" => path.display()
            ));
        }
        let bytes = crate::arxml::read_bounded_file(path)?;
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("bus.dbc")
            .to_owned();
        let channel_name = if entry.channel_name.trim().is_empty() {
            path.file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or("CanChannel")
                .to_owned()
        } else {
            entry.channel_name.trim().to_owned()
        };
        inputs.push(DbcTextInput {
            channel_name,
            file_name,
            bytes,
        });
    }
    Ok(inputs)
}

#[cfg(test)]
thread_local! { static SYNTAX_PARSE_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

fn parse_single_dbc(
    input: &DbcTextInput,
    encoding: NetworkTextEncoding,
) -> Result<(Dbc, NetworkTextEncoding), LocalizedText> {
    if input.bytes.is_empty() {
        return Err(crate::product_message!("backend.dbc.empty_file"));
    }
    let decoded = crate::network_text::decode_with_encoding(&input.bytes, encoding);
    let text = decoded.text;
    if text.trim().is_empty() {
        return Err(crate::product_message!(
            "backend.dbc.parse_failed",
            "file" => &input.file_name,
            "error" => "empty file"
        ));
    }
    #[cfg(test)]
    SYNTAX_PARSE_COUNT.with(|count| count.set(count.get() + 1));
    let dbc = Dbc::try_from(text.as_ref()).map_err(|error| {
        crate::product_message!(
            "backend.dbc.parse_failed",
            "file" => &input.file_name,
            "error" => error.to_string()
        )
    })?;
    // Pest grammar can accept empty/comment-only input with no DBC sections at all.
    let has_dbc_header = text.contains("VERSION")
        || text.contains("BU_:")
        || text.contains("BO_")
        || text.contains("BS_:");
    if !has_dbc_header || (dbc.messages.is_empty() && dbc.nodes.is_empty()) {
        return Err(crate::product_message!(
            "backend.dbc.empty_database",
            "file" => &input.file_name
        ));
    }
    Ok((dbc, decoded.encoding))
}

pub(crate) fn parse_dbc_bundle(
    inputs: &[DbcTextInput],
    ecu_node: Option<&str>,
) -> Result<ParsedDbcBundle, LocalizedText> {
    parse_dbc_bundle_with_encoding(inputs, ecu_node, NetworkTextEncoding::Auto)
}

pub(crate) fn parse_dbc_bundle_with_encoding(
    inputs: &[DbcTextInput],
    ecu_node: Option<&str>,
    encoding: NetworkTextEncoding,
) -> Result<ParsedDbcBundle, LocalizedText> {
    parse_dbc_bundle_with_options(inputs, ecu_node, true, encoding)
}

#[cfg(test)]
pub(crate) fn parse_dbc_bundle_for_delta(
    inputs: &[DbcTextInput],
    ecu_node: Option<&str>,
) -> Result<ParsedDbcBundle, LocalizedText> {
    parse_dbc_bundle_for_delta_with_encoding(inputs, ecu_node, NetworkTextEncoding::Auto)
}

pub(crate) fn parse_dbc_bundle_for_delta_with_encoding(
    inputs: &[DbcTextInput],
    ecu_node: Option<&str>,
    encoding: NetworkTextEncoding,
) -> Result<ParsedDbcBundle, LocalizedText> {
    parse_dbc_bundle_with_options(inputs, ecu_node, false, encoding)
}

fn parse_dbc_bundle_with_options(
    inputs: &[DbcTextInput],
    ecu_node: Option<&str>,
    require_rx_signals: bool,
    encoding: NetworkTextEncoding,
) -> Result<ParsedDbcBundle, LocalizedText> {
    let databases = inputs
        .iter()
        .map(|input| parse_single_dbc(input, encoding))
        .collect::<Result<Vec<_>, _>>()?;
    summarize_dbc_bundle(
        inputs,
        databases.iter().map(|(dbc, enc)| Ok((dbc, *enc))),
        ecu_node,
        require_rx_signals,
    )
}

pub(super) fn parse_dbc_for_channel_addition(
    input: &DbcTextInput,
    explicit_node: Option<&str>,
    default_node: &str,
    encoding: NetworkTextEncoding,
) -> Result<(ParsedDbcBundle, bool), LocalizedText> {
    let (dbc, detected_encoding) = parse_single_dbc(input, encoding)?;
    let nodes = dbc_nodes(&dbc);
    let matched = explicit_node.is_none() && nodes.contains(default_node);
    let selected = explicit_node
        .or(matched.then_some(default_node))
        .or_else(|| {
            nodes
                .first()
                .map(String::as_str)
                .filter(|_| nodes.len() == 1)
        });
    let bundle = summarize_dbc_bundle(
        std::slice::from_ref(input),
        std::iter::once(Ok((&dbc, detected_encoding))),
        selected,
        false,
    )?;
    Ok((bundle, matched))
}

fn summarize_dbc_bundle<'a>(
    inputs: &[DbcTextInput],
    databases: impl Iterator<Item = Result<(&'a Dbc, NetworkTextEncoding), LocalizedText>>,
    ecu_node: Option<&str>,
    require_rx_signals: bool,
) -> Result<ParsedDbcBundle, LocalizedText> {
    if inputs.is_empty() {
        return Err(crate::product_message!("backend.dbc.channels_required"));
    }
    let selected_ecu = ecu_node
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned);

    let mut unsupported_items = Vec::new();
    let mut conflicts = Vec::new();
    let mut all_nodes = BTreeSet::new();
    let mut seen_channels = BTreeSet::new();
    let mut parsed_channels = Vec::with_capacity(inputs.len());
    let mut source_signal_count = 0u32;

    for (input, dbc) in inputs.iter().zip(databases) {
        let channel_name = input.channel_name.trim().to_owned();
        if channel_name.is_empty() {
            return Err(crate::product_message!(
                "backend.dbc.channel_name_required",
                "file" => &input.file_name
            ));
        }
        if !seen_channels.insert(channel_name.to_ascii_lowercase()) {
            conflicts.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::DuplicateChannelName,
                channel: channel_name.clone(),
                message_name: None,
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.duplicate_channel",
                    "channel" => &channel_name
                ),
            });
        }
        let (dbc, detected_encoding) = dbc?;
        for message in &dbc.messages {
            source_signal_count = source_signal_count
                .saturating_add(u32::try_from(message.signals.len()).unwrap_or(u32::MAX));
        }
        let channel = analyze_channel(
            &channel_name,
            &input.file_name,
            detected_encoding,
            dbc,
            selected_ecu.as_deref(),
            &mut unsupported_items,
            &mut conflicts,
        );
        for node in &channel.nodes {
            all_nodes.insert(node.clone());
        }
        parsed_channels.push(channel);
    }

    // Derive unified ECU Tx period across all channels for singlecore-ecu-v1 COM.
    let mut tx_periods = BTreeSet::new();
    for channel in &parsed_channels {
        for message in &channel.messages {
            if message.direction == DbcDirection::Tx
                && message.signals.iter().any(|sig| sig.supported)
                && let Some(period) = message
                    .cycle_time_ms
                    .filter(|period| (1..=MAX_PERIOD_MS).contains(period))
            {
                tx_periods.insert(period);
            }
        }
    }
    let ecu_tx_period_ms = tx_periods
        .iter()
        .next()
        .copied()
        .unwrap_or(DEFAULT_ECU_TX_PERIOD_MS);
    if tx_periods.len() > 1 {
        for channel in &parsed_channels {
            for message in &channel.messages {
                if message.direction == DbcDirection::Tx
                    && message.signals.iter().any(|sig| sig.supported)
                    && let Some(declared) = message.cycle_time_ms
                    && declared != ecu_tx_period_ms
                {
                    unsupported_items.push(DbcFinding {
                        severity: DbcNoticeSeverity::Warning,
                        code: DbcFindingCode::MixedTxCycleTime,
                        channel: channel.channel_name.clone(),
                        message_name: Some(message.name.clone()),
                        signal_name: None,
                        message: crate::product_message!(
                            "backend.dbc.finding.mixed_tx_cycle_time",
                            "message" => &message.name,
                            "declared_ms" => declared,
                            "effective_ms" => ecu_tx_period_ms
                        ),
                    });
                }
            }
        }
    }

    let mut channel_summaries = Vec::with_capacity(parsed_channels.len());
    let mut total_messages = 0u32;
    let total_signals = source_signal_count;
    let mut rx_messages = 0u32;
    let mut tx_messages = 0u32;
    let mut rx_signals = 0u32;
    let mut tx_signals = 0u32;

    for channel in &parsed_channels {
        let mut ch_rx_msgs = 0u32;
        let mut ch_tx_msgs = 0u32;
        let mut ch_rx_sigs = 0u32;
        let mut ch_tx_sigs = 0u32;
        let mut msg_summaries = Vec::with_capacity(channel.messages.len());

        for message in &channel.messages {
            total_messages = total_messages.saturating_add(1);
            let mut mapped_sig_count = 0u32;
            let mut sig_summaries = Vec::with_capacity(message.signals.len());
            for signal in &message.signals {
                if signal.supported && signal.direction != DbcDirection::Ignored {
                    mapped_sig_count = mapped_sig_count.saturating_add(1);
                    match signal.direction {
                        DbcDirection::Rx => ch_rx_sigs = ch_rx_sigs.saturating_add(1),
                        DbcDirection::Tx => ch_tx_sigs = ch_tx_sigs.saturating_add(1),
                        DbcDirection::Ignored => {}
                    }
                }
                sig_summaries.push(DbcSignalSummary {
                    name: signal.name.clone(),
                    source_id: signal.source_id.clone(),
                    direction: signal.direction,
                    start_bit: signal.start_bit,
                    bit_length: signal.bit_length,
                    big_endian: signal.big_endian,
                    signed: signal.signed,
                    native_type: signal.native_type.map(str::to_owned),
                    factor: signal.factor,
                    offset: signal.offset,
                    unit: signal.unit.clone(),
                    timeout_ms: (signal.timeout_ms > 0).then_some(signal.timeout_ms),
                    supported: signal.supported,
                    comment: signal.comment.clone(),
                    value_descriptions: signal.value_descriptions.clone(),
                });
            }
            if mapped_sig_count > 0 {
                match message.direction {
                    DbcDirection::Rx => ch_rx_msgs = ch_rx_msgs.saturating_add(1),
                    DbcDirection::Tx => ch_tx_msgs = ch_tx_msgs.saturating_add(1),
                    DbcDirection::Ignored => {}
                }
            }
            msg_summaries.push(DbcMessageSummary {
                name: message.name.clone(),
                source_id: message.source_id.clone(),
                can_id: message.can_id,
                extended: message.extended,
                fd: message.fd,
                dlc: message.dlc,
                transmitter: message.transmitter.clone(),
                direction: message.direction,
                cycle_time_ms: message.cycle_time_ms,
                mapped_signal_count: mapped_sig_count,
                total_signal_count: u32::try_from(message.signals.len()).unwrap_or(u32::MAX),
                comment: message.comment.clone(),
                signals: sig_summaries,
            });
        }

        rx_messages = rx_messages.saturating_add(ch_rx_msgs);
        tx_messages = tx_messages.saturating_add(ch_tx_msgs);
        rx_signals = rx_signals.saturating_add(ch_rx_sigs);
        tx_signals = tx_signals.saturating_add(ch_tx_sigs);

        channel_summaries.push(DbcChannelSummary {
            channel_name: channel.channel_name.clone(),
            source_id: channel.source_id.clone(),
            file_name: channel.file_name.clone(),
            detected_encoding: channel.detected_encoding,
            nominal_bitrate: channel.nominal_bitrate,
            fd_enabled: channel.fd_enabled,
            data_bitrate: channel.data_bitrate,
            nodes: channel.nodes.clone(),
            total_messages: u32::try_from(channel.messages.len()).unwrap_or(u32::MAX),
            rx_messages: ch_rx_msgs,
            tx_messages: ch_tx_msgs,
            rx_signals: ch_rx_sigs,
            tx_signals: ch_tx_sigs,
            messages: msg_summaries,
        });
    }

    if let Some(ecu) = &selected_ecu {
        if rx_signals == 0 && tx_signals == 0 {
            conflicts.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::NoMappedSignals,
                channel: String::new(),
                message_name: None,
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.no_mapped_signals",
                    "ecu" => ecu
                ),
            });
        } else if require_rx_signals
            && rx_signals == 0
            && parsed_channels.iter().any(|channel| {
                channel
                    .messages
                    .iter()
                    .any(|message| message.has_regular_receivers)
            })
        {
            conflicts.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::MissingRxSignals,
                channel: String::new(),
                message_name: None,
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.missing_rx_signals",
                    "ecu" => ecu
                ),
            });
        }
    }

    let can_import =
        selected_ecu.is_some() && conflicts.is_empty() && (rx_signals > 0 || tx_signals > 0);

    let imported_signal_count = if selected_ecu.is_some() {
        rx_signals.saturating_add(tx_signals)
    } else {
        parsed_channels
            .iter()
            .flat_map(|c| &c.messages)
            .flat_map(|m| &m.signals)
            .filter(|s| s.supported)
            .count() as u32
    };
    let report = DbcInspectionReport {
        nodes: all_nodes.into_iter().collect(),
        selected_ecu_node: selected_ecu,
        ecu_tx_period_ms,
        channels: channel_summaries,
        total_messages,
        total_signals,
        imported_signal_count,
        skipped_signal_count: total_signals.saturating_sub(imported_signal_count),
        rx_messages,
        tx_messages,
        rx_signals,
        tx_signals,
        unsupported_items,
        conflicts,
        can_import,
    };

    Ok(ParsedDbcBundle {
        channels: parsed_channels,
        report,
    })
}

fn dbc_nodes(dbc: &Dbc) -> BTreeSet<String> {
    let mut nodes = BTreeSet::new();
    for node in &dbc.nodes {
        if !node.0.is_empty() && node.0 != VECTOR_DUMMY_NODE {
            nodes.insert(node.0.clone());
        }
    }
    for msg in &dbc.messages {
        if let Some(tx) = &msg.transmitter
            && !tx.is_empty()
            && tx != VECTOR_DUMMY_NODE
        {
            nodes.insert(tx.clone());
        }
        for sig in &msg.signals {
            for rx in &sig.receivers {
                if !rx.is_empty() && rx != VECTOR_DUMMY_NODE {
                    nodes.insert(rx.clone());
                }
            }
        }
    }
    for extra in &dbc.message_transmitters {
        for tx in &extra.transmitter {
            if !tx.is_empty() && tx != VECTOR_DUMMY_NODE {
                nodes.insert(tx.clone());
            }
        }
    }

    nodes
}

fn analyze_channel(
    channel_name: &str,
    file_name: &str,
    detected_encoding: NetworkTextEncoding,
    dbc: &Dbc,
    ecu_node: Option<&str>,
    unsupported: &mut Vec<DbcFinding>,
    conflicts: &mut Vec<DbcFinding>,
) -> ParsedChannel {
    let nodes = dbc_nodes(dbc);

    let bus_type_fd = database_attribute(dbc, "BusType")
        .and_then(attr_as_str)
        .is_some_and(|value| {
            let upper = value.to_ascii_uppercase();
            upper.contains("CAN FD") || upper.contains("CANFD") || upper.contains("CAN_FD")
        });
    let explicit_nominal_bitrate = database_attribute(dbc, "Baudrate")
        .and_then(attr_as_u32)
        .map(normalize_bitrate_bps)
        .filter(|rate| (10_000..=1_000_000).contains(rate));
    let nominal_bitrate = explicit_nominal_bitrate.unwrap_or(DEFAULT_NOMINAL_BITRATE);
    let configured_fd_bitrate = database_attribute(dbc, "BaudrateCANFD")
        .or_else(|| database_attribute(dbc, "DBName_CANFD_Baudrate"))
        .and_then(attr_as_u32)
        .map(normalize_bitrate_bps)
        .filter(|rate| (100_000..=16_000_000).contains(rate));

    let vframe_enum = message_enum_values(dbc, "VFrameFormat");
    let mut seen_ids = BTreeSet::new();
    let mut messages = Vec::new();
    let mut any_fd = bus_type_fd || configured_fd_bitrate.is_some();

    for msg in &dbc.messages {
        if msg.name == VECTOR_INDEPENDENT_SIGNAL_MSG {
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Info,
                code: DbcFindingCode::IndependentSignalMessage,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.independent_signal_message",
                    "channel" => channel_name
                ),
            });
            continue;
        }

        let (can_id, extended) = match msg.id {
            MessageId::Standard(id) => (u32::from(id), false),
            MessageId::Extended(id) => (id, true),
        };
        if (!extended && can_id > STANDARD_CAN_MAX) || (extended && can_id > EXTENDED_CAN_MAX) {
            conflicts.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::InvalidCanId,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.invalid_can_id",
                    "message" => &msg.name,
                    "id" => format!("0x{can_id:X}")
                ),
            });
            continue;
        }
        if !seen_ids.insert((extended, can_id)) {
            conflicts.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::DuplicateCanId,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.duplicate_can_id",
                    "channel" => channel_name,
                    "message" => &msg.name,
                    "id" => format!("0x{can_id:X}")
                ),
            });
            continue;
        }

        let msg_fd = is_message_fd(dbc, msg, vframe_enum.as_deref());
        if msg_fd {
            any_fd = true;
        }
        let dlc_u8 = u8::try_from(msg.size).ok();
        let valid_len = dlc_u8.is_some_and(|len| valid_wire_length(msg_fd, len));
        let dlc = dlc_u8.unwrap_or(0);

        let transmitter = msg
            .transmitter
            .clone()
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| VECTOR_DUMMY_NODE.to_owned());
        let mut extra_transmitters = Vec::new();
        for entry in &dbc.message_transmitters {
            if entry.message_id == msg.id {
                for tx in &entry.transmitter {
                    if tx != &transmitter
                        && tx != VECTOR_DUMMY_NODE
                        && !extra_transmitters.contains(tx)
                    {
                        extra_transmitters.push(tx.clone());
                    }
                }
            }
        }
        if !extra_transmitters.is_empty() {
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Info,
                code: DbcFindingCode::MultipleTransmitters,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.multiple_transmitters",
                    "message" => &msg.name,
                    "transmitters" => extra_transmitters.join(", ")
                ),
            });
        }

        let is_tx = ecu_node.is_some_and(|ecu| {
            transmitter == ecu || extra_transmitters.iter().any(|extra| extra == ecu)
        });
        let any_rx = ecu_node.is_some_and(|ecu| {
            !is_tx
                && msg
                    .signals
                    .iter()
                    .any(|sig| sig.receivers.iter().any(|rx| rx == ecu))
        });
        let direction = if is_tx {
            DbcDirection::Tx
        } else if any_rx {
            DbcDirection::Rx
        } else {
            DbcDirection::Ignored
        };

        if !valid_len {
            let finding = DbcFinding {
                severity: if direction != DbcDirection::Ignored || ecu_node.is_none() {
                    DbcNoticeSeverity::Error
                } else {
                    DbcNoticeSeverity::Warning
                },
                code: DbcFindingCode::InvalidFrameLength,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.invalid_frame_length",
                    "message" => &msg.name,
                    "length" => msg.size
                ),
            };
            if finding.severity == DbcNoticeSeverity::Error {
                conflicts.push(finding);
            } else {
                unsupported.push(finding);
            }
        }

        if msg.signals.is_empty() {
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Warning,
                code: DbcFindingCode::EmptyMessage,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.dbc.finding.empty_message",
                    "message" => &msg.name
                ),
            });
        }

        let cycle_time_ms = dbc
            .resolved_message_attribute(msg.id, "GenMsgCycleTime")
            .or_else(|| dbc.resolved_message_attribute(msg.id, "GenMsgCycleTimeFast"))
            .and_then(attr_as_u32)
            .filter(|ms| *ms > 0);
        let msg_timeout_ms = dbc
            .resolved_message_attribute(msg.id, "GenMsgTimeoutTime")
            .and_then(attr_as_u32)
            .unwrap_or(0);
        let has_ext_mux = dbc
            .extended_multiplex
            .iter()
            .any(|ext| ext.message_id == msg.id);

        let mut parsed_signals = Vec::with_capacity(msg.signals.len());
        let mut analysis = MessageSignalAnalysis {
            channel_name,
            dbc,
            msg,
            can_id,
            extended,
            dlc,
            valid_len,
            msg_timeout_ms,
            has_ext_mux,
            inspect_all_plain: ecu_node.is_none(),
            occupied_plain: BTreeMap::new(),
        };

        for sig in &msg.signals {
            let sig_direction = if is_tx {
                DbcDirection::Tx
            } else if ecu_node.is_some_and(|ecu| sig.receivers.iter().any(|rx| rx == ecu)) {
                DbcDirection::Rx
            } else {
                DbcDirection::Ignored
            };

            let parsed_sig = analysis.analyze(sig, sig_direction, unsupported, conflicts);
            parsed_signals.push(parsed_sig);
        }

        // SWS_Com_00291: signals sharing an Rx I-PDU without update bits share one deadline.
        if direction == DbcDirection::Rx {
            let nonzero_timeouts: BTreeSet<u32> = parsed_signals
                .iter()
                .filter(|sig| {
                    sig.supported && sig.direction == DbcDirection::Rx && sig.timeout_ms > 0
                })
                .map(|sig| sig.timeout_ms)
                .collect();
            if nonzero_timeouts.len() > 1
                && let Some(&shortest) = nonzero_timeouts.iter().next()
            {
                for sig in &mut parsed_signals {
                    if sig.supported
                        && sig.direction == DbcDirection::Rx
                        && sig.timeout_ms > shortest
                    {
                        unsupported.push(DbcFinding {
                            severity: DbcNoticeSeverity::Warning,
                            code: DbcFindingCode::MixedRxFrameTimeout,
                            channel: channel_name.to_owned(),
                            message_name: Some(msg.name.clone()),
                            signal_name: Some(sig.name.clone()),
                            message: crate::product_message!(
                                "backend.dbc.finding.mixed_rx_frame_timeout",
                                "message" => &msg.name,
                                "signal" => &sig.name,
                                "declared_ms" => sig.timeout_ms,
                                "effective_ms" => shortest
                            ),
                        });
                        sig.timeout_ms = shortest;
                    }
                }
            }
        }

        let signal_groups = analyze_message_signal_groups(
            &GroupAnalysisContext {
                channel_name,
                dbc,
                msg,
                can_id,
                extended,
                direction,
                ecu_node,
            },
            &parsed_signals,
            unsupported,
        );

        let has_regular_receivers = parsed_signals.iter().any(|signal| {
            signal.supported
                && signal.receivers.iter().any(|receiver| {
                    receiver != &transmitter && !extra_transmitters.contains(receiver)
                })
        });
        messages.push(ParsedMessage {
            name: msg.name.clone(),
            source_id: frame_source_id(channel_name, extended, can_id),
            can_id,
            extended,
            fd: msg_fd,
            dlc,
            transmitter,
            has_regular_receivers,
            direction,
            cycle_time_ms,
            comment: dbc.message_comment(msg.id).map(str::to_owned),
            signals: parsed_signals,
            signal_groups,
        });
    }

    for sg in &dbc.signal_groups {
        let (can_id, extended) = match sg.message_id {
            MessageId::Standard(id) => (u32::from(id), false),
            MessageId::Extended(id) => (id, true),
        };
        if !seen_ids.contains(&(extended, can_id)) {
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Warning,
                code: DbcFindingCode::ValidationFailed,
                channel: channel_name.to_owned(),
                message_name: None,
                signal_name: Some(sg.name.clone()),
                message: crate::product_message!(
                    "backend.dbc.finding.signal_group_unknown_message",
                    "channel" => channel_name,
                    "group" => &sg.name,
                    "id" => format!("0x{can_id:X}")
                ),
            });
        }
    }

    let data_bitrate = if any_fd {
        Some(configured_fd_bitrate.unwrap_or(DEFAULT_FD_DATA_BITRATE))
    } else {
        None
    };

    ParsedChannel {
        channel_name: channel_name.to_owned(),
        source_id: channel_source_id(channel_name),
        file_name: file_name.to_owned(),
        detected_encoding,
        nominal_bitrate,
        nominal_bitrate_explicit: explicit_nominal_bitrate.is_some(),
        fd_enabled: any_fd,
        data_bitrate,
        data_bitrate_explicit: configured_fd_bitrate.is_some(),
        nodes: nodes.into_iter().collect(),
        messages,
    }
}

struct MessageSignalAnalysis<'a> {
    channel_name: &'a str,
    dbc: &'a Dbc,
    msg: &'a Message,
    can_id: u32,
    extended: bool,
    dlc: u8,
    valid_len: bool,
    msg_timeout_ms: u32,
    has_ext_mux: bool,
    inspect_all_plain: bool,
    occupied_plain: BTreeMap<u32, String>,
}

impl MessageSignalAnalysis<'_> {
    fn analyze(
        &mut self,
        sig: &Signal,
        direction: DbcDirection,
        unsupported: &mut Vec<DbcFinding>,
        conflicts: &mut Vec<DbcFinding>,
    ) -> ParsedSignal {
        let Self {
            channel_name,
            dbc,
            msg,
            can_id,
            extended,
            dlc,
            valid_len,
            msg_timeout_ms,
            has_ext_mux,
            inspect_all_plain,
            ..
        } = *self;
        let occupied_plain = &mut self.occupied_plain;
        let big_endian = matches!(sig.byte_order, ByteOrder::BigEndian);
        let signed = matches!(sig.value_type, ValueType::Signed);
        let start_bit = u16::try_from(sig.start_bit).unwrap_or(u16::MAX);
        let bit_length = u16::try_from(sig.size).unwrap_or(u16::MAX);
        let mut supported = true;

        let is_mux = sig.multiplexer_indicator != MultiplexIndicator::Plain
            || (has_ext_mux
                && dbc.extended_multiplex.iter().any(|ext| {
                    ext.message_id == msg.id
                        && (ext.signal_name == sig.name || ext.multiplexor_signal_name == sig.name)
                }));
        if is_mux {
            supported = false;
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Warning,
                code: DbcFindingCode::MultiplexedSignal,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: Some(sig.name.clone()),
                message: crate::product_message!(
                    "backend.dbc.finding.multiplexed_signal",
                    "message" => &msg.name,
                    "signal" => &sig.name
                ),
            });
        }

        let ext_type = dbc.extended_value_type_for_signal(msg.id, &sig.name);
        let is_float32 = matches!(ext_type, Some(SignalExtendedValueType::IEEEfloat32Bit));
        let is_float64 = matches!(ext_type, Some(SignalExtendedValueType::IEEEdouble64bit));
        let unsupported_float = is_float64 || (is_float32 && sig.size != 32);
        if unsupported_float {
            supported = false;
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Warning,
                code: DbcFindingCode::FloatSignal,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: Some(sig.name.clone()),
                message: crate::product_message!(
                    "backend.dbc.finding.float_signal",
                    "message" => &msg.name,
                    "signal" => &sig.name
                ),
            });
        }

        let is_supported_float32 = is_float32 && sig.size == 32;
        let signed = if is_supported_float32 { false } else { signed };

        let native_type = if is_supported_float32 {
            Some("float32")
        } else if !unsupported_float && (1..=32).contains(&sig.size) {
            Some(match (signed, sig.size) {
                (false, 1..=8) => "uint8",
                (false, 9..=16) => "uint16",
                (false, 17..=32) => "uint32",
                (true, 1..=8) => "sint8",
                (true, 9..=16) => "sint16",
                (true, 17..=32) => "sint32",
                _ => unreachable!("checked range 1..=32"),
            })
        } else {
            if !unsupported_float {
                supported = false;
                unsupported.push(DbcFinding {
                    severity: DbcNoticeSeverity::Warning,
                    code: DbcFindingCode::SignalBitWidth,
                    channel: channel_name.to_owned(),
                    message_name: Some(msg.name.clone()),
                    signal_name: Some(sig.name.clone()),
                    message: crate::product_message!(
                        "backend.dbc.finding.signal_bit_width",
                        "message" => &msg.name,
                        "signal" => &sig.name,
                        "bits" => sig.size
                    ),
                });
            }
            None
        };

        // Check payload bounds and bit overlaps on non-multiplexed signals.
        let should_check_layout = valid_len
            && !is_mux
            && (1..=64).contains(&sig.size)
            && (inspect_all_plain || direction != DbcDirection::Ignored);
        if should_check_layout {
            let total_bits = u32::from(dlc) * 8;
            let mut out_of_bounds = false;
            let mut collided_with: Option<String> = None;
            for bit in occupied_bits(start_bit, bit_length, big_endian) {
                if bit >= total_bits {
                    out_of_bounds = true;
                    break;
                }
                if let Some(other) = occupied_plain.get(&bit) {
                    if collided_with.is_none() {
                        collided_with = Some(other.clone());
                    }
                } else {
                    occupied_plain.insert(bit, sig.name.clone());
                }
            }
            if out_of_bounds {
                supported = false;
                conflicts.push(DbcFinding {
                    severity: DbcNoticeSeverity::Error,
                    code: DbcFindingCode::SignalOutOfBounds,
                    channel: channel_name.to_owned(),
                    message_name: Some(msg.name.clone()),
                    signal_name: Some(sig.name.clone()),
                    message: crate::product_message!(
                        "backend.dbc.finding.signal_out_of_bounds",
                        "message" => &msg.name,
                        "signal" => &sig.name,
                        "dlc" => dlc
                    ),
                });
            }
            if let Some(other) = collided_with {
                supported = false;
                conflicts.push(DbcFinding {
                    severity: DbcNoticeSeverity::Error,
                    code: DbcFindingCode::SignalBitOverlap,
                    channel: channel_name.to_owned(),
                    message_name: Some(msg.name.clone()),
                    signal_name: Some(sig.name.clone()),
                    message: crate::product_message!(
                        "backend.dbc.finding.signal_bit_overlap",
                        "message" => &msg.name,
                        "signal" => &sig.name,
                        "other" => other
                    ),
                });
            }
        }

        let initial_value = if is_supported_float32 {
            match dbc.resolved_signal_attribute(msg.id, &sig.name, "GenSigStartValue") {
                None => "0".to_owned(),
                Some(attr) => {
                    if let Some(raw_f64) = attr_as_f64(attr)
                        && (raw_f64 as f32).is_finite()
                    {
                        format_f32(raw_f64 as f32)
                    } else {
                        if supported {
                            unsupported.push(DbcFinding {
                                severity: DbcNoticeSeverity::Warning,
                                code: DbcFindingCode::InitialValueOutOfRange,
                                channel: channel_name.to_owned(),
                                message_name: Some(msg.name.clone()),
                                signal_name: Some(sig.name.clone()),
                                message: crate::product_message!(
                                    "backend.dbc.finding.initial_value_out_of_range",
                                    "message" => &msg.name,
                                    "signal" => &sig.name,
                                    "value" => format_attr_value(attr)
                                ),
                            });
                        }
                        "0".to_owned()
                    }
                }
            }
        } else {
            let raw_init = dbc
                .resolved_signal_attribute(msg.id, &sig.name, "GenSigStartValue")
                .and_then(attr_as_i64)
                .unwrap_or(0);
            if supported && !fits_integer(signed, bit_length, raw_init) {
                unsupported.push(DbcFinding {
                    severity: DbcNoticeSeverity::Warning,
                    code: DbcFindingCode::InitialValueOutOfRange,
                    channel: channel_name.to_owned(),
                    message_name: Some(msg.name.clone()),
                    signal_name: Some(sig.name.clone()),
                    message: crate::product_message!(
                        "backend.dbc.finding.initial_value_out_of_range",
                        "message" => &msg.name,
                        "signal" => &sig.name,
                        "value" => raw_init
                    ),
                });
                "0".to_owned()
            } else {
                raw_init.to_string()
            }
        };

        if supported
            && direction != DbcDirection::Ignored
            && ((sig.factor - 1.0).abs() > f64::EPSILON || sig.offset.abs() > f64::EPSILON)
        {
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Info,
                code: DbcFindingCode::LinearScalingMetadataOnly,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: Some(sig.name.clone()),
                message: crate::product_message!(
                    "backend.dbc.finding.linear_scaling_metadata_only",
                    "message" => &msg.name,
                    "signal" => &sig.name,
                    "factor" => format_f64(sig.factor),
                    "offset" => format_f64(sig.offset)
                ),
            });
        }

        let timeout_ms = dbc
            .resolved_signal_attribute(msg.id, &sig.name, "GenSigTimeoutTime")
            .and_then(attr_as_u32)
            .unwrap_or(msg_timeout_ms);

        let receivers = sig
            .receivers
            .iter()
            .filter(|rx| !rx.is_empty() && rx.as_str() != VECTOR_DUMMY_NODE)
            .cloned()
            .collect();

        let mut value_descriptions: Vec<DbcValueDescription> = dbc
            .value_descriptions_for_signal(msg.id, &sig.name)
            .map(|entries| {
                entries
                    .iter()
                    .map(|vd| DbcValueDescription {
                        value: vd.id,
                        description: vd.description.clone(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        value_descriptions.sort_by_key(|entry| entry.value);

        ParsedSignal {
            name: sig.name.clone(),
            source_id: signal_source_id(channel_name, extended, can_id, &sig.name),
            direction,
            start_bit,
            bit_length,
            big_endian,
            signed,
            native_type,
            initial_value,
            factor: sig.factor,
            offset: sig.offset,
            min: format_numeric(sig.min),
            max: format_numeric(sig.max),
            unit: sig.unit.clone(),
            receivers,
            comment: dbc.signal_comment(msg.id, &sig.name).map(str::to_owned),
            value_descriptions,
            timeout_ms,
            supported: supported && valid_len,
        }
    }
}

fn database_attribute<'a>(dbc: &'a Dbc, name: &str) -> Option<&'a AttributeValue> {
    dbc.attribute_values_database
        .iter()
        .find(|attr| attr.name == name)
        .map(|attr| &attr.value)
        .or_else(|| dbc.attribute_default(name))
}

fn message_enum_values(dbc: &Dbc, name: &str) -> Option<Vec<String>> {
    dbc.attribute_definitions.iter().find_map(|def| match def {
        AttributeDefinition::Message(attr_name, AttributeValueType::Enum(values))
            if attr_name == name =>
        {
            Some(values.clone())
        }
        _ => None,
    })
}

fn is_message_fd(dbc: &Dbc, msg: &Message, vframe_enum: Option<&[String]>) -> bool {
    if msg.size > 8 {
        return true;
    }
    if let Some(value) = dbc.resolved_message_attribute(msg.id, "VFrameFormat") {
        match value {
            AttributeValue::String(text) => {
                if text.to_ascii_uppercase().contains("FD") {
                    return true;
                }
            }
            AttributeValue::Uint(index) => {
                if let Some(values) = vframe_enum {
                    if let Some(label) =
                        usize::try_from(*index).ok().and_then(|idx| values.get(idx))
                    {
                        return label.to_ascii_uppercase().contains("FD");
                    }
                } else if matches!(*index, 14 | 15) {
                    return true;
                }
            }
            AttributeValue::Int(index) if *index >= 0 => {
                if let Some(values) = vframe_enum {
                    if let Some(label) =
                        usize::try_from(*index).ok().and_then(|idx| values.get(idx))
                    {
                        return label.to_ascii_uppercase().contains("FD");
                    }
                } else if matches!(*index, 14 | 15) {
                    return true;
                }
            }
            _ => {}
        }
    }
    if let Some(value) = dbc.resolved_message_attribute(msg.id, "CANFD_BRS") {
        match value {
            AttributeValue::Uint(1) | AttributeValue::Int(1) => return true,
            AttributeValue::String(s) if s == "1" || s.eq_ignore_ascii_case("true") => return true,
            _ => {}
        }
    }
    false
}

fn attr_as_str(value: &AttributeValue) -> Option<&str> {
    match value {
        AttributeValue::String(s) => Some(s.as_str()),
        _ => None,
    }
}

fn attr_as_u32(value: &AttributeValue) -> Option<u32> {
    match value {
        AttributeValue::Uint(v) => u32::try_from(*v).ok(),
        AttributeValue::Int(v) => u32::try_from(*v).ok(),
        AttributeValue::Double(v)
            if v.is_finite() && *v >= 0.0 && (*v - v.round()).abs() < 1e-6 =>
        {
            let rounded = v.round();
            if rounded <= f64::from(u32::MAX) {
                Some(rounded as u32)
            } else {
                None
            }
        }
        AttributeValue::String(s) => s.trim().parse::<u32>().ok(),
        _ => None,
    }
}

fn attr_as_i64(value: &AttributeValue) -> Option<i64> {
    match value {
        AttributeValue::Uint(v) => i64::try_from(*v).ok(),
        AttributeValue::Int(v) => Some(*v),
        AttributeValue::Double(v) if v.is_finite() && (*v - v.round()).abs() < 1e-6 => {
            let rounded = v.round();
            if rounded >= (i64::MIN as f64) && rounded <= (i64::MAX as f64) {
                Some(rounded as i64)
            } else {
                None
            }
        }
        AttributeValue::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn attr_as_f64(value: &AttributeValue) -> Option<f64> {
    match value {
        AttributeValue::Double(v) => Some(*v),
        AttributeValue::Int(v) => Some(*v as f64),
        AttributeValue::Uint(v) => Some(*v as f64),
        AttributeValue::String(s) => s.trim().parse::<f64>().ok(),
    }
}

fn format_attr_value(value: &AttributeValue) -> String {
    match value {
        AttributeValue::Double(v) => format!("{v}"),
        AttributeValue::Int(v) => v.to_string(),
        AttributeValue::Uint(v) => v.to_string(),
        AttributeValue::String(s) => s.clone(),
    }
}

struct GroupAnalysisContext<'a> {
    channel_name: &'a str,
    dbc: &'a Dbc,
    msg: &'a Message,
    can_id: u32,
    extended: bool,
    direction: DbcDirection,
    ecu_node: Option<&'a str>,
}

fn analyze_message_signal_groups(
    ctx: &GroupAnalysisContext<'_>,
    parsed_signals: &[ParsedSignal],
    unsupported: &mut Vec<DbcFinding>,
) -> Vec<ParsedSignalGroup> {
    let GroupAnalysisContext {
        channel_name,
        dbc,
        msg,
        can_id,
        extended,
        direction,
        ecu_node,
    } = *ctx;
    let mut groups = Vec::new();
    let mut seen_group_names = BTreeSet::new();
    let mut claimed_signals = BTreeSet::new();

    for sg in dbc
        .signal_groups
        .iter()
        .filter(|sg| sg.message_id == msg.id)
    {
        if ecu_node.is_some() && direction == DbcDirection::Ignored {
            continue;
        }
        let mut push_warn = |reason: String| {
            unsupported.push(DbcFinding {
                severity: DbcNoticeSeverity::Warning,
                code: DbcFindingCode::ValidationFailed,
                channel: channel_name.to_owned(),
                message_name: Some(msg.name.clone()),
                signal_name: Some(sg.name.clone()),
                message: crate::product_message!(
                    "backend.dbc.finding.signal_group_unsupported",
                    "message" => &msg.name,
                    "group" => &sg.name,
                    "reason" => reason
                ),
            });
        };

        if sg.signal_names.is_empty() {
            push_warn("empty signal list".to_owned());
            continue;
        }
        if !seen_group_names.insert(sg.name.to_ascii_lowercase()) {
            push_warn("duplicate group name".to_owned());
            continue;
        }

        let mut local_seen = BTreeSet::new();
        let mut problem: Option<String> = None;
        for sig_name in &sg.signal_names {
            if !local_seen.insert(sig_name.as_str()) {
                problem = Some(format!("duplicate member signal {sig_name}"));
                break;
            }
            if claimed_signals.contains(sig_name.as_str()) {
                problem = Some(format!(
                    "signal {sig_name} already belongs to another signal group"
                ));
                break;
            }
            let Some(sig) = parsed_signals.iter().find(|s| s.name == *sig_name) else {
                problem = Some(format!("unknown member signal {sig_name}"));
                break;
            };
            if !sig.supported {
                problem = Some(format!("unsupported member signal {sig_name}"));
                break;
            }
            if ecu_node.is_some() && sig.direction != direction {
                problem = Some(format!(
                    "member signal {sig_name} is not mapped for ECU direction"
                ));
                break;
            }
        }

        if let Some(reason) = problem {
            push_warn(reason);
            continue;
        }

        for sig_name in &sg.signal_names {
            claimed_signals.insert(sig_name.clone());
        }
        groups.push(ParsedSignalGroup {
            name: sg.name.clone(),
            source_id: signal_group_source_id(channel_name, extended, can_id, &sg.name),
            repetitions: sg.repetitions,
            signal_names: sg.signal_names.clone(),
        });
    }

    groups
}

pub(crate) fn format_f32(value: f32) -> String {
    if !value.is_finite() || value == 0.0 {
        "0".to_owned()
    } else {
        format!("{value}")
    }
}

fn normalize_bitrate_bps(value: u32) -> u32 {
    if value > 0 && value < 20_000 {
        value.saturating_mul(1_000)
    } else {
        value
    }
}

pub(crate) fn fits_integer(signed: bool, bits: u16, value: i64) -> bool {
    if bits == 0 || bits > 32 {
        return false;
    }
    let shift = bits - u16::from(signed);
    let upper = 1i64 << shift;
    if signed {
        (-upper..upper).contains(&value)
    } else {
        (0..upper).contains(&value)
    }
}

fn format_numeric(value: NumericValue) -> String {
    match value {
        NumericValue::Uint(v) => v.to_string(),
        NumericValue::Int(v) => v.to_string(),
        NumericValue::Double(v) => format_f64(v),
    }
}

pub(crate) fn format_f64(value: f64) -> String {
    if !value.is_finite() {
        return "0".to_owned();
    }
    if value == 0.0 {
        return "0".to_owned();
    }
    if (value - value.trunc()).abs() < 1e-12 && value.abs() < 1e15 {
        format!("{}", value.trunc() as i64)
    } else {
        format!("{value}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn many_candidates_preview_and_create_share_one_syntax_parse() {
        let root = std::env::temp_dir().join(format!("dbc-session-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let mut source = String::from("VERSION \"\"\nBS_:\nBU_: Sender ZReceiver");
        for node in 0..128 {
            source.push_str(&format!(" Candidate{node:03}"));
        }
        source.push('\n');
        for id in 1..=256 {
            source.push_str(&format!("BO_ {id} Frame{id}: 8 Sender\n SG_ Value{id} : 0|8@1+ (1,0) [0|255] \"\" ZReceiver\n"));
        }
        let path = root.join("bus.dbc");
        std::fs::write(&path, source).unwrap();
        let channels = vec![DbcChannelInput {
            channel_name: "Bus".into(),
            path: path.to_string_lossy().into_owned(),
        }];
        SYNTAX_PARSE_COUNT.with(|count| count.set(0));
        let session = DbcImportSession::read(&channels, NetworkTextEncoding::Auto).unwrap();
        // The owned snapshot must also avoid reading the original file again.
        std::fs::remove_file(path).unwrap();
        let all = session.inspect(None).unwrap();
        let selected = all
            .nodes
            .iter()
            .find(|node| session.inspect(Some(node)).unwrap().can_import)
            .unwrap();
        assert_eq!(selected, "ZReceiver");
        let request = super::super::DbcProjectCreationRequest {
            directory: root.join("output").to_string_lossy().into_owned(),
            name: "Receiver".into(),
            ecu_node: selected.clone(),
            channels,
            encoding: Some(NetworkTextEncoding::Auto),
        };
        let preview = session.preview(&request).unwrap();
        let mut changed = preview.clone();
        changed.project.files[0].contents.push(' ');
        assert!(session.create(&changed).is_err());
        let workspace = session.create(&preview).unwrap();
        assert!(workspace.project_manifest_path().unwrap().is_file());
        SYNTAX_PARSE_COUNT.with(|count| assert_eq!(count.get(), 1));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn import_and_delta_preserve_frame_and_signal_comments() {
        let source = r#"VERSION ""
BS_:
BU_: Ecu Peer
BO_ 256 Speed: 8 Peer
 SG_ Rpm : 0|16@1+ (1,0) [0|65535] "rpm" Ecu
CM_ BO_ 256 "电机状态";
CM_ SG_ 256 Rpm "电机转速𠀀";
"#;
        let (gb, _, errors) = encoding_rs::GB18030.encode(source);
        assert!(!errors);
        for bytes in [
            source.as_bytes().to_vec(),
            format!("\u{feff}{source}").into_bytes(),
            gb.into_owned(),
        ] {
            let inputs = [DbcTextInput {
                channel_name: "Bus".into(),
                file_name: "motor.dbc".into(),
                bytes,
            }];
            for parse in [parse_dbc_bundle, parse_dbc_bundle_for_delta] {
                let bundle = parse(&inputs, Some("Ecu")).unwrap();
                let frame = &bundle.channels[0].messages[0];
                assert_eq!(frame.comment.as_deref(), Some("电机状态"));
                assert_eq!(frame.signals[0].comment.as_deref(), Some("电机转速𠀀"));
            }
        }
    }
}
