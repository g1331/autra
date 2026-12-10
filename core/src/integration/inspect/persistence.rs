//! Pre-compile configuration for a single host-emulated NvM device.
use super::graph::Graph;
use super::schedule::{definition_is, value};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PersistenceContract {
    pub configuration_id: u16,
    pub blocks: Vec<Block>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct Block {
    pub id: u16,
    pub slot_a: u16,
    pub slot_b: Option<u16>,
    pub crc_bytes: u8,
    pub rom: Vec<u8>,
}

fn invalid(graph: &Graph, object: usize) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        object,
        DiagnosticCategory::Input,
        "NVM_CONFIGURATION",
        crate::product_message!("backend.integration.persistence.invalid_configuration"),
        crate::product_message!("backend.integration.persistence.configure_device_and_blocks"),
    )]
}

pub(in crate::integration) fn inspect(
    graph: &Graph,
) -> Result<Option<PersistenceContract>, Vec<PlanDiagnostic>> {
    let modules = graph.of_kind("ECUC-MODULE-CONFIGURATION-VALUES");
    let find = |name| {
        modules
            .iter()
            .copied()
            .filter(|index| definition_is(graph, *index, name))
            .collect::<Vec<_>>()
    };
    let nvm = find("NvM");
    let fee = find("Fee");
    let (nvm, fee) = match (nvm.as_slice(), fee.as_slice()) {
        ([], []) => return Ok(None),
        ([nvm], [fee]) => (*nvm, *fee),
        _ => {
            return Err(invalid(
                graph,
                nvm.first().or(fee.first()).copied().unwrap_or(0),
            ));
        }
    };
    if !graph.descendants(fee, "ECUC-CONTAINER-VALUE").is_empty() {
        return Err(invalid(graph, fee));
    }
    let configs = graph.descendants(nvm, "ECUC-CONTAINER-VALUE");
    let commons: Vec<_> = configs
        .iter()
        .copied()
        .filter(|index| definition_is(graph, *index, "NvMCommon"))
        .collect();
    let [common] = commons.as_slice() else {
        return Err(invalid(graph, nvm));
    };
    let number = |index, key| {
        value(graph, index, key, false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|number| u16::try_from(number).ok())
    };
    let configuration_id =
        number(*common, "NvMCompiledConfigId").ok_or_else(|| invalid(graph, *common))?;
    // A redundant profile uses the low bit for A/B. Fee excludes 0 and 65535.
    let bits = number(*common, "NvMDatasetSelectionBits")
        .filter(|bits| *bits <= 1)
        .ok_or_else(|| invalid(graph, *common))?;
    let max_base = (u16::MAX >> bits) - 1;
    let mut ids = BTreeSet::new();
    let mut bases = BTreeSet::new();
    let mut blocks = Vec::new();
    for index in configs.into_iter().filter(|index| *index != *common) {
        let reject = || invalid(graph, index);
        let parameter = |key| value(graph, index, key, false);
        let id = number(index, "NvMNvramBlockIdentifier")
            .filter(|id| *id >= 2 && ids.insert(*id))
            .ok_or_else(reject)?;
        let base = number(index, "NvMNvBlockBaseNumber")
            .filter(|base| (1..=max_base).contains(base) && bases.insert(*base))
            .ok_or_else(reject)?;
        let copies = match parameter("NvMBlockManagementType") {
            Some("NVM_BLOCK_NATIVE") => 1,
            Some("NVM_BLOCK_REDUNDANT") => 2,
            // Rejects: ECUC_NvM_00062 => SWS_NvM_00559, 00006, 00144, 00444, 00445
            _ => return Err(reject()),
        };
        let crc_bytes = match parameter("NvMBlockCrcType") {
            Some("NVM_CRC8") => 1,
            Some("NVM_CRC16") => 2,
            Some("NVM_CRC32") => 4,
            _ => return Err(reject()),
        };
        let length = number(index, "NvMNvBlockLength")
            .filter(|length| *length > 0 && length.checked_add(u16::from(crc_bytes)).is_some())
            .ok_or_else(reject)?;
        // Rejects: ECUC_NvM_00035 => ECUC_NvM_00035
        if !definition_is(graph, index, "NvMBlockDescriptor")
            || number(index, "NvMNvBlockNum") != Some(copies)
            || number(index, "NvMNvramDeviceId") != Some(0)
            || number(index, "NvMRomBlockNum") != Some(1)
            || (copies == 2 && bits == 0)
            || !matches!(parameter("NvMBlockUseCrc"), Some("true" | "1"))
        {
            return Err(reject());
        }
        let default = parameter("AutraNvMRomDefaultHex").ok_or_else(reject)?;
        if default.len() != usize::from(length) * 2 {
            return Err(reject());
        }
        let rom = hex::decode(default).map_err(|_| reject())?;
        blocks.push(Block {
            id,
            slot_a: base << bits,
            slot_b: (copies == 2).then_some((base << bits) + 1),
            crc_bytes,
            rom,
        });
    }
    if blocks.is_empty() {
        return Err(invalid(graph, nvm));
    }
    blocks.sort_by_key(|block| block.id);
    Ok(Some(PersistenceContract {
        configuration_id,
        blocks,
    }))
}

/// Published settings of inactive features have no effect in this profile.
pub(in crate::integration) fn inactive_parameter(definition: &str, value: &str) -> bool {
    let Some(name) = definition.strip_prefix("/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/") else {
        return false;
    };
    match name {
        "NvMBlockJobPriority" | "NvMMaxNumOfReadRetries" | "NvMMaxNumOfWriteRetries" => {
            value == "0"
        }
        "NvMWriteVerificationDataSize" => value == "1",
        "NvMBlockUseAutoValidation"
        | "NvMBlockUseCompression"
        | "NvMBlockUseCRCCompMechanism"
        | "NvMBlockUsePort"
        | "NvMBlockUseSetRamBlockStatus"
        | "NvMBlockUseSyncMechanism"
        | "NvMBlockWriteProt"
        | "NvMBswMBlockStatusInformation"
        | "NvMResistantToChangedSw"
        | "NvMStaticBlockIDCheck"
        | "NvMWriteBlockOnce"
        | "NvMWriteVerification" => matches!(value, "false" | "0"),
        _ => false,
    }
}
