//! Strict ISO 22901-1 (ODX 2.2.0) structural, ordering, and `ID-REF` closure validator
//! powered by `roxmltree`.

use super::ODX_MODEL_VERSION;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, BTreeSet};

/// Summary produced by `validate_odx_d_xml` for round-trip structural verification.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OdxValidationReport {
    pub model_version: String,
    pub diag_layer_container_id: String,
    pub base_variant_short_name: String,
    pub id_count: usize,
    pub id_ref_count: usize,
    pub service_short_names: Vec<String>,
    pub dop_short_names: Vec<String>,
    pub dtc_codes: Vec<u32>,
    pub env_data_short_names: Vec<String>,
    pub unit_short_names: Vec<String>,
    pub state_chart_short_names: Vec<String>,
}

const XSI_NS: &str = "http://www.w3.org/2001/XMLSchema-instance";

/// Parse `xml` and verify ISO 22901-1 (ODX 2.2.0) root/hierarchy structure, required attributes,
/// schema element ordering, XML ID uniqueness, SNREF consistency, and 100% `ID-REF` closure.
pub fn validate_odx_d_xml(xml: &str) -> Result<OdxValidationReport, String> {
    let doc = Document::parse(xml).map_err(|err| format!("XML parse failed: {err}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "ODX" {
        return Err(format!(
            "expected root element <ODX>, found <{}>",
            root.tag_name().name()
        ));
    }
    let model_version = root
        .attribute("MODEL-VERSION")
        .ok_or_else(|| "missing MODEL-VERSION attribute on <ODX>".to_owned())?;
    if model_version != ODX_MODEL_VERSION {
        return Err(format!(
            "expected MODEL-VERSION=\"{ODX_MODEL_VERSION}\", found \"{model_version}\""
        ));
    }

    let root_children: Vec<Node<'_, '_>> = root.children().filter(|c| c.is_element()).collect();
    let [dlc] = root_children.as_slice() else {
        return Err(format!(
            "expected exactly 1 <DIAG-LAYER-CONTAINER> child under <ODX>, found {}",
            root_children.len()
        ));
    };
    if dlc.tag_name().name() != "DIAG-LAYER-CONTAINER" {
        return Err(format!(
            "expected <DIAG-LAYER-CONTAINER> under <ODX>, found <{}>",
            dlc.tag_name().name()
        ));
    }
    let dlc_id = dlc
        .attribute("ID")
        .filter(|id| is_valid_xml_id(id))
        .ok_or_else(|| "missing or invalid ID on <DIAG-LAYER-CONTAINER>".to_owned())?
        .to_owned();

    // 1. Collect and verify global XML ID uniqueness + NCName syntax.
    let mut id_to_tag: BTreeMap<&str, &str> = BTreeMap::new();
    for node in doc.descendants().filter(|n| n.is_element()) {
        if let Some(id) = node.attribute("ID") {
            if !is_valid_xml_id(id) {
                return Err(format!(
                    "invalid XML ID '{id}' on <{}>",
                    node.tag_name().name()
                ));
            }
            if let Some(prev_tag) = id_to_tag.insert(id, node.tag_name().name()) {
                return Err(format!(
                    "duplicate XML ID '{id}' on <{}> (previously defined on <{prev_tag}>)",
                    node.tag_name().name()
                ));
            }
        }
        if node.has_tag_name("SHORT-NAME") {
            let sn = node.text().map(str::trim).unwrap_or("");
            if !is_valid_short_name(sn) {
                return Err(format!("invalid ODX SHORT-NAME '{sn}'"));
            }
        }
    }

    // 2. Verify DIAG-LAYER-CONTAINER child ordering & BASE-VARIANT presence.
    check_order(
        *dlc,
        &[
            "SHORT-NAME",
            "LONG-NAME",
            "DESC",
            "ADMIN-DATA",
            "COMPANY-DATAS",
            "SDGS",
            "PROTOCOLS",
            "FUNCTIONAL-GROUPS",
            "ECU-SHARED-DATAS",
            "BASE-VARIANTS",
            "ECU-VARIANTS",
        ],
    )?;
    require_child(*dlc, "SHORT-NAME")?;

    let base_variants = dlc
        .children()
        .find(|c| c.is_element() && c.has_tag_name("BASE-VARIANTS"))
        .ok_or_else(|| "missing <BASE-VARIANTS> under <DIAG-LAYER-CONTAINER>".to_owned())?;
    let bv = base_variants
        .children()
        .find(|c| c.is_element() && c.has_tag_name("BASE-VARIANT"))
        .ok_or_else(|| "missing <BASE-VARIANT> under <BASE-VARIANTS>".to_owned())?;
    if bv.attribute("ID").is_none() {
        return Err("missing ID attribute on <BASE-VARIANT>".to_owned());
    }
    let bv_short_name = require_child_text(bv, "SHORT-NAME")?.to_owned();

    check_order(
        bv,
        &[
            "SHORT-NAME",
            "LONG-NAME",
            "DESC",
            "ADMIN-DATA",
            "SDGS",
            "FUNCT-CLASSS",
            "DIAG-DATA-DICTIONARY-SPEC",
            "DIAG-COMMS",
            "REQUESTS",
            "POS-RESPONSES",
            "NEG-RESPONSES",
            "GLOBAL-NEG-RESPONSES",
            "IMPORT-REFS",
            "STATE-CHARTS",
            "ADDITIONAL-AUDIENCES",
            "SUB-COMPONENTS",
            "LIBRARYS",
            "COMPARAM-REFS",
            "DIAG-VARIABLES",
            "VARIABLE-GROUPS",
            "DYN-DEFINED-SPEC",
            "BASE-VARIANT-PATTERN",
            "PARENT-REFS",
        ],
    )?;

    // 3. Validate DIAG-DATA-DICTIONARY-SPEC structure & collect elements.
    let mut dop_short_names = Vec::new();
    let mut dtc_codes = Vec::new();
    let mut env_data_short_names = Vec::new();
    let mut unit_short_names = Vec::new();
    if let Some(ddds) = bv
        .children()
        .find(|c| c.is_element() && c.has_tag_name("DIAG-DATA-DICTIONARY-SPEC"))
    {
        check_order(
            ddds,
            &[
                "ADMIN-DATA",
                "DTC-DOPS",
                "ENV-DATA-DESCS",
                "DATA-OBJECT-PROPS",
                "STRUCTURES",
                "STATIC-FIELDS",
                "DYNAMIC-LENGTH-FIELDS",
                "END-OF-PDU-FIELDS",
                "DYNAMIC-ENDMARKER-FIELDS",
                "ENV-DATAS",
                "MUXS",
                "UNIT-SPEC",
                "TABLES",
                "SDGS",
            ],
        )?;
        validate_ddds(
            ddds,
            &mut dop_short_names,
            &mut dtc_codes,
            &mut env_data_short_names,
            &mut unit_short_names,
        )?;
    }

    // 4. Validate DIAG-COMMS, REQUESTS, POS-RESPONSES, NEG-RESPONSES, STATE-CHARTS.
    let mut request_coded_params: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for (group_tag, item_tag) in [
        ("REQUESTS", "REQUEST"),
        ("POS-RESPONSES", "POS-RESPONSE"),
        ("NEG-RESPONSES", "NEG-RESPONSE"),
    ] {
        if let Some(group) = bv
            .children()
            .find(|c| c.is_element() && c.has_tag_name(group_tag))
        {
            for item in group
                .children()
                .filter(|c| c.is_element() && c.has_tag_name(item_tag))
            {
                let item_id = item
                    .attribute("ID")
                    .ok_or_else(|| format!("missing ID on <{item_tag}>"))?;
                check_order(
                    item,
                    &[
                        "SHORT-NAME",
                        "LONG-NAME",
                        "DESC",
                        "ADMIN-DATA",
                        "SDGS",
                        "PARAMS",
                    ],
                )?;
                require_child(item, "SHORT-NAME")?;
                if let Some(params) = item
                    .children()
                    .find(|c| c.is_element() && c.has_tag_name("PARAMS"))
                {
                    validate_params(params)?;
                    if item_tag == "REQUEST" {
                        let coded: BTreeSet<&str> = params
                            .children()
                            .filter(|p| {
                                p.is_element()
                                    && p.has_tag_name("PARAM")
                                    && p.attribute((XSI_NS, "type")) == Some("CODED-CONST")
                            })
                            .filter_map(|p| {
                                p.children()
                                    .find(|c| c.is_element() && c.has_tag_name("SHORT-NAME"))
                                    .and_then(|c| c.text())
                                    .map(str::trim)
                            })
                            .collect();
                        request_coded_params.insert(item_id, coded);
                    }
                }
            }
        }
    }

    let mut service_short_names = Vec::new();
    if let Some(comms) = bv
        .children()
        .find(|c| c.is_element() && c.has_tag_name("DIAG-COMMS"))
    {
        for svc in comms
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("DIAG-SERVICE"))
        {
            if svc.attribute("ID").is_none() {
                return Err("missing ID on <DIAG-SERVICE>".to_owned());
            }
            check_order(
                svc,
                &[
                    "SHORT-NAME",
                    "LONG-NAME",
                    "DESC",
                    "ADMIN-DATA",
                    "SDGS",
                    "FUNCT-CLASS-REFS",
                    "AUDIENCE",
                    "PROTOCOL-SNREFS",
                    "RELATED-DIAG-COMM-REFS",
                    "PRE-CONDITION-STATE-REFS",
                    "STATE-TRANSITION-REFS",
                    "COMPARAM-REFS",
                    "REQUEST-REF",
                    "POS-RESPONSE-REFS",
                    "NEG-RESPONSE-REFS",
                    "POS-RESPONSE-SUPPRESSABLE",
                ],
            )?;
            let svc_name = require_child_text(svc, "SHORT-NAME")?;
            if let Some(suppress) = svc
                .children()
                .find(|c| c.is_element() && c.has_tag_name("POS-RESPONSE-SUPPRESSABLE"))
                && let Some(snref) = suppress
                    .children()
                    .find(|c| c.is_element() && c.has_tag_name("CODED-CONST-SNREF"))
                    .and_then(|c| c.attribute("SHORT-NAME"))
                && let Some(req_id) = svc
                    .children()
                    .find(|c| c.is_element() && c.has_tag_name("REQUEST-REF"))
                    .and_then(|c| c.attribute("ID-REF"))
            {
                let has_param = request_coded_params
                    .get(req_id)
                    .is_some_and(|set| set.contains(snref));
                if !has_param {
                    return Err(format!(
                        "POS-RESPONSE-SUPPRESSABLE references unknown CODED-CONST '{snref}' on service '{svc_name}'"
                    ));
                }
            }
            service_short_names.push(svc_name.to_owned());
        }
    }

    let mut state_chart_short_names = Vec::new();
    if let Some(charts) = bv
        .children()
        .find(|c| c.is_element() && c.has_tag_name("STATE-CHARTS"))
    {
        for chart in charts
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("STATE-CHART"))
        {
            validate_state_chart(chart, &mut state_chart_short_names)?;
        }
    }

    // 5. Verify 100% ID-REF closure & target element type compatibility across the whole document.
    let mut id_ref_count = 0usize;
    for node in doc.descendants().filter(|n| n.is_element()) {
        if let Some(target_id) = node.attribute("ID-REF") {
            id_ref_count += 1;
            let Some(&target_tag) = id_to_tag.get(target_id) else {
                return Err(format!(
                    "dangling ID-REF '{target_id}' on <{}>",
                    node.tag_name().name()
                ));
            };
            let allowed_targets: &[&str] = match node.tag_name().name() {
                "DOP-REF" => &[
                    "DATA-OBJECT-PROP",
                    "DTC-DOP",
                    "STRUCTURE",
                    "END-OF-PDU-FIELD",
                    "ENV-DATA-DESC",
                    "ENV-DATA",
                ],
                "UNIT-REF" => &["UNIT"],
                "REQUEST-REF" => &["REQUEST"],
                "POS-RESPONSE-REF" => &["POS-RESPONSE"],
                "NEG-RESPONSE-REF" => &["NEG-RESPONSE"],
                "FUNCT-CLASS-REF" => &["FUNCT-CLASS"],
                "PRE-CONDITION-STATE-REF" => &["STATE"],
                "STATE-TRANSITION-REF" => &["STATE-TRANSITION"],
                "ENV-DATA-REF" => &["ENV-DATA"],
                "BASIC-STRUCTURE-REF" => &["STRUCTURE", "ENV-DATA"],
                _ => &[],
            };
            if !allowed_targets.is_empty() && !allowed_targets.contains(&target_tag) {
                return Err(format!(
                    "<{}> ID-REF '{target_id}' points to incompatible target <{target_tag}> (expected one of {:?})",
                    node.tag_name().name(),
                    allowed_targets
                ));
            }
        }
    }

    Ok(OdxValidationReport {
        model_version: model_version.to_owned(),
        diag_layer_container_id: dlc_id,
        base_variant_short_name: bv_short_name,
        id_count: id_to_tag.len(),
        id_ref_count,
        service_short_names,
        dop_short_names,
        dtc_codes,
        env_data_short_names,
        unit_short_names,
        state_chart_short_names,
    })
}

fn validate_ddds(
    ddds: Node<'_, '_>,
    dop_short_names: &mut Vec<String>,
    dtc_codes: &mut Vec<u32>,
    env_data_short_names: &mut Vec<String>,
    unit_short_names: &mut Vec<String>,
) -> Result<(), String> {
    if let Some(dtc_dops) = ddds
        .children()
        .find(|c| c.is_element() && c.has_tag_name("DTC-DOPS"))
    {
        for dop in dtc_dops
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("DTC-DOP"))
        {
            check_order(
                dop,
                &[
                    "SHORT-NAME",
                    "LONG-NAME",
                    "DESC",
                    "ADMIN-DATA",
                    "SDGS",
                    "DIAG-CODED-TYPE",
                    "PHYSICAL-TYPE",
                    "COMPU-METHOD",
                    "DTCS",
                    "LINKED-DTC-DOPS",
                ],
            )?;
            require_child(dop, "DIAG-CODED-TYPE")?;
            require_child(dop, "PHYSICAL-TYPE")?;
            require_child(dop, "COMPU-METHOD")?;
            let dtcs = require_child(dop, "DTCS")?;
            for dtc in dtcs
                .children()
                .filter(|c| c.is_element() && c.has_tag_name("DTC"))
            {
                check_order(
                    dtc,
                    &[
                        "SHORT-NAME",
                        "TROUBLE-CODE",
                        "DISPLAY-TROUBLE-CODE",
                        "TEXT",
                        "LEVEL",
                        "SDGS",
                    ],
                )?;
                let raw_code = require_child_text(dtc, "TROUBLE-CODE")?;
                let code = raw_code
                    .parse::<u32>()
                    .map_err(|_| format!("invalid TROUBLE-CODE '{raw_code}'"))?;
                require_child_text(dtc, "TEXT")?;
                dtc_codes.push(code);
            }
        }
    }

    if let Some(env_descs) = ddds
        .children()
        .find(|c| c.is_element() && c.has_tag_name("ENV-DATA-DESCS"))
    {
        for desc in env_descs
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("ENV-DATA-DESC"))
        {
            check_order(
                desc,
                &[
                    "SHORT-NAME",
                    "LONG-NAME",
                    "DESC",
                    "ADMIN-DATA",
                    "SDGS",
                    "PARAM-SNREF",
                    "PARAM-SNPATHREF",
                    "ENV-DATA-REFS",
                ],
            )?;
            require_child(desc, "SHORT-NAME")?;
            require_child(desc, "ENV-DATA-REFS")?;
        }
    }

    if let Some(dops) = ddds
        .children()
        .find(|c| c.is_element() && c.has_tag_name("DATA-OBJECT-PROPS"))
    {
        for dop in dops
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("DATA-OBJECT-PROP"))
        {
            check_order(
                dop,
                &[
                    "SHORT-NAME",
                    "LONG-NAME",
                    "DESC",
                    "ADMIN-DATA",
                    "SDGS",
                    "COMPU-METHOD",
                    "DIAG-CODED-TYPE",
                    "PHYSICAL-TYPE",
                    "INTERNAL-CONSTR",
                    "UNIT-REF",
                    "PHYS-CONSTR",
                ],
            )?;
            dop_short_names.push(require_child_text(dop, "SHORT-NAME")?.to_owned());
            let cm = require_child(dop, "COMPU-METHOD")?;
            require_child_text(cm, "CATEGORY")?;
            let dct = require_child(dop, "DIAG-CODED-TYPE")?;
            if dct.attribute((XSI_NS, "type")).is_none() {
                return Err("missing xsi:type on <DIAG-CODED-TYPE>".to_owned());
            }
            if dct.attribute("BASE-DATA-TYPE").is_none() {
                return Err("missing BASE-DATA-TYPE on <DIAG-CODED-TYPE>".to_owned());
            }
            let pt = require_child(dop, "PHYSICAL-TYPE")?;
            if pt.attribute("BASE-DATA-TYPE").is_none() {
                return Err("missing BASE-DATA-TYPE on <PHYSICAL-TYPE>".to_owned());
            }
        }
    }

    if let Some(env_datas) = ddds
        .children()
        .find(|c| c.is_element() && c.has_tag_name("ENV-DATAS"))
    {
        for env in env_datas
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("ENV-DATA"))
        {
            check_order(
                env,
                &[
                    "SHORT-NAME",
                    "LONG-NAME",
                    "DESC",
                    "ADMIN-DATA",
                    "SDGS",
                    "BYTE-SIZE",
                    "PARAMS",
                    "ALL-VALUE",
                    "DTC-VALUES",
                ],
            )?;
            env_data_short_names.push(require_child_text(env, "SHORT-NAME")?.to_owned());
            if let Some(params) = env
                .children()
                .find(|c| c.is_element() && c.has_tag_name("PARAMS"))
            {
                validate_params(params)?;
            }
        }
    }

    if let Some(unit_spec) = ddds
        .children()
        .find(|c| c.is_element() && c.has_tag_name("UNIT-SPEC"))
    {
        check_order(
            unit_spec,
            &[
                "ADMIN-DATA",
                "UNIT-GROUPS",
                "UNITS",
                "PHYSICAL-DIMENSIONS",
                "SDGS",
            ],
        )?;
        if let Some(units) = unit_spec
            .children()
            .find(|c| c.is_element() && c.has_tag_name("UNITS"))
        {
            for unit in units
                .children()
                .filter(|c| c.is_element() && c.has_tag_name("UNIT"))
            {
                check_order(
                    unit,
                    &[
                        "SHORT-NAME",
                        "LONG-NAME",
                        "DESC",
                        "DISPLAY-NAME",
                        "FACTOR-SI-TO-UNIT",
                        "OFFSET-SI-TO-UNIT",
                        "PHYSICAL-DIMENSION-REF",
                    ],
                )?;
                unit_short_names.push(require_child_text(unit, "SHORT-NAME")?.to_owned());
                require_child_text(unit, "DISPLAY-NAME")?;
            }
        }
    }

    Ok(())
}

fn validate_params(params: Node<'_, '_>) -> Result<(), String> {
    for p in params
        .children()
        .filter(|c| c.is_element() && c.has_tag_name("PARAM"))
    {
        let kind = p
            .attribute((XSI_NS, "type"))
            .ok_or_else(|| "missing xsi:type on <PARAM>".to_owned())?;
        require_child(p, "SHORT-NAME")?;
        match kind {
            "CODED-CONST" => {
                check_order(
                    p,
                    &[
                        "SHORT-NAME",
                        "LONG-NAME",
                        "DESC",
                        "SDGS",
                        "BYTE-POSITION",
                        "BIT-POSITION",
                        "DIAG-CODED-TYPE",
                        "CODED-VALUE",
                    ],
                )?;
                require_child(p, "DIAG-CODED-TYPE")?;
                require_child_text(p, "CODED-VALUE")?;
            }
            "VALUE" => {
                check_order(
                    p,
                    &[
                        "SHORT-NAME",
                        "LONG-NAME",
                        "DESC",
                        "SDGS",
                        "BYTE-POSITION",
                        "BIT-POSITION",
                        "PHYSICAL-DEFAULT-VALUE",
                        "DOP-REF",
                    ],
                )?;
                require_child(p, "DOP-REF")?;
            }
            "NRC-CONST" => {
                check_order(
                    p,
                    &[
                        "SHORT-NAME",
                        "LONG-NAME",
                        "DESC",
                        "SDGS",
                        "BYTE-POSITION",
                        "BIT-POSITION",
                        "DIAG-CODED-TYPE",
                        "CODED-VALUES",
                    ],
                )?;
                require_child(p, "DIAG-CODED-TYPE")?;
                require_child(p, "CODED-VALUES")?;
            }
            other => {
                return Err(format!("unexpected PARAM xsi:type '{other}'"));
            }
        }
    }
    Ok(())
}

fn validate_state_chart(
    chart: Node<'_, '_>,
    state_chart_short_names: &mut Vec<String>,
) -> Result<(), String> {
    check_order(
        chart,
        &[
            "SHORT-NAME",
            "LONG-NAME",
            "DESC",
            "SEMANTIC",
            "STATE-TRANSITIONS",
            "START-STATE-SNREF",
            "STATES",
        ],
    )?;
    let chart_name = require_child_text(chart, "SHORT-NAME")?.to_owned();
    require_child_text(chart, "SEMANTIC")?;
    let start_ref = require_child(chart, "START-STATE-SNREF")?
        .attribute("SHORT-NAME")
        .ok_or_else(|| format!("missing SHORT-NAME on START-STATE-SNREF in {chart_name}"))?;

    let mut state_names = BTreeSet::new();
    if let Some(states) = chart
        .children()
        .find(|c| c.is_element() && c.has_tag_name("STATES"))
    {
        for st in states
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("STATE"))
        {
            let name = require_child_text(st, "SHORT-NAME")?;
            state_names.insert(name);
        }
    }
    if !state_names.contains(start_ref) {
        return Err(format!(
            "START-STATE-SNREF '{start_ref}' not found in STATE-CHART '{chart_name}'"
        ));
    }
    if let Some(trs) = chart
        .children()
        .find(|c| c.is_element() && c.has_tag_name("STATE-TRANSITIONS"))
    {
        for tr in trs
            .children()
            .filter(|c| c.is_element() && c.has_tag_name("STATE-TRANSITION"))
        {
            check_order(
                tr,
                &[
                    "SHORT-NAME",
                    "LONG-NAME",
                    "DESC",
                    "SOURCE-SNREF",
                    "TARGET-SNREF",
                    "EXTERNAL-ACCESS-METHOD",
                ],
            )?;
            let src = require_child(tr, "SOURCE-SNREF")?
                .attribute("SHORT-NAME")
                .ok_or_else(|| "missing SHORT-NAME on SOURCE-SNREF".to_owned())?;
            let dst = require_child(tr, "TARGET-SNREF")?
                .attribute("SHORT-NAME")
                .ok_or_else(|| "missing SHORT-NAME on TARGET-SNREF".to_owned())?;
            if !state_names.contains(src) || !state_names.contains(dst) {
                return Err(format!(
                    "STATE-TRANSITION references unknown state '{src}' -> '{dst}' in '{chart_name}'"
                ));
            }
        }
    }
    state_chart_short_names.push(chart_name);
    Ok(())
}

fn check_order(parent: Node<'_, '_>, allowed: &[&str]) -> Result<(), String> {
    let mut last_idx: Option<usize> = None;
    for child in parent.children().filter(|c| c.is_element()) {
        let name = child.tag_name().name();
        let Some(idx) = allowed.iter().position(|&t| t == name) else {
            return Err(format!(
                "unexpected child <{name}> under <{}>",
                parent.tag_name().name()
            ));
        };
        if let Some(prev) = last_idx
            && idx < prev
        {
            return Err(format!(
                "element <{name}> out of ISO 22901-1 schema order under <{}> (appeared after <{}>)",
                parent.tag_name().name(),
                allowed[prev]
            ));
        }
        last_idx = Some(idx);
    }
    Ok(())
}

fn require_child<'a>(parent: Node<'a, 'a>, tag: &str) -> Result<Node<'a, 'a>, String> {
    parent
        .children()
        .find(|c| c.is_element() && c.has_tag_name(tag))
        .ok_or_else(|| {
            format!(
                "missing required child <{tag}> under <{}>",
                parent.tag_name().name()
            )
        })
}

fn require_child_text<'a>(parent: Node<'a, 'a>, tag: &str) -> Result<&'a str, String> {
    let child = require_child(parent, tag)?;
    child
        .text()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            format!(
                "empty required child <{tag}> under <{}>",
                parent.tag_name().name()
            )
        })
}

fn is_valid_xml_id(id: &str) -> bool {
    let mut chars = id.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn is_valid_short_name(sn: &str) -> bool {
    !sn.is_empty() && sn.len() <= 128 && sn.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}
