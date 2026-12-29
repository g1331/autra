use super::*;
use bindings::{Op, argument, array_type};
const DSP: &str = "Dcm/DcmConfigSet/DcmDsp";
const SERVICE: &str = "Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService";
const ACTIONS: [(&str, &str); 3] = [
    ("StartRoutine", "Start"),
    ("StopRoutine", "Stop"),
    ("RequestRoutineResults", "RequestResults"),
];
const DTC_SERVICES: [(u16, &str, &[u16]); 2] = [
    (0x19, "DcmDspReadDTCInformation", &[1, 2]),
    (0x14, "DcmDspClearDTC", &[]),
];

fn dtc_config(kind: &str, automatic: bool) -> String {
    let name = if automatic {
        format!("Automatic{kind}")
    } else {
        kind.to_owned()
    };
    config(&name, &format!("{DSP}/{kind}"), "", "", "")
}

fn sub_service(id: u16) -> String {
    let d = &format!("{SERVICE}/DcmDsdSubService");
    config(
        &format!("Sub{id}"),
        d,
        &fields(
            d,
            &[
                ("DcmDsdSubServiceId", "INTEGER", &id.to_string()),
                ("DcmDsdSubServiceUsed", "BOOLEAN", "true"),
            ],
        ),
        "",
        "",
    )
}

fn service_xml(sid: u16, refs: &str, children: &str) -> String {
    let params = fields(
        SERVICE,
        &[
            ("DcmDsdSidTabServiceId", "INTEGER", &sid.to_string()),
            ("DcmDsdServiceUsed", "BOOLEAN", "true"),
            (
                "DcmDsdSidTabSubfuncAvail",
                "BOOLEAN",
                if children.is_empty() { "false" } else { "true" },
            ),
        ],
    );
    config(&format!("Sid{sid:02X}"), SERVICE, &params, refs, children)
}

fn status() -> String {
    argument("OpStatus", "Dcm_OpStatusType", "IN")
}
fn error_code() -> String {
    argument("ErrorCode", "Dcm_NegativeResponseCodeType", "OUT")
}
impl<'a> Edit<'a> {
    fn service_row(&self, sid: u16) -> Option<N<'a>> {
        self.all("DcmDsdService")
            .into_iter()
            .find(|n| num(*n, "DcmDsdSidTabServiceId") == Ok(sid))
    }

    pub(super) fn add_dtc_services(&mut self) -> Result<()> {
        if self.all("Dcm").is_empty() {
            return Ok(());
        }
        for (sid, kind, subs) in DTC_SERVICES {
            self.service(sid, true, subs)?;
            if self.all(kind).is_empty() {
                // Patches are staged. Only claim ownership if both halves are new.
                let automatic = self.service_row(sid).is_none();
                self.add(
                    self.one("DcmDsp")?,
                    "SUB-CONTAINERS",
                    &dtc_config(kind, automatic),
                )?;
            }
        }
        Ok(())
    }

    // Return whether a user-owned service still requires the Dem client and memory.
    pub(super) fn remove_automatic_dtc_services(&mut self) -> Result<bool> {
        let mut required = self.service_row(0x85).is_some();
        for (sid, kind, subs) in DTC_SERVICES {
            let Some(row) = self.service_row(sid) else {
                continue;
            };
            let children: String = subs.iter().copied().map(sub_service).collect();
            let dsp = self.one(kind)?;
            if raw(row) == service_xml(sid, "", &children) && raw(dsp) == dtc_config(kind, true) {
                self.remove(row)?;
                self.remove(dsp)?;
            } else {
                required = true;
            }
        }
        Ok(required)
    }

    pub fn capacity(&self) -> Result<u16> {
        let row = self.one("DcmDslProtocolRow")?;
        let size = |k| num(self.get(value(row, k)?)?, "DcmDslBufferSize");
        Ok(size("DcmDslProtocolRxBufferRef")?.min(size("DcmDslProtocolTxBufferRef")?))
    }
    fn access(
        &self,
        d: &str,
        prefix: &str,
        sessions: Option<&[String]>,
        security: Option<&str>,
    ) -> Result<String> {
        let read = prefix == "DcmDspDidRead";
        let allowed = self
            .all("DcmDspSessionRow")
            .into_iter()
            .map(path_of)
            .collect::<BTreeSet<_>>();
        let selected = sessions.map_or_else(
            || {
                allowed
                    .iter()
                    .filter(|p| read || p.ends_with("/DCM_EXTENDED_DIAGNOSTIC_SESSION"))
                    .cloned()
                    .collect::<Vec<_>>()
            },
            |s| s.to_vec(),
        );
        if selected.is_empty()
            || selected.iter().any(|p| !allowed.contains(p))
            || selected.iter().collect::<BTreeSet<_>>().len() != selected.len()
        {
            return Err(invalid(format!("{prefix}SessionRef")));
        }
        if read && selected.len() != allowed.len() {
            return Err(crate::product_message!(
                "backend.integration.diagnostic.application_did_session_read_required"
            ));
        }
        let session_key = if d == SERVICE {
            "DcmDsdSidTabSessionLevelRef".to_owned()
        } else {
            format!("{prefix}SessionRef")
        };
        let mut refs = selected
            .iter()
            .map(|s| reference(d, &session_key, s))
            .collect::<String>();
        if let Some(p) = security {
            if kind(self.get(p)?) != "DcmDspSecurityRow" {
                return Err(invalid(p));
            }
            refs += &reference(d, &format!("{prefix}SecurityLevelRef"), p);
        }
        Ok(refs)
    }
    fn id(&self, s: &str, k: &str) -> Result<u16> {
        let id = parse(s)?;
        if self.numbers(k).contains(&id) || (k == "DcmDspDidIdentifier" && reserved(id)) {
            return Err(duplicate(s));
        }
        Ok(id)
    }
    pub fn did(&mut self, v: &DidRequest) -> Result<String> {
        let dsp = self.one("DcmDsp")?;
        let path = self.check(dsp, &v.name)?;
        let id = self.id(&v.id, "DcmDspDidIdentifier")?;
        let write = v.writable.unwrap_or(false);
        if !write
            && (v.write_sessions.is_some()
                || v.write_security.is_some()
                || v.write_callback.is_some())
        {
            return Err(invalid("writable"));
        }
        let port = "USE_DATA_SYNCH_CLIENT_SERVER";
        if v.use_port.as_deref().is_some_and(|p| p != port)
            || v.nvm_block.is_some()
            || v.byte_offset.unwrap_or(0) != 0
        {
            return Err(invalid("DcmDspDataUsePort / NvM / DcmDspDidByteOffset"));
        }
        let mut xml = String::new();
        let data_path = if let Some(p) = &v.data_ref {
            let n = self.get(p)?;
            if kind(n) != "DcmDspData"
                || v.length
                    .is_some_and(|l| num(n, "DcmDspDataByteSize") != Ok(l))
                || write
                || v.read_callback.is_some()
            {
                return Err(invalid("DcmDspDidDataRef"));
            }
            p.clone()
        } else {
            let length = v.length.unwrap_or(4);
            if length == 0 || length > self.capacity()?.saturating_sub(3) {
                return Err(invalid("DcmDspDataByteSize"));
            }
            let data = format!("{}Data", v.name);
            let p = self.check(dsp, &data)?;
            let info = format!("{DSP}/DcmDspDataInfo");
            xml += &config(
                &format!("{data}Info"),
                &info,
                &fields(&info, &[("DcmDspDataScalingInfoSize", "INTEGER", "0")]),
                "",
                "",
            );
            let d = format!("{DSP}/DcmDspData");
            xml += &config(
                &data,
                &d,
                &fields(
                    &d,
                    &[
                        ("DcmDspDataUsePort", "ENUMERATION", port),
                        ("DcmDspDataType", "ENUMERATION", "UINT8_N"),
                        ("DcmDspDataByteSize", "INTEGER", &length.to_string()),
                        ("DcmDspDataEndianness", "ENUMERATION", "OPAQUE"),
                        ("DcmDspDataConditionCheckReadFncUsed", "BOOLEAN", "false"),
                    ],
                ),
                &reference(&d, "DcmDspDataInfoRef", &format!("{p}Info")),
                "",
            );
            let ty = format!("Dcm_DataElement_{data}Type");
            let mut ops = vec![Op(
                "ReadData",
                argument("Data", &ty, "OUT"),
                v.read_callback.as_deref(),
            )];
            if write {
                ops.push(Op(
                    "WriteData",
                    argument("Data", &ty, "IN") + &error_code(),
                    v.write_callback.as_deref(),
                ));
            }
            self.bind(
                &format!("DataServices_{data}"),
                array_type(&ty, length),
                ops,
            )?;
            p
        };
        let info = format!("{DSP}/DcmDspDidInfo");
        let r = format!("{info}/DcmDspDidRead");
        let mut rights = config(
            "Read",
            &r,
            "",
            &self.access(&r, "DcmDspDidRead", v.read_sessions.as_deref(), None)?,
            "",
        );
        if write {
            let w = format!("{info}/DcmDspDidWrite");
            rights += &config(
                "Write",
                &w,
                "",
                &self.access(
                    &w,
                    "DcmDspDidWrite",
                    v.write_sessions.as_deref(),
                    v.write_security.as_deref(),
                )?,
                "",
            );
            self.service(0x2e, true, &[])?;
        }
        xml += &config(
            &format!("{}Info", v.name),
            &info,
            &fields(
                &info,
                &[("DcmDspDidDynamicallyDefined", "BOOLEAN", "false")],
            ),
            "",
            &rights,
        );
        let d = format!("{DSP}/DcmDspDid");
        let sig = format!("{d}/DcmDspDidSignal");
        let signal = config(
            "Value",
            &sig,
            &fields(&sig, &[("DcmDspDidByteOffset", "INTEGER", "0")]),
            &reference(&sig, "DcmDspDidDataRef", &data_path),
            "",
        );
        xml += &config(
            &v.name,
            &d,
            &fields(
                &d,
                &[
                    ("DcmDspDidIdentifier", "INTEGER", &id.to_string()),
                    (
                        "DcmDspDidUsePort",
                        "ENUMERATION",
                        "USE_DATA_ELEMENT_SPECIFIC_INTERFACES",
                    ),
                    ("DcmDspDidUsed", "BOOLEAN", "true"),
                ],
            ),
            &reference(&d, "DcmDspDidInfoRef", &format!("{path}Info")),
            &signal,
        );
        self.add(dsp, "SUB-CONTAINERS", &xml)?;
        Ok(path)
    }
    pub fn security(&mut self, v: &SecurityRequest) -> Result<String> {
        let level = v
            .level
            .map(u16::from)
            .or_else(|| self.next("DcmDspSecurityLevel", 1))
            .ok_or_else(|| invalid("DcmDspSecurityLevel"))?;
        if self.numbers("DcmDspSecurityLevel").contains(&level) {
            return Err(duplicate(level));
        }
        let seed = v.seed_bytes.unwrap_or(4);
        let key = v.key_bytes.unwrap_or(4);
        let port = "USE_ASYNCH_CLIENT_SERVER";
        if !(1..=63).contains(&level)
            || seed.min(key) == 0
            || seed.max(key) > self.capacity()?.saturating_sub(2)
            || v.boot_delay_seconds.unwrap_or(0) != 0
            || v.use_port.as_deref().is_some_and(|s| s != port)
        {
            return Err(invalid("DcmDspSecurityRow"));
        }
        let dsp = self.one("DcmDsp")?;
        let root = self.all("DcmDspSecurity").first().copied();
        let path = if let Some(n) = root {
            self.check(n, &v.name)?
        } else {
            let container = self.check(dsp, "Security")?;
            self.check_path(&container, &v.name)?
        };
        let sec = format!("{DSP}/DcmDspSecurity");
        let d = format!("{sec}/DcmDspSecurityRow");
        let row = config(
            &v.name,
            &d,
            &fields(
                &d,
                &[
                    ("DcmDspSecurityLevel", "INTEGER", &level.to_string()),
                    ("DcmDspSecuritySeedSize", "INTEGER", &seed.to_string()),
                    ("DcmDspSecurityKeySize", "INTEGER", &key.to_string()),
                    (
                        "DcmDspSecurityNumAttDelay",
                        "INTEGER",
                        &v.attempts.unwrap_or(3).to_string(),
                    ),
                    ("DcmDspSecurityUsePort", "ENUMERATION", port),
                    ("DcmDspSecurityAttemptCounterEnabled", "BOOLEAN", "false"),
                    (
                        "DcmDspSecurityDelayTime",
                        "FLOAT",
                        &v.cooldown_seconds.unwrap_or(10).to_string(),
                    ),
                    ("DcmDspSecurityDelayTimeOnBoot", "FLOAT", "0"),
                ],
            ),
            "",
            "",
        );
        if let Some(root) = root {
            self.add(root, "SUB-CONTAINERS", &row)?
        } else {
            self.add(
                dsp,
                "SUB-CONTAINERS",
                &config("Security", &sec, "", "", &row),
            )?
        }
        let a = format!("Dcm_SeedArray_{}Type", v.name);
        let b = format!("Dcm_KeyArray_{}Type", v.name);
        self.bind(
            &format!("SecurityAccess_{}", v.name),
            array_type(&a, seed) + &array_type(&b, key),
            vec![
                Op(
                    "GetSeed",
                    status() + &argument("Seed", &a, "OUT") + &error_code(),
                    v.get_seed.as_deref(),
                ),
                Op(
                    "CompareKey",
                    argument("Key", &b, "IN") + &status() + &error_code(),
                    v.compare_key.as_deref(),
                ),
            ],
        )?;
        self.service(0x27, true, &[level * 2 - 1, level * 2])?;
        Ok(path)
    }
    pub fn routine(&mut self, v: &RoutineRequest) -> Result<String> {
        let dsp = self.one("DcmDsp")?;
        let path = self.check(dsp, &v.name)?;
        let id = self.id(&v.id, "DcmDspRoutineIdentifier")?;
        if v.use_port == Some(false) {
            return Err(invalid("DcmDspRoutineUsePort"));
        }
        let auth = "DcmDspCommonAuthorization";
        let a = format!("{DSP}/{auth}");
        let mut xml = config(
            &format!("{}Access", v.name),
            &a,
            "",
            &self.access(&a, auth, v.sessions.as_deref(), v.security.as_deref())?,
            "",
        );
        let d = format!("{DSP}/DcmDspRoutine");
        let mut actions = String::new();
        let mut types = String::new();
        let mut ops = vec![];
        let mut subs = vec![];
        let start = v.start.clone().unwrap_or_default();
        let max = self.capacity()?.saturating_sub(4);
        for (i, opt) in [Some(&start), v.stop.as_ref(), v.result.as_ref()]
            .into_iter()
            .enumerate()
        {
            let Some(action) = opt else { continue };
            let (k, op) = ACTIONS[i];
            subs.push(i as u16 + 1);
            let def = format!("{d}/DcmDsp{k}");
            let mut children = String::new();
            let mut args = String::new();
            for (dir, len) in [("In", action.input_bytes), ("Out", action.output_bytes)] {
                if dir == "Out" {
                    args += &status()
                }
                let len = len.unwrap_or(0);
                if len == 0 {
                    continue;
                }
                if len > max {
                    return Err(invalid("DcmDspRoutineParameterSize"));
                }
                let container = format!("{def}/DcmDsp{k}{dir}");
                let signal = format!("{container}/DcmDsp{k}{dir}Signal");
                let bytes = config(
                    "Bytes",
                    &signal,
                    &fields(
                        &signal,
                        &[
                            ("DcmDspRoutineParameterSize", "INTEGER", &len.to_string()),
                            ("DcmDspRoutineSignalPos", "INTEGER", "0"),
                            ("DcmDspRoutineSignalType", "ENUMERATION", "UINT8_N"),
                            ("DcmDspRoutineSignalEndianness", "ENUMERATION", "OPAQUE"),
                        ],
                    ),
                    "",
                    "",
                );
                children += &config(dir, &container, "", "", &bytes);
                let ty = format!("Dcm_{op}Data{dir}_{}_BytesType", v.name);
                types += &array_type(&ty, len);
                args += &argument(&format!("Data{dir}_Bytes"), &ty, &dir.to_uppercase());
            }
            actions += &config(
                k,
                &def,
                "",
                &reference(
                    &def,
                    &format!("DcmDsp{k}CommonAuthorizationRef"),
                    &format!("{path}Access"),
                ),
                &children,
            );
            ops.push(Op(op, args + &error_code(), action.callback.as_deref()));
        }
        xml += &config(
            &v.name,
            &d,
            &fields(
                &d,
                &[
                    ("DcmDspRoutineIdentifier", "INTEGER", &id.to_string()),
                    ("DcmDspRoutineUsed", "BOOLEAN", "true"),
                    ("DcmDspRoutineUsePort", "BOOLEAN", "true"),
                ],
            ),
            "",
            &actions,
        );
        self.add(dsp, "SUB-CONTAINERS", &xml)?;
        self.bind(&format!("RoutineServices_{}", v.name), types, ops)?;
        self.service(0x31, true, &subs)?;
        Ok(path)
    }
    fn service(&mut self, sid: u16, add: bool, subs: &[u16]) -> Result<()> {
        let row = self.service_row(sid);
        let mut children = String::new();
        for id in subs {
            let sub = row.and_then(|r| {
                r.descendants().find(|n| {
                    kind(*n) == "DcmDsdSubService" && num(*n, "DcmDsdSubServiceId") == Ok(*id)
                })
            });
            if add && sub.is_none() {
                children += &sub_service(*id);
            }
            if !add && let Some(n) = sub {
                self.remove(n)?;
            }
        }
        if let Some(n) = row {
            if !add && subs.is_empty() {
                return self.remove(n);
            }
            return self.add(n, "SUB-CONTAINERS", &children);
        }
        if !add {
            return Err(invalid(sid));
        }
        let refs = if sid == 0x27 {
            self.access(SERVICE, "DcmDsdSidTab", None, None)?
        } else {
            String::new()
        };
        self.add(
            self.one("DcmDsdServiceTable")?,
            "SUB-CONTAINERS",
            &service_xml(sid, &refs, &children),
        )
    }
    pub fn remove_dcm(&mut self, n: N) -> Result<()> {
        self.remove(n)?;
        let key = name(n);
        match kind(n).as_str() {
            "DcmDspSecurityRow" => {
                if !self.blockers().is_empty() {
                    return Ok(());
                }
                self.unbind(&format!("SecurityAccess_{key}"))?;
                let level = num(n, "DcmDspSecurityLevel")?;
                let subs = [level * 2 - 1, level * 2];
                self.service(
                    0x27,
                    false,
                    if self.all("DcmDspSecurityRow").len() == 1 {
                        &[]
                    } else {
                        &subs
                    },
                )
            }
            "DcmDspRoutine" => {
                self.unbind(&format!("RoutineServices_{key}"))?;
                let others = self.all("DcmDspRoutine");
                let mut drop = vec![];
                for (i, (action, _)) in ACTIONS.iter().enumerate() {
                    let list = self.all(&format!("DcmDsp{action}"));
                    if !list.is_empty() && list.iter().all(|a| a.ancestors().any(|p| p == n)) {
                        drop.push(i as u16 + 1)
                    }
                }
                let refs = n
                    .descendants()
                    .filter(|c| kind(*c).ends_with("CommonAuthorizationRef"))
                    .filter_map(|c| child_text(c, "VALUE-REF"))
                    .collect::<BTreeSet<_>>();
                for p in refs {
                    let auth = self.get(&p)?;
                    if kind(auth) != "DcmDspCommonAuthorization" {
                        return Err(invalid(p));
                    }
                    if !others
                        .iter()
                        .any(|o| *o != n && o.descendants().any(|v| v.text() == Some(p.as_str())))
                    {
                        self.remove(auth)?;
                    }
                }
                if others.len() == 1 {
                    self.service(0x31, false, &[])
                } else if !drop.is_empty() {
                    self.service(0x31, false, &drop)
                } else {
                    Ok(())
                }
            }
            _ => {
                let info = self.get(value(n, "DcmDspDidInfoRef")?)?;
                self.remove(info)?;
                if info.descendants().any(|v| kind(v) == "DcmDspDidWrite")
                    && self.all("DcmDspDidWrite").len() == 1
                {
                    self.service(0x2e, false, &[])?;
                }
                let sig = n
                    .descendants()
                    .find(|v| kind(*v) == "DcmDspDidSignal")
                    .ok_or_else(|| invalid(&key))?;
                let p = value(sig, "DcmDspDidDataRef")?;
                if self
                    .all("DcmDspDidSignal")
                    .iter()
                    .any(|s| *s != sig && value(*s, "DcmDspDidDataRef") == Ok(p))
                {
                    return Ok(());
                }
                let data = self.get(p)?;
                self.remove(data)?;
                if let Ok(p) = value(data, "DcmDspDataInfoRef")
                    && !self
                        .all("DcmDspData")
                        .iter()
                        .any(|s| *s != data && value(*s, "DcmDspDataInfoRef") == Ok(p))
                {
                    self.remove(self.get(p)?)?;
                }
                self.unbind(&format!("DataServices_{}", name(data)))
            }
        }
    }
}
