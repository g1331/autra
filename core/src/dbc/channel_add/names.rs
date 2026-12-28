use super::splice::WorkspaceXml;
use super::{DbcNameRemap, DbcNameRemapKind};
use crate::dbc::import::{NameAllocator, PlannedChannel, sanitize_short_name};
use std::collections::BTreeMap;

const FRAME_NAMES: &[(DbcNameRemapKind, &str)] = &[
    (DbcNameRemapKind::Frame, "Frame"),
    (DbcNameRemapKind::Pdu, "Pdu"),
];
const SIGNAL_NAMES: &[(DbcNameRemapKind, &str)] = &[
    (DbcNameRemapKind::Signal, "Signal"),
    (DbcNameRemapKind::Port, ""),
];

pub(super) fn allocate(xml: &WorkspaceXml<'_>, plan: &mut PlannedChannel<'_>) -> Vec<DbcNameRemap> {
    let channel = &plan.source.channel_name;
    plan.index = 1; // Incremental channels never carry the new-project diagnostic pair.
    let mut clusters = NameAllocator::new(&[]);
    let mut conflict = false;
    for name in xml.extract_short_names() {
        clusters.reserve(name);
        conflict |= name.eq_ignore_ascii_case(channel);
    }
    plan.cluster_name = if conflict {
        clusters.allocate(channel, "CanCluster")
    } else {
        channel.clone()
    };
    let mut auxiliary = NameAllocator::new(&[]);
    for name in &xml.model.all_short_names {
        auxiliary.reserve(name);
    }
    plan.comm_name = auxiliary.allocate(&format!("{channel}_ComM"), "ComM");
    plan.can_controller_extract_name =
        auxiliary.allocate(&format!("{channel}_Controller"), "Controller");
    plan.can_connector_extract_name =
        auxiliary.allocate(&format!("{channel}_Connector"), "Connector");
    plan.ecuc_controller_name = auxiliary.allocate(&format!("{channel}_Can"), "Controller");
    plan.rx_hoh_name = auxiliary.allocate(&format!("{channel}_Receive"), "Receive");
    plan.tx_hoh_name = auxiliary.allocate(&format!("{channel}_Transmit"), "Transmit");
    plan.tx_buffer_name = auxiliary.allocate(&format!("{channel}_TransmitBuffer"), "Buffer");

    let mut owners = xml
        .model
        .all_short_names
        .iter()
        .map(|name| (name.to_ascii_lowercase(), None))
        .collect::<BTreeMap<_, _>>();
    for existing in &xml.model.clusters {
        let owner = Some(existing.channel_name.clone());
        for frame in &existing.frames {
            for path in [
                Some(&frame.frame_path),
                Some(&frame.pdu_path),
                frame.ecuc_pdu_path.as_ref(),
                frame.com_ipdu_path.as_ref(),
                frame.canif_pdu_path.as_ref(),
            ] {
                if let Some(name) = path.and_then(|path| path.rsplit('/').next()) {
                    owners.insert(name.to_ascii_lowercase(), owner.clone());
                }
            }
            owners.insert(frame.short_name.to_ascii_lowercase(), owner.clone());
            for signal in &frame.signals {
                for path in [
                    Some(&signal.i_signal_path),
                    signal.system_signal_path.as_ref(),
                    signal.com_signal_path.as_ref(),
                    signal.swc_port_path.as_ref(),
                ] {
                    if let Some(name) = path.and_then(|path| path.rsplit('/').next()) {
                        owners.insert(name.to_ascii_lowercase(), owner.clone());
                    }
                }
            }
        }
    }
    for name in [&plan.cluster_name, &plan.tx_buffer_name] {
        owners.insert(name.to_ascii_lowercase(), Some(channel.clone()));
    }
    let mut allocation = Allocation {
        candidates: NameAllocator::new(&[]),
        channel,
        owners,
        remaps: Vec::new(),
    };
    for frame in &mut plan.frames {
        frame.short_name = allocation.allocate(
            &frame.source.name,
            "Frame",
            FRAME_NAMES,
            &["", "Frame", "Pdu", "Source", "Destination"],
        );
        for signal in &mut frame.signals {
            signal.short_name = allocation.allocate(
                &signal.source.name,
                "Signal",
                SIGNAL_NAMES,
                &["", "Signal", "SystemSignal"],
            );
        }
        for group in &mut frame.signal_groups {
            let group_short = allocation.allocate(
                &group.source.name,
                "SignalGroup",
                SIGNAL_NAMES,
                &["", "Group", "SystemGroup"],
            );
            group.app_record_name =
                auxiliary.allocate(&format!("Application{group_short}Record"), "AppRecord");
            group.impl_record_name = auxiliary.allocate(&format!("{group_short}Record"), "Record");
            group.interface_name =
                auxiliary.allocate(&format!("{group_short}Interface"), "GroupInterface");
            group.short_name = group_short;
        }
    }
    allocation.remaps
}

struct Allocation<'a> {
    candidates: NameAllocator,
    channel: &'a str,
    owners: BTreeMap<String, Option<String>>,
    remaps: Vec<DbcNameRemap>,
}

impl Allocation<'_> {
    fn allocate(
        &mut self,
        original: &str,
        fallback: &str,
        kinds: &[(DbcNameRemapKind, &str)],
        suffixes: &[&str],
    ) -> String {
        let preferred = sanitize_short_name(original, fallback);
        let conflict = suffixes
            .iter()
            .filter_map(|suffix| {
                self.owners
                    .get(&format!("{preferred}{suffix}").to_ascii_lowercase())
            })
            .max()
            .cloned();
        let conflict_channel = conflict.clone().flatten();
        let generated = if conflict.is_some() {
            let base = sanitize_short_name(&format!("{}_{preferred}", self.channel), fallback);
            loop {
                let candidate = self.candidates.allocate(&base, fallback);
                if suffixes.iter().all(|suffix| {
                    !self
                        .owners
                        .contains_key(&format!("{candidate}{suffix}").to_ascii_lowercase())
                }) {
                    break candidate;
                }
            }
        } else {
            preferred
        };
        for suffix in suffixes {
            self.owners.insert(
                format!("{generated}{suffix}").to_ascii_lowercase(),
                Some(self.channel.to_owned()),
            );
        }
        if conflict.is_some() {
            self.remaps
                .extend(kinds.iter().map(|(kind, suffix)| DbcNameRemap {
                    kind: kind.clone(),
                    original_name: original.to_owned(),
                    generated_name: format!("{generated}{suffix}"),
                    conflict_channel: conflict_channel.clone(),
                }));
        }
        generated
    }
}
