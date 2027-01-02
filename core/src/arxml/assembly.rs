//! Instance-qualified assembly and scheduling over the current ARXML bytes.
mod edit;
mod mapping;
mod ports;
mod project;
mod rx_chain;
mod schedule;
mod types;

use super::{index::*, *};
use ports::check_port;
pub use types::*;

const COMPOSITION: &str = "COMPOSITION-SW-COMPONENT-TYPE";
const APPLICATION: &str = "APPLICATION-SW-COMPONENT-TYPE";
const CS: &str = "CLIENT-SERVER-INTERFACE";
type Result<T> = std::result::Result<T, LocalizedText>;

fn invalid(path: &str) -> LocalizedText {
    crate::product_message!("backend.assembly.invalid","path"=>path)
}
fn readonly(path: &str) -> LocalizedText {
    crate::product_message!("backend.assembly.readonly","path"=>path)
}
fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(p, _)| p)
}
fn documents(ws: &Workspace) -> Result<Vec<Document<'_>>> {
    ws.files
        .iter()
        .map(|f| Document::parse(&f.text).map_err(|e| e.to_string().into()))
        .collect()
}

impl Workspace {
    pub fn assembly_projection(&self) -> Result<AssemblyProjection> {
        let docs = documents(self)?;
        let mut p = project::build(self, &XmlIndex::build(&docs));
        p.generation_diagnostics = self.integration_plan().err().unwrap_or_default();
        Ok(p)
    }

    pub fn assembly_candidates(&self, q: &ConnectionQuery) -> Result<Vec<AssemblyCandidate>> {
        self.ensure_current_for_edit()?;
        let docs = documents(self)?;
        let index = XmlIndex::build(&docs);
        let p = project::build(self, &index);
        p.port(&q.from)?;
        // Only viable pairs need a dry run. Use a free short name until the author selects one.
        let name = (1..)
            .map(|i| format!("Connection{i}"))
            .find(|name| index.get(&format!("{}/{name}", q.composition)).is_none())
            .ok_or_else(|| invalid(&q.composition))?;
        let mut current = None;
        let mut choices = Vec::new();
        for t in p
            .ports
            .iter()
            .filter(|t| t.composition == q.composition && t.endpoint.context != q.composition)
        {
            let mut choice = p.candidate(q, t);
            match choice.status {
                ConnectionStatus::Connected => {
                    let diagnostics = current
                        .get_or_insert_with(|| self.integration_plan().err().unwrap_or_default());
                    choice.generation_diagnostics = Some(diagnostics.clone());
                }
                ConnectionStatus::Connectable => {
                    let request = AssemblyChange::Connect(SwcConnectionEdit {
                        query: q.clone(),
                        to: t.endpoint.clone(),
                        name: name.clone(),
                    });
                    match self.plan_assembly_change(&request, false, &docs, &index, &p) {
                        Ok((preview, Some(_))) => {
                            choice.generation_diagnostics = Some(preview.generation_diagnostics)
                        }
                        Ok((preview, None)) => {
                            choice.status = ConnectionStatus::Blocked;
                            choice.reason = Some(crate::product_message!(
                                "backend.assembly.blocked", "path" => preview.blockers.join(", ")
                            ));
                        }
                        Err(reason) => {
                            choice.status = ConnectionStatus::Blocked;
                            choice.reason = Some(reason);
                        }
                    }
                }
                ConnectionStatus::Blocked => (),
            }
            choices.push(choice);
        }
        Ok(choices)
    }

    pub fn preview_assembly_change(&self, request: &AssemblyChange) -> Result<AssemblyPreview> {
        self.assembly_change(request, true).map(|(p, _)| p)
    }

    pub fn apply_assembly_change(
        &mut self,
        request: &AssemblyChange,
        revision: Option<&str>,
    ) -> Result<String> {
        let (preview, candidate) = self.assembly_change(request, false)?;
        if revision.is_some_and(|r| r != preview.revision) {
            return Err(crate::product_message!("backend.assembly.stale"));
        }
        let candidate = candidate.ok_or_else(|| {
            let path = preview.blockers.join(", ");
            if matches!(request, AssemblyChange::Unbind { .. }) {
                crate::product_message!("backend.assembly.unbind_blocked_by_pending_mapping", "path" => path)
            } else {
                crate::product_message!("backend.assembly.blocked", "path" => path)
            }
        })?;
        let changed = self
            .files
            .iter()
            .zip(&candidate.files)
            .any(|(before, after)| before.text != after.text);
        if changed {
            self.publish_replacements(candidate, crate::product_message!("backend.assembly.edit"))?;
        }
        Ok(preview.path)
    }

    fn assembly_change(
        &self,
        request: &AssemblyChange,
        diff: bool,
    ) -> Result<(AssemblyPreview, Option<Workspace>)> {
        self.ensure_current_for_edit()?;
        let docs = documents(self)?;
        let index = XmlIndex::build(&docs);
        let p = project::build(self, &index);
        self.plan_assembly_change(request, diff, &docs, &index, &p)
    }

    fn plan_assembly_change(
        &self,
        request: &AssemblyChange,
        diff: bool,
        docs: &[Document<'_>],
        index: &XmlIndex,
        p: &AssemblyProjection,
    ) -> Result<(AssemblyPreview, Option<Workspace>)> {
        if let Some(reason) = &p.read_only_reason {
            return Err(reason.clone());
        }
        let mut hash = Sha256::new();
        hash.update(&p.revision);
        hash.update(serde_json::to_vec(request).map_err(|e| e.to_string())?);
        let mut preview = AssemblyPreview {
            revision: hex::encode(hash.finalize()),
            path: String::new(),
            affected: vec![],
            removed: vec![],
            blockers: vec![],
            files: vec![],
            before: vec![],
            after: vec![],
            generation_diagnostics: vec![],
        };
        let mut edit = Edit {
            ws: self,
            docs,
            index,
            p,
            patches: BTreeMap::new(),
            preview: &mut preview,
        };
        edit.plan(request)?;
        if !edit.preview.blockers.is_empty() {
            return Ok((preview, None));
        }
        let candidate = if let AssemblyChange::RenameInstance { path, name } = request {
            let (renamed, incoming) = self.rename_candidate(path, name)?;
            preview.affected = incoming;
            renamed
        } else if edit.patches.is_empty()
            && matches!(request, AssemblyChange::CompleteInstanceMapping { .. })
        {
            self.clone()
        } else {
            let mut replacements = BTreeMap::new();
            for (file, mut patches) in edit.patches {
                let mut after = self.files[file].text.clone();
                apply_patches(&mut after, &mut patches)?;
                replacements.insert(file, after);
            }
            self.validate_model_replacements(&replacements)?
        };
        if diff {
            for (source, after) in self
                .files
                .iter()
                .zip(&candidate.files)
                .filter(|(a, b)| a.text != b.text)
            {
                preview.files.push(SavePreviewFile {
                    path: source.path.display().to_string(),
                    changed: true,
                    before: Some(source.text.clone()),
                    after: Some(after.text.clone()),
                });
            }
        }
        preview.generation_diagnostics = candidate.integration_plan().err().unwrap_or_default();
        if matches!(
            request,
            AssemblyChange::Bind(_)
                | AssemblyChange::Unbind { .. }
                | AssemblyChange::AddMappedInstance { .. }
                | AssemblyChange::CompleteInstanceMapping { .. }
        ) {
            if matches!(request, AssemblyChange::Bind(_))
                && !preview.generation_diagnostics.is_empty()
            {
                return Err(LocalizedText::messages(
                    preview.generation_diagnostics.iter().flat_map(|d| {
                        [
                            LocalizedText::evidence(format!(
                                "{} · {}",
                                d.code,
                                d.object.as_ref().unwrap_or(&preview.path)
                            )),
                            d.message.clone(),
                        ]
                    }),
                ));
            }
            let after = documents(&candidate)?;
            let after_index = XmlIndex::build(&after);
            let after_projection = project::build(&candidate, &after_index);
            preview.after = if matches!(
                request,
                AssemblyChange::AddMappedInstance { .. }
                    | AssemblyChange::CompleteInstanceMapping { .. }
            ) {
                after_projection
                    .events
                    .into_iter()
                    .filter(|e| e.instance == preview.path)
                    .collect()
            } else {
                after_projection
                    .events
                    .into_iter()
                    .filter(|e| {
                        e.task
                            .as_ref()
                            .is_some_and(|t| preview.affected.contains(t))
                    })
                    .collect()
            };
        }
        Ok((preview, Some(candidate)))
    }
}

struct Edit<'a, 'b> {
    ws: &'a Workspace,
    docs: &'a [Document<'a>],
    index: &'a XmlIndex<'a>,
    p: &'a AssemblyProjection,
    patches: BTreeMap<usize, Vec<Patch>>,
    preview: &'b mut AssemblyPreview,
}
