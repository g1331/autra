use super::{Workspace, integration_editor::LinkedGroup};
use crate::{LocalizedText, project_model::*};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

fn identity(value: impl serde::Serialize) -> Result<String, LocalizedText> {
    let bytes = serde_json::to_vec(&value).map_err(|error| error.to_string())?;
    Ok(hex::encode(Sha256::digest(bytes)))
}

impl Workspace {
    // Enrich only published diagnostics. Candidate rebuilds during prepare_change
    // must never recursively prepare more fixes.
    pub(super) fn validation_with_fixes(
        &self,
        groups: &[LinkedGroup],
    ) -> Result<Vec<ScopeValidation>, LocalizedText> {
        let mut validation = self.snapshot.validation.clone();
        let linked: BTreeSet<_> = groups
            .iter()
            .flat_map(|g| g.fields.iter().map(|(id, _)| id))
            .collect();
        for issue in validation
            .iter_mut()
            .flat_map(|scope| &mut scope.diagnostics)
        {
            issue.diagnostic_id = Some(identity((
                &self.epoch,
                self.revision,
                &issue.rule_id,
                &issue.code,
                &issue.source_id,
                &issue.path,
                &issue.object_id,
                &issue.field_id,
                &issue.witness,
            ))?);
            if issue.scope != ValidationScope::Definition {
                continue;
            }
            let Some(index) = issue
                .field_id
                .as_ref()
                .and_then(|id| self.snapshot.field_by_id.get(id))
            else {
                continue;
            };
            let field = &self.snapshot.fields[*index].view;
            let definition = &field.definition;
            if !definition.writable
                || field.reference.is_some()
                || linked.contains(&field.field_id)
                || issue.object_id.as_ref() != Some(&field.object_id)
                || !self.snapshot.objects[self.snapshot.object_by_id[&field.object_id]]
                    .view
                    .writable
            {
                continue;
            }
            match (issue.code.as_str(), &field.current) {
                ("MULTIPLICITY_LOWER", ValueState::Absent)
                    if definition.lower_multiplicity == 1 => {}
                ("VALUE_RANGE", ValueState::Explicit { .. }) => {}
                _ => continue,
            }
            let choices = definition
                .enumeration
                .iter()
                .filter(|_| {
                    definition.kind == Some(ValueKind::Enumeration) && issue.code == "VALUE_RANGE"
                })
                .map(|lexeme| TypedValue {
                    kind: ValueKind::Enumeration,
                    lexeme: lexeme.clone(),
                });
            let mut seen = BTreeSet::new();
            for value in definition.default_value.iter().cloned().chain(choices) {
                if !seen.insert(value.lexeme.clone()) {
                    continue;
                }
                let preferred = definition.default_value.as_ref() == Some(&value);
                let action_id = identity((&issue.diagnostic_id, &value))?;
                let change = ConfigurationChange::SetValue {
                    change_id: action_id.clone(),
                    field: FieldRef::Existing {
                        field_id: field.field_id.clone(),
                    },
                    expected: field.current.clone(),
                    value: ValueState::Explicit {
                        value: value.clone(),
                    },
                };
                let set = self.fix_set(vec![change])?;
                let Ok(preview) = self.prepare_change(&set) else {
                    continue;
                };
                if preview.impacts.is_empty()
                    || preview.diagnostics.iter().any(|remaining| {
                        remaining.code == issue.code && remaining.field_id == issue.field_id
                    })
                {
                    continue;
                }
                let (kind, rationale) = if preferred {
                    (
                        RemediationKind::AutoSafe,
                        crate::product_message!("backend.arxml.fixes.default", "value" => value.lexeme),
                    )
                } else {
                    (
                        RemediationKind::GuidedChoice,
                        crate::product_message!("backend.arxml.fixes.choice", "value" => value.lexeme),
                    )
                };
                issue.remediations.push(DiagnosticRemediation {
                    action_id,
                    kind,
                    preferred,
                    changes: set.changes,
                    rationale,
                });
            }
        }
        Ok(validation)
    }

    fn fix_set(&self, changes: Vec<ConfigurationChange>) -> Result<ChangeSet, LocalizedText> {
        Ok(ChangeSet {
            workspace_epoch: self.epoch.clone(),
            input_fingerprint: self.input_fingerprint()?,
            definition_fingerprint: self.snapshot.definition_fingerprint.clone(),
            changes,
        })
    }

    /// Resolve against the current snapshot only. Apply the returned set with
    /// change_preview.change_revision to commit all accepted writes in one step.
    pub fn plan_diagnostic_fixes(
        &self,
        selections: &[DiagnosticFixSelection],
    ) -> Result<FixBatchPreview, LocalizedText> {
        self.ensure_sources_current()?;
        let validation = self.validation_with_fixes(&self.linked_groups())?;
        let issues: BTreeMap<_, _> = validation
            .iter()
            .flat_map(|scope| &scope.diagnostics)
            .filter_map(|issue| Some((issue.diagnostic_id.as_deref()?, issue)))
            .collect();
        let mut writes = BTreeMap::new();
        let mut changes = Vec::new();
        let mut skipped = Vec::new();
        for selection in selections {
            let mut skip = |reason, message| {
                skipped.push(SkippedFix {
                    selection: selection.clone(),
                    reason,
                    message,
                })
            };
            let Some(issue) = issues.get(selection.diagnostic_id.as_str()) else {
                skip(
                    SkipReason::StaleDiagnostic,
                    crate::product_message!("backend.arxml.fixes.stale"),
                );
                continue;
            };
            let mut matching = issue.remediations.iter().filter(|action| {
                selection
                    .action_id
                    .as_ref()
                    .map_or(action.preferred, |id| id == &action.action_id)
            });
            let Some(action) = matching.next().filter(|_| matching.next().is_none()) else {
                if selection.action_id.is_none() && !issue.remediations.is_empty() {
                    skip(
                        SkipReason::ChoiceRequired,
                        crate::product_message!("backend.arxml.fixes.select"),
                    );
                } else {
                    skip(
                        SkipReason::UnavailableAction,
                        crate::product_message!("backend.arxml.fixes.unavailable"),
                    );
                }
                continue;
            };
            // Each supported rule writes exactly one workspace-unique field.
            let [
                ConfigurationChange::SetValue {
                    field: FieldRef::Existing { field_id },
                    value,
                    ..
                },
            ] = action.changes.as_slice()
            else {
                skip(
                    SkipReason::UnavailableAction,
                    crate::product_message!("backend.arxml.fixes.unavailable"),
                );
                continue;
            };
            if let Some(previous) = writes.get(field_id) {
                if *previous != value {
                    skip(
                        SkipReason::ConflictingWrite,
                        crate::product_message!("backend.arxml.fixes.conflict"),
                    );
                }
                continue;
            }
            writes.insert(field_id, value);
            changes.extend_from_slice(&action.changes);
        }
        let change_set = self.fix_set(changes)?;
        let change_preview = self.prepare_change(&change_set)?;
        Ok(FixBatchPreview {
            change_set,
            change_preview,
            skipped,
        })
    }
}
