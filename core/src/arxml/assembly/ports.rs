use super::*;

fn spec_kind(cs: bool, provided: bool, queued: bool) -> &'static str {
    match (cs, provided, queued) {
        (true, true, _) => "SERVER-COM-SPEC",
        (true, false, _) => "CLIENT-COM-SPEC",
        (false, true, true) => "QUEUED-SENDER-COM-SPEC",
        (false, false, true) => "QUEUED-RECEIVER-COM-SPEC",
        (false, true, false) => "NONQUEUED-SENDER-COM-SPEC",
        (false, false, false) => "NONQUEUED-RECEIVER-COM-SPEC",
    }
}

fn interface<'a>(
    index: &XmlIndex,
    p: &'a AssemblyProjection,
    path: &str,
) -> Result<&'a PortInterface> {
    let invalid = || crate::product_message!("backend.assembly.interface","path"=>path);
    let i = p
        .interfaces
        .iter()
        .find(|i| i.path == path)
        .ok_or_else(invalid)?;
    if i.members.is_empty()
        || i.members.iter().any(|m| {
            if i.kind == CS {
                m.arguments.iter().any(|a| {
                    !matches!(a.direction.as_str(), "IN" | "OUT" | "INOUT")
                        || index.get(&a.data_type).is_none()
                }) || m.errors.iter().any(|e| index.get(e).is_none())
            } else {
                m.data_type.as_deref().and_then(|t| index.get(t)).is_none()
            }
        })
    {
        return Err(invalid());
    }
    Ok(i)
}

pub(super) fn check_port(index: &XmlIndex, p: &AssemblyProjection, port: &SwcPort) -> Result<()> {
    let path = &port.endpoint.port;
    let i = interface(index, p, &port.interface)?;
    let ty = p
        .types
        .iter()
        .find(|t| t.path == parent(path))
        .ok_or_else(|| invalid(path))?;
    if ty.kind == COMPOSITION && port.specs.is_empty() {
        return Ok(());
    }
    if ty.kind != APPLICATION {
        return Err(readonly(path));
    }
    let cs = i.kind == CS;
    let provided = port.direction == "P";
    if port.specs.len() != i.members.len()
        || i.members.iter().any(|m| {
            !port.specs.iter().any(|s| {
                m.path == s.member
                    && s.kind == spec_kind(cs, provided, m.queued)
                    && if cs && provided {
                        s.queue_length == Some(1)
                    } else if !provided && m.queued {
                        matches!(s.queue_length, Some(1..=65535))
                    } else {
                        s.queue_length.is_none()
                    }
            })
        })
    {
        return Err(crate::product_message!("backend.assembly.queue","path"=>path));
    }
    Ok(())
}

pub(super) fn port_xml(
    index: &XmlIndex,
    p: &AssemblyProjection,
    r: &PortAddition,
) -> Result<String> {
    let i = interface(index, p, &r.interface)?;
    let (side, role) = if r.provided {
        ("P", "PROVIDED")
    } else {
        ("R", "REQUIRED")
    };
    let cs = i.kind == CS;
    let mut specs = String::new();
    let mut lengths = r.queue_lengths.clone();
    for m in &i.members {
        let kind = spec_kind(cs, r.provided, m.queued);
        let (tag, dest) = if cs {
            ("OPERATION-REF", "CLIENT-SERVER-OPERATION")
        } else {
            ("DATA-ELEMENT-REF", "VARIABLE-DATA-PROTOTYPE")
        };
        let length = if cs && r.provided {
            "<QUEUE-LENGTH>1</QUEUE-LENGTH>".into()
        } else if m.queued && !r.provided {
            let len = lengths
                .remove(&m.path)
                .filter(|n| (1..=65535).contains(n))
                .ok_or_else(|| crate::product_message!("backend.assembly.queue","path"=>m.path))?;
            format!("<QUEUE-LENGTH>{len}</QUEUE-LENGTH>")
        } else {
            String::new()
        };
        specs.push_str(&format!(
            r#"<{kind}><{tag} DEST="{dest}">{}</{tag}>{length}</{kind}>"#,
            m.path
        ));
    }
    if !lengths.is_empty() {
        return Err(crate::product_message!("backend.assembly.queue","path"=>r.interface));
    }
    Ok(format!(
        r#"<{side}-PORT-PROTOTYPE><SHORT-NAME>{}</SHORT-NAME><{role}-COM-SPECS>{specs}</{role}-COM-SPECS><{role}-INTERFACE-TREF DEST="{}">{}</{role}-INTERFACE-TREF></{side}-PORT-PROTOTYPE>"#,
        r.name, i.kind, i.path
    ))
}

impl AssemblyProjection {
    pub(super) fn port(&self, e: &PortEndpoint) -> Result<&SwcPort> {
        self.ports
            .iter()
            .find(|p| p.endpoint == *e)
            .ok_or_else(|| invalid(&e.port))
    }

    pub(super) fn candidate(&self, q: &ConnectionQuery, to: &SwcPort) -> AssemblyCandidate {
        let mut result = AssemblyCandidate {
            generation_diagnostics: None,
            endpoint: to.endpoint.clone(),
            status: ConnectionStatus::Blocked,
            object_path: to.endpoint.port.clone(),
            reason: None,
        };
        let mut check = || -> Result<()> {
            if let Some(reason) = &self.read_only_reason {
                return Err(reason.clone());
            }
            let from = self.port(&q.from)?;
            let cs = self
                .interfaces
                .iter()
                .any(|i| i.path == from.interface && i.kind == CS);
            if let Some(old) = &q.replace
                && !self.connectors.iter().any(|c| {
                    c.path == *old
                        && c.composition == q.composition
                        && c.delegation == q.delegation
                        && (c.from == q.from || c.to == to.endpoint)
                })
            {
                return Err(invalid(old));
            }
            if from.composition != q.composition
                || to.composition != q.composition
                || (q.from.context == q.composition) != q.delegation
                || to.endpoint.context == q.composition
                || if q.delegation {
                    from.direction != to.direction
                } else {
                    from.direction == to.direction || (from.direction == "R") != cs
                }
            {
                return Err(
                    crate::product_message!("backend.assembly.direction","path"=>to.endpoint.port),
                );
            }
            for port in [from, to] {
                if let Some(reason) = &port.read_only_reason {
                    result.object_path = port.endpoint.port.clone();
                    return Err(reason.clone());
                }
            }
            if from.interface != to.interface {
                result.object_path = to.interface.clone();
                return Err(
                    crate::product_message!("backend.assembly.interface","path"=>to.interface),
                );
            }
            for c in self
                .connectors
                .iter()
                .filter(|c| Some(&c.path) != q.replace.as_ref() && c.composition == q.composition)
            {
                if c.from == q.from && c.to == to.endpoint {
                    result.status = ConnectionStatus::Connected;
                    result.object_path = c.path.clone();
                    return Ok(());
                }
                // R ports have one provider. Each boundary port exposes one distinct inner endpoint.
                if (q.delegation && (c.from == q.from || c.delegation && c.to == to.endpoint))
                    || [from, to]
                        .iter()
                        .any(|p| p.direction == "R" && (c.from == p.endpoint || c.to == p.endpoint))
                {
                    result.object_path = c.path.clone();
                    return Err(
                        crate::product_message!("backend.assembly.occupied","path"=>c.path),
                    );
                }
            }
            result.status = ConnectionStatus::Connectable;
            Ok(())
        };
        result.reason = check().err();
        result
    }

    pub(super) fn connector_xml(&self, r: &SwcConnectionEdit) -> Result<String> {
        let q = &r.query;
        let from = self.port(&q.from)?;
        let candidate = self.candidate(q, self.port(&r.to)?);
        if let Some(reason) = candidate.reason {
            return Err(reason);
        }
        if candidate.status != ConnectionStatus::Connectable {
            return Err(
                crate::product_message!("backend.assembly.occupied","path"=>candidate.object_path),
            );
        }
        let iref = |e: &PortEndpoint, side: &str| {
            format!(
                r#"<CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{}</CONTEXT-COMPONENT-REF><TARGET-{side}-PORT-REF DEST="{side}-PORT-PROTOTYPE">{}</TARGET-{side}-PORT-REF>"#,
                e.context, e.port
            )
        };
        let name = &r.name;
        Ok(if q.delegation {
            let side = &from.direction;
            format!(
                r#"<DELEGATION-SW-CONNECTOR><SHORT-NAME>{name}</SHORT-NAME><INNER-PORT-IREF><{side}-PORT-IN-COMPOSITION-INSTANCE-REF>{}</{side}-PORT-IN-COMPOSITION-INSTANCE-REF></INNER-PORT-IREF><OUTER-PORT-REF DEST="{side}-PORT-PROTOTYPE">{}</OUTER-PORT-REF></DELEGATION-SW-CONNECTOR>"#,
                iref(&r.to, side),
                q.from.port
            )
        } else {
            let (p, r) = if from.direction == "P" {
                (&q.from, &r.to)
            } else {
                (&r.to, &q.from)
            };
            format!(
                r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>{name}</SHORT-NAME><PROVIDER-IREF>{}</PROVIDER-IREF><REQUESTER-IREF>{}</REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#,
                iref(p, "P"),
                iref(r, "R")
            )
        })
    }
}
