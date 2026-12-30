use super::*;
use crate::dem_layout::{EventLayout, image_size};
const BLOCK: &str = "NvM/NvMBlockDescriptor";
const EVENT: &str = "Dem/DemConfigSet/DemEventParameter";
const SLOT: &str = "RteBswPositionInTask";
const STORAGE: &str = "DemPrimaryStorage";

fn bsw(module: &str, id: u8) -> String {
    format!(
        r#"
<AR-PACKAGE><SHORT-NAME>AUTOSAR_{module}</SHORT-NAME><ELEMENTS>
<BSW-MODULE-DESCRIPTION><SHORT-NAME>{module}</SHORT-NAME><CATEGORY>BSW_MODULE</CATEGORY>
<IMPLEMENTED-ENTRYS><BSW-MODULE-ENTRY-REF-CONDITIONAL><BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_{module}/BswModuleEntrys/{module}_MainFunction</BSW-MODULE-ENTRY-REF></BSW-MODULE-ENTRY-REF-CONDITIONAL></IMPLEMENTED-ENTRYS><MODULE-ID>{id}</MODULE-ID>
<INTERNAL-BEHAVIORS><BSW-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME>
<ENTITYS><BSW-SCHEDULABLE-ENTITY><SHORT-NAME>Main</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_{module}/BswModuleEntrys/{module}_MainFunction</IMPLEMENTED-ENTRY-REF></BSW-SCHEDULABLE-ENTITY></ENTITYS>
<EVENTS><BSW-TIMING-EVENT><SHORT-NAME>{module}_MainFunction_1ms</SHORT-NAME><STARTS-ON-EVENT-REF DEST="BSW-SCHEDULABLE-ENTITY">/AUTOSAR_{module}/{module}/Behavior/Main</STARTS-ON-EVENT-REF><PERIOD>0.001</PERIOD></BSW-TIMING-EVENT></EVENTS>
</BSW-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></BSW-MODULE-DESCRIPTION>
<BSW-IMPLEMENTATION><SHORT-NAME>{module}_Implementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><SW-VERSION>0.1.0</SW-VERSION><AR-RELEASE-VERSION>4.10.0</AR-RELEASE-VERSION><BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_{module}/{module}/Behavior</BEHAVIOR-REF></BSW-IMPLEMENTATION>
</ELEMENTS><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>BswModuleEntrys</SHORT-NAME><ELEMENTS>
<BSW-MODULE-ENTRY><SHORT-NAME>{module}_MainFunction</SHORT-NAME><IS-REENTRANT>false</IS-REENTRANT><IS-SYNCHRONOUS>true</IS-SYNCHRONOUS><CALL-TYPE>SCHEDULED</CALL-TYPE><EXECUTION-CONTEXT>TASK</EXECUTION-CONTEXT><SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY></BSW-MODULE-ENTRY>
</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AR-PACKAGE>
"#
    )
}
fn module_xml(k: &str, contents: &str) -> String {
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>{k}</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/{k}</DEFINITION-REF>{}</ECUC-MODULE-CONFIGURATION-VALUES>"#,
        part("CONTAINERS", contents)
    )
}
impl<'a> Edit<'a> {
    // Insert between Dcm and the cyclic CAN functions on the standard 1 ms task.
    fn schedule(&mut self, modules: &[(&str, u8)], add: bool) -> Result<()> {
        let dcm = self.get("/Configuration/Rte/Dcm")?;
        let pos = num(self.get("/Configuration/Rte/Dcm/Work1ms")?, SLOT)?;
        let count = modules.len() as u16;
        let mut mappings = String::new();
        let mut packages = String::new();
        for (i, (module, id)) in modules.iter().enumerate() {
            if add {
                packages += &bsw(module, *id);
                let slot = pos.checked_add(i as u16 + 1).ok_or_else(|| invalid(SLOT))?;
                mappings += &raw(dcm).replace("Dcm", module).replace(
                    &format!("<VALUE>{pos}</VALUE>"),
                    &format!("<VALUE>{slot}</VALUE>"),
                );
            } else {
                let package = self.get(&format!("/AUTOSAR_{module}"))?;
                if raw(package) != bsw(module, *id).trim() {
                    return Err(invalid(module));
                }
                self.remove(package)?;
                self.remove(self.get(&format!("/Configuration/Rte/{module}"))?)?;
            }
        }
        for n in self.all("RteBswEventToTaskMapping") {
            let old = num(n, SLOT)?;
            if old > pos && !self.removed.contains(&path_of(n)) {
                let slot = if add {
                    old.checked_add(count)
                } else {
                    old.checked_sub(count)
                };
                self.set(n, SLOT, slot.ok_or_else(|| invalid(SLOT))?)?;
            }
        }
        self.add(self.get("/Configuration/Rte")?, "CONTAINERS", &mappings)?;
        self.add(
            self.get("/AUTOSAR_Dcm")?.document().root_element(),
            "AR-PACKAGES",
            &packages,
        )
    }
    pub fn bits(&self) -> Result<u16> {
        if self.all("NvM").is_empty() {
            return Ok(1);
        }
        num(self.one("NvMCommon")?, "NvMDatasetSelectionBits")
    }
    pub fn block(&mut self, v: &NvmBlockRequest, dem: bool) -> Result<String> {
        let new = self.all("NvM").is_empty();
        let path = if new {
            if !valid_name(&v.name) {
                return Err(invalid(&v.name));
            }
            format!("/Configuration/NvM/{}", v.name)
        } else {
            self.check(self.one("NvM")?, &v.name)?
        };
        let id = v
            .block_id
            .or_else(|| self.next("NvMNvramBlockIdentifier", 2))
            .ok_or_else(|| invalid("NvMNvramBlockIdentifier"))?;
        if id < 2 || self.numbers("NvMNvramBlockIdentifier").contains(&id) {
            return Err(duplicate(id));
        }
        let bits = self.bits()?;
        let redundant = v.redundant.unwrap_or(false);
        if bits > 1 || redundant && bits == 0 {
            return Err(invalid("NvMDatasetSelectionBits"));
        }
        let base = self
            .next("NvMNvBlockBaseNumber", 1)
            .filter(|b| *b < (u16::MAX >> bits))
            .ok_or_else(|| invalid("NvMNvBlockBaseNumber"))?;
        let len = v.length.unwrap_or(8);
        let crc = match v.crc.as_deref().unwrap_or("CRC16") {
            "CRC8" | "NVM_CRC8" => "NVM_CRC8",
            "CRC16" | "NVM_CRC16" => "NVM_CRC16",
            "CRC32" | "NVM_CRC32" => "NVM_CRC32",
            _ => return Err(invalid("NvMBlockCrcType")),
        };
        if len == 0 || v.resistant == Some(true) || v.permanent_ram == Some(false) {
            return Err(invalid("NvMNvBlockLength / NvMResistantToChangedSw / RAM"));
        }
        let rom = v.rom_hex.clone().unwrap_or_else(|| "00".repeat(len.into()));
        if rom.len() != usize::from(len) * 2 || !rom.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(invalid("AutraNvMRomDefaultHex"));
        }
        let params = fields(
            BLOCK,
            &[
                ("NvMBlockJobPriority", "INTEGER", "0"),
                ("NvMMaxNumOfReadRetries", "INTEGER", "0"),
                ("NvMMaxNumOfWriteRetries", "INTEGER", "0"),
                ("NvMWriteVerificationDataSize", "INTEGER", "1"),
                ("NvMBlockUseAutoValidation", "BOOLEAN", "false"),
                ("NvMBlockUseCompression", "BOOLEAN", "false"),
                ("NvMBlockUseCRCCompMechanism", "BOOLEAN", "false"),
                ("NvMBlockUsePort", "BOOLEAN", "false"),
                ("NvMBlockUseSetRamBlockStatus", "BOOLEAN", "false"),
                ("NvMBlockUseSyncMechanism", "BOOLEAN", "false"),
                ("NvMBlockWriteProt", "BOOLEAN", "false"),
                ("NvMBswMBlockStatusInformation", "BOOLEAN", "false"),
                ("NvMResistantToChangedSw", "BOOLEAN", "false"),
                ("NvMStaticBlockIDCheck", "BOOLEAN", "false"),
                ("NvMWriteBlockOnce", "BOOLEAN", "false"),
                ("NvMWriteVerification", "BOOLEAN", "false"),
                ("NvMNvramBlockIdentifier", "INTEGER", &id.to_string()),
                ("NvMNvBlockBaseNumber", "INTEGER", &base.to_string()),
                ("NvMNvBlockLength", "INTEGER", &len.to_string()),
                (
                    "NvMNvBlockNum",
                    "INTEGER",
                    if redundant { "2" } else { "1" },
                ),
                ("NvMNvramDeviceId", "INTEGER", "0"),
                ("NvMRomBlockNum", "INTEGER", "1"),
                ("NvMBlockUseCrc", "BOOLEAN", "true"),
                (
                    "NvMBlockManagementType",
                    "ENUMERATION",
                    if redundant {
                        "NVM_BLOCK_REDUNDANT"
                    } else {
                        "NVM_BLOCK_NATIVE"
                    },
                ),
                ("NvMBlockCrcType", "ENUMERATION", crc),
                ("AutraNvMRomDefaultHex", "STRING", &rom),
            ],
        );
        let xml = config(&v.name, BLOCK, &params, "", "");
        if new {
            let common = "NvM/NvMCommon";
            let items = config(
                "Common",
                common,
                &fields(
                    common,
                    &[
                        ("NvMCompiledConfigId", "INTEGER", "1"),
                        ("NvMDatasetSelectionBits", "INTEGER", "1"),
                    ],
                ),
                "",
                "",
            ) + &xml;
            self.add(
                self.get("/Configuration")?,
                "ELEMENTS",
                &(module_xml("Fee", "") + &module_xml("NvM", &items)),
            )?;
            if !dem {
                self.schedule(&[("NvM", 20), ("Fee", 21)], true)?;
            }
        } else {
            self.add(self.one("NvM")?, "CONTAINERS", &xml)?;
        }
        Ok(path)
    }
    fn linked(&self, owner: N, key: &str) -> Result<Vec<N<'a>>> {
        child(owner, "REFERENCE-VALUES")
            .into_iter()
            .flat_map(|refs| refs.children())
            .filter(|r| kind(*r) == key)
            .map(|r| {
                let path = child(r, "VALUE-REF")
                    .and_then(|v| v.text())
                    .ok_or_else(|| invalid(key))?;
                self.get(path.trim())
            })
            .collect()
    }

    fn event_layout(&self, event: N) -> Result<EventLayout> {
        let Ok(dtc) = value(event, "DemDTCRef") else {
            return Ok(EventLayout::default());
        };
        let attrs = self.get(value(self.get(dtc)?, "DemDTCAttributesRef")?)?;
        let aging = value(attrs, "DemAgingCycleCounterThreshold").is_ok();
        let frames = self.linked(attrs, "DemFreezeFrameClassRef")?;
        let lists = self.linked(attrs, "DemFreezeFrameRecNumClassRef")?;
        let (records, lengths) = match (frames.as_slice(), lists.as_slice()) {
            ([], []) => (0, Vec::new()),
            ([frame], [list]) => {
                let records = self.linked(*list, "DemFreezeFrameRecordClassRef")?;
                let mut lengths = Vec::new();
                for did in self.linked(*frame, "DemDidClassRef")? {
                    let data = self.get(value(did, "DemDidDataElementClassRef")?)?;
                    lengths.push(num(data, "DemDataElementArraySize")?);
                }
                (records.len(), lengths)
            }
            _ => return Err(invalid("DemFreezeFrameClassRef")),
        };
        EventLayout::new(aging, records, lengths.into_iter())
            .ok_or_else(|| invalid("NvMNvBlockLength"))
    }

    // Patches are staged. Exclude removed rows and include the new plain event
    // without requiring the old NvM image to pass integration validation.
    fn storage_length(&self, events: &[N], adding: bool) -> Result<u16> {
        let mut layouts = Vec::new();
        for &event in events {
            if !self.removed.contains(&path_of(event)) {
                layouts.push(self.event_layout(event)?);
            }
        }
        if adding {
            layouts.push(EventLayout::default());
        }
        image_size(layouts.into_iter()).ok_or_else(|| invalid("NvMNvBlockLength"))
    }

    fn storage_block(&self, storage: N) -> Result<N<'a>> {
        let block = self.get(value(storage, "DemNvRamBlockIdRef")?)?;
        // PrimaryStorage is explicitly bound for Dem use and survives detachment.
        // Only the automatic binding may remove the generated descriptor.
        let managed = match name(storage).as_str() {
            "AutomaticPrimaryStorage" => name(block) == STORAGE,
            "PrimaryStorage" => true,
            _ => false,
        };
        if !managed
            || kind(block) != "NvMBlockDescriptor"
            || value(block, "AutraNvMRomDefaultHex")?
                .bytes()
                .any(|b| b != b'0')
        {
            return Err(invalid("DemNvRamBlockIdRef"));
        }
        Ok(block)
    }

    fn resize(&mut self, block: N, len: u16) -> Result<()> {
        self.set(block, "NvMNvBlockLength", len)?;
        self.set(block, "AutraNvMRomDefaultHex", "00".repeat(len.into()))
    }
    fn memory(&mut self, v: &DemEventRequest) -> Result<()> {
        let general = self.one("DemGeneral")?;
        let events = self.all("DemEventParameter");
        let len = self.storage_length(&events, true)?;
        let primary = self.one("DemPrimaryMemory")?;
        let count = self.all("DemDTC").len() + 1;
        if usize::from(num(primary, "DemMaxNumberEventEntryPrimary")?) < count {
            self.set(primary, "DemMaxNumberEventEntryPrimary", count)?;
        }
        if self.all("DemNvRamBlockId").is_empty() {
            let block = if let Some(p) = &v.nvm_block {
                let n = self.get(p)?;
                if kind(n) != "NvMBlockDescriptor" || num(n, "NvMNvBlockLength")? != len {
                    return Err(invalid("DemNvRamBlockIdRef / NvMNvBlockLength"));
                }
                p.clone()
            } else {
                self.block(
                    &NvmBlockRequest {
                        name: STORAGE.into(),
                        block_id: None,
                        length: Some(len),
                        redundant: Some(true),
                        crc: None,
                        rom_hex: None,
                        permanent_ram: None,
                        resistant: None,
                    },
                    true,
                )?
            };
            let d = "Dem/DemGeneral/DemNvRamBlockId";
            self.add(
                general,
                "SUB-CONTAINERS",
                &config(
                    if v.nvm_block.is_some() {
                        "PrimaryStorage"
                    } else {
                        "AutomaticPrimaryStorage"
                    },
                    d,
                    "",
                    &reference(d, "DemNvRamBlockIdRef", &block),
                    "",
                ),
            )?;
            self.set(
                general,
                "DemClearDTCBehavior",
                "DEM_CLRRESP_NONVOLATILE_FINISH",
            )?;
            self.set(general, "DemDevErrorDetect", true)?;
            self.set(general, "DemAvailabilitySupport", "DEM_NO_AVAILABILITY")?;
            self.set(primary, "DemDtcStatusAvailabilityMask", 127)?;
            for n in events {
                if name(n) == "UnavailableControllerEvent" {
                    self.set(n, "DemEventAvailable", true)?;
                }
            }
            if self.all("NvM").is_empty() {
                self.schedule(&[("Dem", 54), ("NvM", 20), ("Fee", 21)], true)?;
            } else {
                self.schedule(&[("Dem", 54)], true)?;
            }
        } else {
            let storage = self.one("DemNvRamBlockId")?;
            let p = value(storage, "DemNvRamBlockIdRef")?;
            if v.nvm_block.as_ref().is_some_and(|s| s != p) {
                return Err(invalid("DemNvRamBlockIdRef"));
            }
            self.resize(self.storage_block(storage)?, len)?;
        }
        self.add_dtc_services()
    }
    pub fn event(&mut self, v: &DemEventRequest) -> Result<String> {
        let parent = self.one("DemConfigSet")?;
        let path = self.check(parent, &v.name)?;
        let hex = v
            .dtc
            .strip_prefix("0x")
            .or_else(|| v.dtc.strip_prefix("0X"))
            .unwrap_or(&v.dtc);
        let code = u32::from_str_radix(hex, 16)
            .ok()
            .filter(|n| {
                hex.len() == 6
                    && hex.bytes().all(|c| c.is_ascii_hexdigit())
                    && (0x100..0xffffff).contains(n)
            })
            .ok_or_else(|| invalid("DemDtcValue"))?;
        if self.all("DemDTC").iter().any(|n| {
            value(*n, "DemDtcValue")
                .ok()
                .and_then(crate::definitions::unsigned_integer)
                == Some(code)
        }) {
            return Err(duplicate(&v.dtc));
        }
        let id = self
            .next("DemEventId", 1)
            .ok_or_else(|| invalid("DemEventId"))?;
        let cycle = if let Some(p) = &v.cycle {
            self.get(p)?
        } else {
            self.all("DemOperationCycle")
                .into_iter()
                .find(|n| num(*n, "DemOperationCycleId") == Ok(0))
                .ok_or_else(|| invalid("DemOperationCycleId"))?
        };
        let mut refs = reference(EVENT, "DemOperationCycleRef", &path_of(cycle))
            + &reference(EVENT, "DemDTCRef", &format!("{path}Dtc"));
        if let Some(p) = &v.enable_group {
            refs += &reference(EVENT, "DemEnableConditionGroupRef", p);
        }
        let a = "Dem/DemConfigSet/DemDTCAttributes";
        let mut xml = config(
            &format!("{}Attributes", v.name),
            a,
            &fields(a, &[("DemDTCPriority", "INTEGER", "1")]),
            &reference(
                a,
                "DemMemoryDestinationRef",
                &path_of(self.one("DemPrimaryMemory")?),
            ),
            "",
        );
        let d = "Dem/DemConfigSet/DemDTC";
        xml += &config(
            &format!("{}Dtc", v.name),
            d,
            &fields(
                d,
                &[
                    ("DemDtcValue", "INTEGER", &code.to_string()),
                    (
                        "DemNvStorageStrategy",
                        "ENUMERATION",
                        if v.immediate.unwrap_or(false) {
                            "IMMEDIATE_AT_FIRST_OCCURRENCE"
                        } else {
                            "DURING_SHUTDOWN"
                        },
                    ),
                ],
            ),
            &reference(d, "DemDTCAttributesRef", &format!("{path}Attributes")),
            "",
        );
        let choice = format!("{EVENT}/DemDebounceAlgorithmClass");
        let algo = if v.monitor_internal.unwrap_or(false) {
            if v.failed.is_some()
                || v.passed.is_some()
                || v.increment.is_some()
                || v.decrement.is_some()
            {
                return Err(invalid("DemDebounceMonitorInternal"));
            }
            config(
                "MonitorInternal",
                &format!("{choice}/DemDebounceMonitorInternal"),
                "",
                "",
                "",
            )
        } else {
            self.set(
                self.one("DemGeneral")?,
                "DemDebounceCounterBasedSupport",
                true,
            )?;
            let c = "Dem/DemConfigSet/DemDebounceCounterBasedClass";
            xml += &config(
                &format!("{}Counter", v.name),
                c,
                &fields(
                    c,
                    &[
                        (
                            "DemDebounceCounterFailedThreshold",
                            "INTEGER",
                            &v.failed.unwrap_or(3).to_string(),
                        ),
                        (
                            "DemDebounceCounterPassedThreshold",
                            "INTEGER",
                            &v.passed.unwrap_or(-3).to_string(),
                        ),
                        (
                            "DemDebounceCounterIncrementStepSize",
                            "INTEGER",
                            &v.increment.unwrap_or(1).to_string(),
                        ),
                        (
                            "DemDebounceCounterDecrementStepSize",
                            "INTEGER",
                            &v.decrement.unwrap_or(1).to_string(),
                        ),
                        ("DemDebounceCounterJumpDown", "BOOLEAN", "false"),
                        ("DemDebounceCounterJumpUp", "BOOLEAN", "false"),
                        ("DemDebounceCounterStorage", "BOOLEAN", "false"),
                        ("DemDebounceBehavior", "ENUMERATION", "DEM_DEBOUNCE_FREEZE"),
                    ],
                ),
                "",
                "",
            );
            let k = format!("{choice}/DemDebounceCounterBased");
            config(
                "Counter",
                &k,
                "",
                &reference(
                    &k,
                    "DemDebounceCounterBasedClassRef",
                    &format!("{path}Counter"),
                ),
                "",
            )
        };
        xml += &config(
            &v.name,
            EVENT,
            &fields(
                EVENT,
                &[
                    ("DemEventAvailable", "BOOLEAN", "true"),
                    ("DemEventId", "INTEGER", &id.to_string()),
                    (
                        "DemEventConfirmationThreshold",
                        "INTEGER",
                        &v.confirmation.unwrap_or(1).to_string(),
                    ),
                    ("DemEventKind", "ENUMERATION", "DEM_EVENT_KIND_BSW"),
                    ("DemEventReportingType", "ENUMERATION", "STANDARD_REPORTING"),
                    ("DemFFPrestorageSupported", "BOOLEAN", "false"),
                ],
            ),
            &refs,
            &config("Debounce", &choice, "", "", &algo),
        );
        self.add(parent, "SUB-CONTAINERS", &xml)?;
        self.memory(v)?;
        Ok(path)
    }
    pub fn remove_storage(&mut self, n: N) -> Result<()> {
        if kind(n) == "NvMBlockDescriptor" {
            if self.all("NvMBlockDescriptor").len() > 1 {
                return self.remove(n);
            }
            self.remove(self.one("NvM")?)?;
            self.remove(self.one("Fee")?)?;
            if self.blockers().is_empty() {
                self.schedule(&[("NvM", 20), ("Fee", 21)], false)?;
            }
            return Ok(());
        }
        let dtc = self.get(value(n, "DemDTCRef")?)?;
        let attrs = value(dtc, "DemDTCAttributesRef")?;
        self.remove(n)?;
        self.remove(dtc)?;
        if !self
            .all("DemDTC")
            .iter()
            .any(|other| *other != dtc && value(*other, "DemDTCAttributesRef") == Ok(attrs))
        {
            self.remove(self.get(attrs)?)?;
        }
        if let Some(counter) = n
            .descendants()
            .find(|c| kind(*c) == "DemDebounceCounterBased")
        {
            let p = value(counter, "DemDebounceCounterBasedClassRef")?;
            if !self
                .all("DemDebounceCounterBased")
                .iter()
                .any(|c| *c != counter && value(*c, "DemDebounceCounterBasedClassRef") == Ok(p))
            {
                self.remove(self.get(p)?)?;
            }
        }
        let storage = self.one("DemNvRamBlockId")?;
        let block = self.storage_block(storage)?;
        // Only undo the standard template activation when the last real event
        // goes away. A user-selected NvM block has independent ownership.
        let events = self.all("DemEventParameter");
        if events.len() == 2
            && let Some(placeholder) = events
                .iter()
                .copied()
                .find(|row| name(*row) == "UnavailableControllerEvent")
            && matches!(
                name(storage).as_str(),
                "PrimaryStorage" | "AutomaticPrimaryStorage"
            )
            && self
                .get("/AUTOSAR_Dem")
                .is_ok_and(|package| raw(package) == bsw("Dem", 54).trim())
            && !self.remove_automatic_dtc_services()?
        {
            let general = self.one("DemGeneral")?;
            self.set(placeholder, "DemEventAvailable", false)?;
            self.set(general, "DemClearDTCBehavior", "DEM_CLRRESP_VOLATILE")?;
            self.set(general, "DemDevErrorDetect", false)?;
            self.set(general, "DemDebounceCounterBasedSupport", false)?;
            let primary = self.one("DemPrimaryMemory")?;
            self.set(primary, "DemDtcStatusAvailabilityMask", 255)?;
            self.remove(storage)?;
            if name(storage) == "AutomaticPrimaryStorage" {
                if self.all("NvMBlockDescriptor").len() == 1 {
                    self.remove(self.one("NvM")?)?;
                    self.remove(self.one("Fee")?)?;
                    return self.schedule(&[("Dem", 54), ("NvM", 20), ("Fee", 21)], false);
                }
                self.remove(block)?;
            }
            return self.schedule(&[("Dem", 54)], false);
        }
        let len = self.storage_length(&events, false)?;
        self.resize(block, len)
    }
}
