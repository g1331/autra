use super::{Severity, Workspace};

#[cfg(test)]
thread_local! {
    pub(super) static PREVIEWS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    pub(super) static CANDIDATES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
use crate::{LocalizedText, project_model::*};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

fn identity(value: impl serde::Serialize) -> Result<String, LocalizedText> {
    let bytes = serde_json::to_vec(&value).map_err(|error| error.to_string())?;
    Ok(hex::encode(Sha256::digest(bytes)))
}

impl Workspace {
    fn fixes_enabled(&self) -> bool {
        !self.is_layered_project()
            && !self.snapshot.validation.iter().any(|scope| {
                scope.scope == ValidationScope::Schema
                    && scope
                        .diagnostics
                        .iter()
                        .any(|d| matches!(d.severity, Severity::Error))
            })
    }

    // The two indices allow direct lookup. Always verify the digest against the
    // current epoch, revision and diagnostic before accepting a selection.
    fn diagnostic_id(
        &self,
        scope: usize,
        ordinal: usize,
        issue: &ConfigurationDiagnostic,
    ) -> Result<String, LocalizedText> {
        let digest = identity((
            &self.epoch,
            self.revision,
            scope,
            ordinal,
            &issue.scope,
            &issue.rule_id,
            &issue.code,
            &issue.source_id,
            &issue.path,
            &issue.object_id,
            &issue.field_id,
            &issue.witness,
        ))?;
        Ok(format!("{scope}.{ordinal}.{digest}"))
    }

    fn selected_issue(&self, id: &str) -> Result<Option<ConfigurationDiagnostic>, LocalizedText> {
        let mut indices = id.split('.').take(2).map(|s| s.parse::<usize>().ok());
        let (Some(Some(scope)), Some(Some(ordinal))) = (indices.next(), indices.next()) else {
            return Ok(None);
        };
        let Some(issue) = self
            .snapshot
            .validation
            .get(scope)
            .and_then(|s| s.diagnostics.get(ordinal))
        else {
            return Ok(None);
        };
        if self.diagnostic_id(scope, ordinal, issue)? != id {
            return Ok(None);
        }
        let mut issue = issue.clone();
        issue.diagnostic_id = Some(id.into());
        Ok(Some(issue))
    }

    pub(super) fn validation_with_fixes(&self) -> Result<Vec<ScopeValidation>, LocalizedText> {
        let mut validation = self.snapshot.validation.clone();
        let enabled = self.fixes_enabled();
        for (scope, report) in validation.iter_mut().enumerate() {
            for (ordinal, issue) in report.diagnostics.iter_mut().enumerate() {
                issue.diagnostic_id = Some(self.diagnostic_id(scope, ordinal, issue)?);
                if enabled {
                    self.add_fixes(issue)?;
                }
            }
        }
        Ok(validation)
    }

    fn add_fixes(&self, issue: &mut ConfigurationDiagnostic) -> Result<(), LocalizedText> {
        if issue.scope != ValidationScope::Definition {
            return Ok(());
        }
        let Some(index) = issue
            .field_id
            .as_ref()
            .and_then(|id| self.snapshot.field_by_id.get(id))
        else {
            return Ok(());
        };
        let field = &self.snapshot.fields[*index].view;
        let definition = &field.definition;
        if field.lock.is_some()
            || !definition.writable
            || field.reference.is_some()
            || definition.kind == Some(ValueKind::Reference)
            || self.snapshot.field_by_id.len() != self.snapshot.fields.len()
            || self.projected_groups().contains_key(&field.field_id)
            || issue.object_id.as_ref() != Some(&field.object_id)
            || !self.snapshot.objects[self.snapshot.object_by_id[&field.object_id]]
                .view
                .writable
        {
            return Ok(());
        }
        match (issue.code.as_str(), &field.current) {
            ("MULTIPLICITY_LOWER", ValueState::Absent) if definition.lower_multiplicity == 1 => {}
            ("VALUE_RANGE", ValueState::Explicit { .. }) => {}
            _ => return Ok(()),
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
            #[cfg(test)]
            CANDIDATES.set(CANDIDATES.get() + 1);
            if !seen.insert(value.lexeme.clone())
                || matches!(&field.current, ValueState::Explicit { value: current } if *current == value)
                || self
                    .catalog
                    .validate_value(&definition.definition_id, &value)
                    .is_err()
            {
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
                changes: vec![change],
                rationale,
            });
        }
        Ok(())
    }

    fn fix_set(
        &self,
        changes: Vec<ConfigurationChange>,
        input_fingerprint: &str,
    ) -> Result<ChangeSet, LocalizedText> {
        Ok(ChangeSet {
            workspace_epoch: self.epoch.clone(),
            input_fingerprint: input_fingerprint.to_owned(),
            definition_fingerprint: self.definition_fingerprint()?,
            changes,
        })
    }

    /// Resolve against the current snapshot only. Apply the returned set with
    /// change_preview.change_revision to commit all accepted writes in one step.
    pub fn plan_diagnostic_fixes(
        &self,
        selections: &[DiagnosticFixSelection],
    ) -> Result<FixBatchPreview, LocalizedText> {
        let input_fingerprint = self.input_fingerprint()?;
        self.plan_diagnostic_fixes_for_input(selections, &input_fingerprint)
    }

    /// Resolve against the current snapshot and bind the resulting `ChangeSet`
    /// to a caller-validated `input_fingerprint` (such as an active desktop
    /// session fingerprint) in a single `prepare_change` pass.
    pub fn plan_diagnostic_fixes_for_input(
        &self,
        selections: &[DiagnosticFixSelection],
        input_fingerprint: &str,
    ) -> Result<FixBatchPreview, LocalizedText> {
        if input_fingerprint.is_empty()
            || (input_fingerprint
                .split_once(':')
                .is_some_and(|(epoch, _)| epoch == self.epoch)
                && input_fingerprint != self.input_fingerprint()?)
        {
            return Err(crate::product_message!(
                "backend.arxml.changes.stale_change_set_identity"
            ));
        }
        self.ensure_sources_current()?;
        if self.is_layered_project() {
            return Err("Use layer operations to edit a layered project.".into());
        }
        let enabled = self.fixes_enabled();
        let mut issues = BTreeMap::new();
        for selection in selections {
            if let std::collections::btree_map::Entry::Vacant(entry) =
                issues.entry(&selection.diagnostic_id)
                && let Some(mut issue) = self.selected_issue(&selection.diagnostic_id)?
            {
                if let Some(index) = issue
                    .field_id
                    .as_ref()
                    .and_then(|id| self.snapshot.field_by_id.get(id))
                {
                    self.ensure_source_writable(self.snapshot.fields[*index].source)?;
                }
                if enabled {
                    self.add_fixes(&mut issue)?;
                }
                entry.insert(issue);
            }
        }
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
            let Some(issue) = issues.get(&selection.diagnostic_id) else {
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
        let change_set = self.fix_set(changes, input_fingerprint)?;
        let change_preview = if change_set.changes.is_empty() {
            ChangePreview {
                change_revision: String::new(),
                input_fingerprint: change_set.input_fingerprint.clone(),
                definition_fingerprint: change_set.definition_fingerprint.clone(),
                impacts: Vec::new(),
                diagnostics: Vec::new(),
            }
        } else {
            self.prepare_change(&change_set)?
        };
        Ok(FixBatchPreview {
            change_set,
            change_preview,
            skipped,
        })
    }
}
