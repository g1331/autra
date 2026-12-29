//! Workspace editing, saving and reopening with owned source bytes.
use super::*;
use autosar_config_core::Workspace;
use autosar_config_core::project_model::*;
use std::fs;
use std::path::Path;

fn projection(workspace: &Workspace) -> ProjectProjection {
    workspace
        .project_projection(&workspace.input_fingerprint().unwrap())
        .unwrap()
}

fn batch(workspace: &Workspace, changes: Vec<ConfigurationChange>) -> ChangeSet {
    ChangeSet {
        workspace_epoch: projection(workspace).workspace_epoch,
        input_fingerprint: workspace.input_fingerprint().unwrap(),
        definition_fingerprint: workspace.definition_fingerprint().unwrap(),
        changes,
    }
}

fn value_change(field: &FieldDescriptor, id: &str, lexeme: &str) -> ConfigurationChange {
    ConfigurationChange::SetValue {
        change_id: id.into(),
        field: FieldRef::Existing {
            field_id: field.field_id.clone(),
        },
        expected: field.current.clone(),
        value: ValueState::Explicit {
            value: TypedValue {
                kind: field.definition.kind.unwrap(),
                lexeme: lexeme.into(),
            },
        },
    }
}

fn signals(directory: &Path, name: &str) -> Workspace {
    let preview = Workspace::preview_project_creation(directory, name, "standard-ecu").unwrap();
    Workspace::create_project_previewed(&preview).unwrap()
}

#[test]
fn builtin_batch_preserves_existing_definition_violations_but_rejects_changed_witnesses() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("Witness");
    let workspace = signals(&directory, "Witness");
    let original = projection(&workspace);
    let signal = original
        .objects
        .iter()
        .find(|object| {
            object.definition_id.as_deref() == Some("/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal")
        })
        .unwrap();
    let path = &original
        .sources
        .iter()
        .find(|source| source.path.ends_with("ecuc.arxml"))
        .unwrap()
        .path;
    let mut text = fs::read_to_string(path).unwrap();
    let document = roxmltree::Document::parse(&text).unwrap();
    let node = document
        .descendants()
        .find(|node| {
            node.is_element()
                && node.tag_name().name() == "ECUC-CONTAINER-VALUE"
                && node.children().any(|child| {
                    child.tag_name().name() == "SHORT-NAME"
                        && child.text() == Some(signal.short_name.as_str())
                })
                && node.children().any(|child| {
                    child.tag_name().name() == "DEFINITION-REF"
                        && child.text() == signal.definition_id.as_deref()
                })
        })
        .unwrap();
    let reference = document
        .descendants()
        .find(|node| {
            node.is_element()
                && node.tag_name().name() == "ECUC-REFERENCE-VALUE"
                && node.children().any(|child| {
                    child.tag_name().name() == "VALUE-REF"
                        && child.text() == Some(signal.path.as_str())
                })
        })
        .unwrap();
    let node_range = node.range();
    let reference_range = reference.range();
    let mut nodes = String::new();
    let mut references = String::new();
    for name in ["OverlapB", "OverlapC"] {
        nodes.push_str(&text[node_range.clone()].replacen(
            &format!("<SHORT-NAME>{}</SHORT-NAME>", signal.short_name),
            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
            1,
        ));
        let parent = signal.path.rsplit_once('/').unwrap().0;
        references.push_str(
            &text[reference_range.clone()].replace(&signal.path, &format!("{parent}/{name}")),
        );
    }
    drop(document);
    let mut insertions = [(node_range.end, nodes), (reference_range.end, references)];
    insertions.sort_by_key(|(offset, _)| std::cmp::Reverse(*offset));
    for (offset, addition) in insertions {
        text.insert_str(offset, &addition);
    }
    fs::write(path, &text).unwrap();
    let mut workspace =
        Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
    let overlaps = |view: &ProjectProjection| {
        view.diagnostics
            .iter()
            .filter(|issue| issue.code == "CAN_SIGNAL_OVERLAP")
            .count()
    };
    let before = projection(&workspace);
    assert_eq!(overlaps(&before), 3);
    assert!(before.validation.iter().any(|scope| {
        scope.scope == ValidationScope::Schema && scope.status == ValidationStatus::Passed
    }));
    let initial = before
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/ComSignalInitValue")
        })
        .unwrap();
    let unrelated = batch(&workspace, vec![value_change(initial, "initial", "17")]);
    let preview = workspace.prepare_change(&unrelated).unwrap();
    workspace
        .apply_change(&unrelated, &preview.change_revision)
        .unwrap();
    assert_eq!(overlaps(&projection(&workspace)), 3);
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();

    let before = projection(&workspace);
    let saved = fs::read(path).unwrap();
    let changed = before
        .objects
        .iter()
        .find(|object| object.short_name == "OverlapC")
        .unwrap();
    let layout = |suffix: &str| {
        before
            .fields
            .iter()
            .find(|field| {
                field.object_id == changed.object_id
                    && field.definition.definition_id.ends_with(suffix)
            })
            .unwrap()
    };
    let replacement = batch(
        &workspace,
        vec![
            value_change(layout("/ComBitPosition"), "position", "1"),
            value_change(layout("/ComBitSize"), "length", "31"),
        ],
    );
    let error = workspace.prepare_change(&replacement).unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap()[0]["params"]["code"],
        "CAN_SIGNAL_OVERLAP"
    );
    let error = workspace
        .apply_change(&replacement, "unissued-preview")
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap()[0]["params"]["code"],
        "CAN_SIGNAL_OVERLAP"
    );
    assert_eq!(
        serde_json::to_value(projection(&workspace)).unwrap(),
        serde_json::to_value(&before).unwrap()
    );
    assert_eq!(fs::read(path).unwrap(), saved);
    let removed = before
        .objects
        .iter()
        .find(|object| object.short_name == "OverlapB")
        .unwrap();
    let incoming = before
        .references
        .iter()
        .find(|edge| edge.target_id.as_deref() == Some(&removed.object_id))
        .unwrap();
    let field = before
        .fields
        .iter()
        .find(|field| field.field_id == incoming.field_id)
        .unwrap();
    let repair = batch(
        &workspace,
        vec![
            ConfigurationChange::SetReference {
                change_id: "remove-reference".into(),
                field: FieldRef::Existing {
                    field_id: field.field_id.clone(),
                },
                expected: field.reference.clone().unwrap(),
                value: ReferenceState::Absent,
            },
            ConfigurationChange::RemoveInstance {
                change_id: "partial-repair".into(),
                object: ObjectRef::Existing {
                    object_id: removed.object_id.clone(),
                },
                expected_short_name: removed.short_name.clone(),
            },
        ],
    );
    let preview = workspace.prepare_change(&repair).unwrap();
    workspace
        .apply_change(&repair, &preview.change_revision)
        .unwrap();
    assert_eq!(overlaps(&projection(&workspace)), 1);
    assert_eq!(fs::read(path).unwrap(), saved);
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    assert!(!workspace.view().dirty);
    assert_ne!(fs::read(path).unwrap(), saved);
}

#[test]
fn builtin_source_projection_owns_bytes_and_changes_epoch_on_reopen() {
    let scratch = Scratch::new();
    let workspace = signals(&scratch.0.join("First"), "First");
    let view = projection(&workspace);
    let source = &view.sources[0];
    assert_eq!(
        workspace.source_text(&source.source_id).unwrap().as_bytes(),
        fs::read(&source.path).unwrap()
    );
    assert!(workspace.source_text(&source.path).is_err());
    let reopened = Workspace::open_project_manifest(
        &scratch.0.join("First/First.autra"),
        &scratch.0.join("cache"),
    )
    .unwrap();
    let reopened_view = projection(&reopened);
    assert_ne!(view.workspace_epoch, reopened_view.workspace_epoch);
    assert!(reopened.source_text(&source.source_id).is_err());
    assert_ne!(
        view.objects[0].object_id,
        reopened_view.objects[0].object_id
    );
}

#[test]
fn builtin_batch_is_atomic_stale_safe_and_preserves_untouched_bytes() {
    let scratch = Scratch::new();
    let mut workspace = signals(&scratch.0.join("Batch"), "Batch");
    let original = projection(&workspace);
    let id = original
        .fields
        .iter()
        .find(|field| field.definition.definition_id.ends_with("/CanIfTxPduCanId"))
        .unwrap();
    let initial = original
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/ComSignalInitValue")
        })
        .unwrap();
    let before = workspace
        .source_text(&original.sources[0].source_id)
        .unwrap();
    let valid = batch(
        &workspace,
        vec![
            value_change(id, "id", "802"),
            value_change(initial, "initial", "123456789"),
        ],
    );
    let preview = workspace.prepare_change(&valid).unwrap();
    assert_eq!(
        workspace.input_fingerprint().unwrap(),
        valid.input_fingerprint
    );
    assert_eq!(
        workspace
            .source_text(&original.sources[0].source_id)
            .unwrap(),
        before
    );
    assert_eq!(
        fs::read(&original.sources[0].path).unwrap(),
        before.as_bytes()
    );
    let mut modified = valid.clone();
    modified.changes[0] = value_change(id, "id", "803");
    assert!(
        workspace
            .apply_change(&modified, &preview.change_revision)
            .is_err()
    );
    assert_eq!(
        workspace
            .source_text(&original.sources[0].source_id)
            .unwrap(),
        before
    );
    let mut invalid = valid.clone();
    invalid.changes[0] = value_change(id, "id", "536870912");
    assert!(workspace.prepare_change(&invalid).is_err());
    assert_eq!(
        workspace.input_fingerprint().unwrap(),
        valid.input_fingerprint
    );
    let outcome = workspace
        .apply_change(&valid, &preview.change_revision)
        .unwrap();
    for (field, expected) in [(id, "802"), (initial, "123456789")] {
        let changed = outcome
            .projection
            .fields
            .iter()
            .find(|item| item.field_id == field.field_id)
            .unwrap();
        assert_eq!(
            changed.current,
            ValueState::Explicit {
                value: TypedValue {
                    kind: field.definition.kind.unwrap(),
                    lexeme: expected.into()
                }
            }
        );
        assert_eq!(changed.object_id, field.object_id);
    }
    assert_eq!(
        fs::read(&original.sources[0].path).unwrap(),
        before.as_bytes()
    );
    assert!(
        workspace
            .apply_change(&valid, &preview.change_revision)
            .is_err()
    );
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    let reopened = Workspace::open_project_manifest(
        &scratch.0.join("Batch/Batch.autra"),
        &scratch.0.join("cache"),
    )
    .unwrap();
    let actual = projection(&reopened);
    let saved = actual
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/ComSignalInitValue")
        })
        .unwrap();
    assert_eq!(
        saved.current,
        ValueState::Explicit {
            value: TypedValue {
                kind: initial.definition.kind.unwrap(),
                lexeme: "123456789".into()
            }
        }
    );
}

#[test]
fn builtin_rename_updates_real_incoming_edges_without_rewriting_unrelated_source() {
    let scratch = Scratch::new();
    let mut workspace = signals(&scratch.0.join("Rename"), "Rename");
    let view = projection(&workspace);
    let signal = view
        .objects
        .iter()
        .find(|object| {
            object.definition_id.as_deref() == Some("/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal")
        })
        .unwrap();
    let incoming: Vec<_> = view
        .references
        .iter()
        .filter(|edge| edge.target_id.as_deref() == Some(&signal.object_id))
        .collect();
    assert!(incoming.iter().any(|edge| edge.raw_path == signal.path));
    let rename = batch(
        &workspace,
        vec![ConfigurationChange::RenameInstance {
            change_id: "rename".into(),
            object: ObjectRef::Existing {
                object_id: signal.object_id.clone(),
            },
            expected_short_name: signal.short_name.clone(),
            short_name: "Counter".into(),
        }],
    );
    let before = workspace.source_text(&view.sources[0].source_id).unwrap();
    let preview = workspace.prepare_change(&rename).unwrap();
    let outcome = workspace
        .apply_change(&rename, &preview.change_revision)
        .unwrap();
    let renamed = outcome
        .projection
        .objects
        .iter()
        .find(|object| object.object_id == signal.object_id)
        .unwrap();
    assert_eq!(renamed.short_name, "Counter");
    for edge in incoming {
        let actual = outcome
            .projection
            .references
            .iter()
            .find(|item| item.field_id == edge.field_id)
            .unwrap();
        assert_eq!(actual.raw_path, renamed.path);
        assert_eq!(actual.target_id.as_deref(), Some(signal.object_id.as_str()));
    }
    assert_eq!(fs::read(&view.sources[0].path).unwrap(), before.as_bytes());
    // Renaming a configuration instance is not a global textual replacement of the system signal name.
    let after = workspace.source_text(&view.sources[0].source_id).unwrap();
    let before_document = roxmltree::Document::parse(&before).unwrap();
    let after_document = roxmltree::Document::parse(&after).unwrap();
    let names = |document: &roxmltree::Document<'_>| {
        document
            .descendants()
            .filter(|node| node.is_element() && node.tag_name().name() == "I-SIGNAL")
            .flat_map(|node| {
                node.children()
                    .filter(|node| node.tag_name().name() == "SHORT-NAME")
                    .filter_map(|node| node.text().map(str::to_string))
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(names(&before_document), names(&after_document));
}

#[test]
fn builtin_create_allows_incomplete_batch_and_deleted_ids_are_never_reused() {
    let scratch = Scratch::new();
    let mut workspace = signals(&scratch.0.join("Structure"), "Structure");
    let view = projection(&workspace);
    let parent = view
        .objects
        .iter()
        .find(|object| {
            object.definition_id.as_deref()
                == Some("/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection")
        })
        .unwrap();
    let create = ConfigurationChange::CreateInstance {
        change_id: "create".into(),
        parent: ObjectRef::Existing {
            object_id: parent.object_id.clone(),
        },
        source_id: parent.source_id.clone(),
        definition_id: "/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu".into(),
        short_name: "Spare".into(),
    };
    let incomplete = batch(&workspace, vec![create.clone()]);
    let original_fingerprint = workspace.input_fingerprint().unwrap();
    assert!(workspace.prepare_change(&incomplete).is_ok());
    assert_eq!(workspace.input_fingerprint().unwrap(), original_fingerprint);
    let length = ConfigurationChange::SetValue {
        change_id: "length".into(),
        field: FieldRef::New {
            object: ObjectRef::Created {
                change_id: "create".into(),
            },
            definition_id: "/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength"
                .into(),
            entry_key: "length".into(),
        },
        expected: ValueState::Absent,
        value: ValueState::Explicit {
            value: TypedValue {
                kind: ValueKind::Integer,
                lexeme: "4".into(),
            },
        },
    };
    let complete = batch(&workspace, vec![length.clone(), create.clone()]);
    let preview = workspace.prepare_change(&complete).unwrap();
    let outcome = workspace
        .apply_change(&complete, &preview.change_revision)
        .unwrap();
    let created = outcome
        .created_ids
        .iter()
        .find(|item| item.change_id == "create")
        .unwrap();
    let created_field = outcome
        .created_fields
        .iter()
        .find(|item| item.entry_key == "length")
        .unwrap();
    let actual = outcome
        .projection
        .fields
        .iter()
        .find(|field| field.field_id == created_field.field_id)
        .unwrap();
    assert_eq!(actual.object_id, created.object_id);
    assert_eq!(
        actual.current,
        ValueState::Explicit {
            value: TypedValue {
                kind: ValueKind::Integer,
                lexeme: "4".into()
            }
        }
    );
    let remove = batch(
        &workspace,
        vec![ConfigurationChange::RemoveInstance {
            change_id: "remove".into(),
            object: ObjectRef::Existing {
                object_id: created.object_id.clone(),
            },
            expected_short_name: "Spare".into(),
        }],
    );
    let preview = workspace.prepare_change(&remove).unwrap();
    let removed = workspace
        .apply_change(&remove, &preview.change_revision)
        .unwrap();
    assert!(
        !removed
            .projection
            .objects
            .iter()
            .any(|object| object.object_id == created.object_id)
    );
    let second = batch(&workspace, vec![create, length]);
    let preview = workspace.prepare_change(&second).unwrap();
    let recreated = workspace
        .apply_change(&second, &preview.change_revision)
        .unwrap();
    assert_ne!(recreated.created_ids[0].object_id, created.object_id);
    assert_ne!(recreated.created_fields[0].field_id, created_field.field_id);
}

#[test]
fn builtin_remove_rejects_incoming_references_and_batch_reference_can_target_created_instance() {
    let scratch = Scratch::new();
    let mut workspace = signals(&scratch.0.join("References"), "References");
    let view = projection(&workspace);
    let pdu = view
        .objects
        .iter()
        .find(|object| {
            object.definition_id.as_deref()
                == Some("/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu")
                && object.short_name == "TxValuePdu"
        })
        .unwrap();
    let parent = view
        .objects
        .iter()
        .find(|object| Some(&object.object_id) == pdu.parent_id.as_ref())
        .unwrap();
    let remove = ConfigurationChange::RemoveInstance {
        change_id: "remove".into(),
        object: ObjectRef::Existing {
            object_id: pdu.object_id.clone(),
        },
        expected_short_name: pdu.short_name.clone(),
    };
    assert!(
        workspace
            .prepare_change(&batch(&workspace, vec![remove.clone()]))
            .is_err()
    );
    let mut changes = vec![
        ConfigurationChange::CreateInstance {
            change_id: "new".into(),
            parent: ObjectRef::Existing {
                object_id: parent.object_id.clone(),
            },
            source_id: parent.source_id.clone(),
            definition_id: pdu.definition_id.clone().unwrap(),
            short_name: "Replacement".into(),
        },
        ConfigurationChange::SetValue {
            change_id: "length".into(),
            field: FieldRef::New {
                object: ObjectRef::Created {
                    change_id: "new".into(),
                },
                definition_id: format!("{}/PduLength", pdu.definition_id.as_ref().unwrap()),
                entry_key: "length".into(),
            },
            expected: ValueState::Absent,
            value: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "4".into(),
                },
            },
        },
        remove,
    ];
    let path = format!("{}/Replacement", parent.path);
    for (index, edge) in view
        .references
        .iter()
        .filter(|edge| edge.target_id.as_deref() == Some(&pdu.object_id))
        .enumerate()
    {
        let field = view
            .fields
            .iter()
            .find(|field| field.field_id == edge.field_id)
            .unwrap();
        changes.push(ConfigurationChange::SetReference {
            change_id: format!("reference-{index}"),
            field: FieldRef::Existing {
                field_id: field.field_id.clone(),
            },
            expected: field.reference.clone().unwrap(),
            value: ReferenceState::Explicit {
                raw_path: path.clone(),
                dest: "ECUC-CONTAINER-VALUE".into(),
                target: Some(ObjectRef::Created {
                    change_id: "new".into(),
                }),
            },
        });
    }
    let changes = batch(&workspace, changes);
    let preview = workspace.prepare_change(&changes).unwrap();
    let result = workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    let created = &result.created_ids[0].object_id;
    assert!(
        !result
            .projection
            .objects
            .iter()
            .any(|object| object.object_id == pdu.object_id)
    );
    for suffix in ["/CanIfTxPduRef", "/ComPduIdRef"] {
        let field = view
            .fields
            .iter()
            .find(|field| {
                field.definition.definition_id.ends_with(suffix)
                    && view.references.iter().any(|edge| {
                        edge.field_id == field.field_id
                            && edge.target_id.as_deref() == Some(&pdu.object_id)
                    })
            })
            .unwrap();
        let edge = result
            .projection
            .references
            .iter()
            .find(|edge| edge.field_id == field.field_id)
            .unwrap();
        assert_eq!(edge.raw_path, path);
        assert_eq!(edge.target_id.as_ref(), Some(created));
    }
}

#[test]
fn builtin_templates_are_previewed_portable_and_confirmation_rejects_tampering() {
    let scratch = Scratch::new();
    for (template, name) in [("standard-ecu", "Standard")] {
        let directory = scratch.0.join(name);
        let preview = Workspace::preview_project_creation(&directory, name, template).unwrap();
        assert!(!directory.exists());
        let mut altered = preview.clone();
        altered.files[0]
            .contents
            .push_str("\n<!-- changed outside trusted preview -->");
        assert!(Workspace::create_project_previewed(&altered).is_err());
        assert!(!directory.exists());
        let workspace = Workspace::create_project_previewed(&preview).unwrap();
        let manifest = workspace.project_manifest().unwrap();
        assert!(manifest.application_inputs.is_empty());
        assert!(manifest.accepted_extension_definitions.is_empty());
        for input in &manifest.inputs {
            assert!(!Path::new(&input.path).is_absolute());
            assert_eq!(
                fs::read(directory.join(&input.path)).unwrap(),
                preview
                    .files
                    .iter()
                    .find(|file| file.path == input.path)
                    .unwrap()
                    .contents
                    .as_bytes()
            );
        }
        let original_epoch = projection(&workspace).workspace_epoch;
        let moved = scratch.0.join(format!("Moved{name}"));
        fs::rename(&directory, &moved).unwrap();
        let reopened = Workspace::open_project_manifest(
            &moved.join(format!("{name}.autra")),
            &scratch.0.join("cache"),
        )
        .unwrap();
        assert_ne!(projection(&reopened).workspace_epoch, original_epoch);
        assert_eq!(reopened.project_manifest().unwrap().inputs, manifest.inputs);
        assert!(Workspace::preview_project_creation(&moved, name, template).is_err());
    }
    let directory = scratch.0.join("unknown-template");
    let error = Workspace::preview_project_creation(&directory, "Unknown", "unknown-template")
        .err()
        .unwrap();
    assert_eq!(
        serde_json::to_value(&error).unwrap()["key"],
        "backend.arxml.project.unknown_template_id"
    );
    assert!(!directory.exists());
}

#[test]
fn builtin_external_changes_and_manifest_escape_refuse_without_losing_owned_bytes() {
    let scratch = Scratch::new();
    let mut workspace = signals(&scratch.0.join("Safety"), "Safety");
    let view = projection(&workspace);
    let source = &view.sources[0];
    let owned = workspace.source_text(&source.source_id).unwrap();
    let save = workspace.preview_save().unwrap();
    fs::write(&source.path, format!("{owned}\n<!-- external -->")).unwrap();
    assert!(workspace.save_previewed(&save.revision).is_err());
    assert_eq!(workspace.source_text(&source.source_id).unwrap(), owned);
    assert_eq!(
        fs::read(&source.path).unwrap(),
        format!("{owned}\n<!-- external -->").as_bytes()
    );
    let manifest_path = scratch.0.join("Safety/Safety.autra");
    let original_manifest = fs::read_to_string(&manifest_path).unwrap();
    let mut manifest: serde_json::Value = serde_json::from_str(&original_manifest).unwrap();
    manifest["inputs"][0]["path"] = "../Safety/Safety.arxml".into();
    fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    assert!(Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache")).is_err());
    assert_eq!(workspace.source_text(&source.source_id).unwrap(), owned);
}

#[test]
fn builtin_schema_failure_blocks_save_but_unknown_generation_does_not() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("SavedUnknown");
    let workspace = signals(&directory, "SavedUnknown");
    let source = directory.join("ecuc.arxml");
    let contents = fs::read_to_string(&source).unwrap();
    drop(workspace);
    let modified = contents.replacen("</ELEMENTS>", "<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>Retained</SHORT-NAME><CATEGORY>VALUE</CATEGORY></IMPLEMENTATION-DATA-TYPE></ELEMENTS>", 1);
    fs::write(&source, &modified).unwrap();
    let mut workspace = Workspace::open(vec![source.clone()]).unwrap();
    let before = fs::read(&source).unwrap();
    let view = projection(&workspace);
    let field = view
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/ComSignalInitValue")
        })
        .unwrap();
    let changes = batch(&workspace, vec![value_change(field, "repair", "17")]);
    let preview = workspace.prepare_change(&changes).unwrap();
    workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    let after = fs::read_to_string(&source).unwrap();
    let before_doc = roxmltree::Document::parse(std::str::from_utf8(&before).unwrap()).unwrap();
    let after_doc = roxmltree::Document::parse(&after).unwrap();
    let retained_before = before_doc
        .descendants()
        .find(|node| node.is_element() && node.tag_name().name() == "IMPLEMENTATION-DATA-TYPE")
        .unwrap()
        .range();
    let retained_after = after_doc
        .descendants()
        .find(|node| node.is_element() && node.tag_name().name() == "IMPLEMENTATION-DATA-TYPE")
        .unwrap()
        .range();
    assert_eq!(&before[retained_before], &after.as_bytes()[retained_after]);
    let invalid = contents.replacen(
        "<SHORT-NAME>Configuration</SHORT-NAME>",
        "<SHORT-NAME>bad-name</SHORT-NAME>",
        1,
    );
    fs::write(&source, &invalid).unwrap();
    let invalid_bytes = fs::read(&source).unwrap();
    let mut invalid_workspace = Workspace::open(vec![source.clone()]).unwrap();
    assert!(invalid_workspace.preview_save().is_err());
    assert_eq!(fs::read(&source).unwrap(), invalid_bytes);
}

mod remediations;

fn author_extension(directory: &Path) -> std::path::PathBuf {
    write_extension(directory, str::to_owned)
}

fn write_extension(directory: &Path, customize: impl FnOnce(&str) -> String) -> std::path::PathBuf {
    use sha2::{Digest, Sha256};
    fs::create_dir(directory).unwrap();
    let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
<AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Vendor</SHORT-NAME><ELEMENTS>
<ECUC-MODULE-DEF><SHORT-NAME>Custom</SHORT-NAME><CONTAINERS>
<ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>Config</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><PARAMETERS>
<ECUC-INTEGER-PARAM-DEF><SHORT-NAME>Counter</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><MIN>0</MIN><MAX>18446744073709551615</MAX></ECUC-INTEGER-PARAM-DEF>
<ECUC-FLOAT-PARAM-DEF><SHORT-NAME>Ratio</SHORT-NAME><MIN>0</MIN><MAX>100</MAX></ECUC-FLOAT-PARAM-DEF>
<ECUC-BOOLEAN-PARAM-DEF><SHORT-NAME>Enabled</SHORT-NAME><DEFAULT-VALUE>false</DEFAULT-VALUE></ECUC-BOOLEAN-PARAM-DEF>
<ECUC-STRING-PARAM-DEF><SHORT-NAME>Label</SHORT-NAME><DEFAULT-VALUE>not explicit</DEFAULT-VALUE></ECUC-STRING-PARAM-DEF>
<ECUC-FUNCTION-NAME-DEF><SHORT-NAME>Callback</SHORT-NAME></ECUC-FUNCTION-NAME-DEF>
<ECUC-ENUMERATION-PARAM-DEF><SHORT-NAME>Mode</SHORT-NAME><LITERALS><ECUC-ENUMERATION-LITERAL-DEF><SHORT-NAME>ONE</SHORT-NAME></ECUC-ENUMERATION-LITERAL-DEF><ECUC-ENUMERATION-LITERAL-DEF><SHORT-NAME>TWO</SHORT-NAME></ECUC-ENUMERATION-LITERAL-DEF></LITERALS></ECUC-ENUMERATION-PARAM-DEF>
</PARAMETERS></ECUC-PARAM-CONF-CONTAINER-DEF></CONTAINERS></ECUC-MODULE-DEF>
</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>
"#;
    let xml = customize(xml);
    fs::write(directory.join("custom.arxml"), &xml).unwrap();
    let inventory = serde_json::json!({
        "formatVersion": 1, "catalogId": "vendor-custom", "release": "R24-11", "version": "1.0.0",
        "files": [{ "path": "custom.arxml", "sha256": hex::encode(Sha256::digest(xml.as_bytes())) }]
    });
    let path = directory.join("catalog.json");
    fs::write(&path, serde_json::to_vec_pretty(&inventory).unwrap()).unwrap();
    path
}

#[test]
fn builtin_workspace_types_defaults_and_exact_catalog_acceptance_roundtrip() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("Typed");
    let mut workspace = signals(&directory, "Typed");
    let path = write_extension(&scratch.0.join("extension"), |xml| {
        xml.replace("</PARAMETERS>", "<ECUC-INTEGER-PARAM-DEF><SHORT-NAME>Limit</SHORT-NAME><MIN>0</MIN><MAX>100</MAX><DEFAULT-VALUE>10</DEFAULT-VALUE></ECUC-INTEGER-PARAM-DEF></PARAMETERS>")
    });
    let cache = scratch.0.join("cache");
    let identity = workspace.accept_definition_catalog(&path, &cache).unwrap();
    assert!(projection(&workspace).dirty);
    let view = projection(&workspace);
    let package = view
        .objects
        .iter()
        .find(|object| object.kind == "AR-PACKAGE")
        .unwrap();
    let independent_definition = view
        .fields
        .iter()
        .find(|field| {
            field.definition.writable
                && field.definition.definition_id
                    == "/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId"
        })
        .unwrap()
        .definition
        .definition_id
        .clone();
    let mut changes = vec![
        ConfigurationChange::CreateInstance {
            change_id: "module".into(),
            parent: ObjectRef::Existing {
                object_id: package.object_id.clone(),
            },
            source_id: package.source_id.clone(),
            definition_id: "/Vendor/Custom".into(),
            short_name: "Custom".into(),
        },
        ConfigurationChange::CreateInstance {
            change_id: "config".into(),
            parent: ObjectRef::Created {
                change_id: "module".into(),
            },
            source_id: package.source_id.clone(),
            definition_id: "/Vendor/Custom/Config".into(),
            short_name: "Config".into(),
        },
    ];
    for (name, kind, lexeme) in [
        ("Counter", ValueKind::Integer, "18446744073709551615"),
        ("Ratio", ValueKind::Float, "0.125"),
        ("Callback", ValueKind::FunctionName, "Custom_Callback"),
        ("Mode", ValueKind::Enumeration, "TWO"),
    ] {
        changes.push(ConfigurationChange::SetValue {
            change_id: name.into(),
            field: FieldRef::New {
                object: ObjectRef::Created {
                    change_id: "config".into(),
                },
                definition_id: format!("/Vendor/Custom/Config/{name}"),
                entry_key: name.into(),
            },
            expected: ValueState::Absent,
            value: ValueState::Explicit {
                value: TypedValue {
                    kind,
                    lexeme: lexeme.into(),
                },
            },
        });
    }
    let complete = batch(&workspace, changes);
    let preview = workspace.prepare_change(&complete).unwrap();
    let outcome = workspace
        .apply_change(&complete, &preview.change_revision)
        .unwrap();
    let config_id = &outcome
        .created_ids
        .iter()
        .find(|item| item.change_id == "config")
        .unwrap()
        .object_id;
    let fields: Vec<_> = outcome
        .projection
        .fields
        .iter()
        .filter(|field| &field.object_id == config_id)
        .collect();
    let counter = fields
        .iter()
        .find(|field| field.definition.definition_id.ends_with("/Counter"))
        .unwrap();
    assert_eq!(
        counter.current,
        ValueState::Explicit {
            value: TypedValue {
                kind: ValueKind::Integer,
                lexeme: "18446744073709551615".into()
            }
        }
    );
    let label = fields
        .iter()
        .find(|field| field.definition.definition_id.ends_with("/Label"))
        .unwrap();
    let enabled = fields
        .iter()
        .find(|field| field.definition.definition_id.ends_with("/Enabled"))
        .unwrap();
    let limit = fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with("/Limit"))
        .unwrap();
    assert_eq!(limit.current, ValueState::Absent);
    assert_eq!(
        limit.definition.default_value.as_ref().unwrap().lexeme,
        "10"
    );
    assert_eq!(limit.provenance, ValueProvenance::DefinitionDefault);
    assert_eq!(label.current, ValueState::Absent);
    assert_eq!(
        label.definition.default_value,
        Some(TypedValue {
            kind: ValueKind::String,
            lexeme: "not explicit".into()
        })
    );
    assert_eq!(enabled.current, ValueState::Absent);
    let explicit = batch(
        &workspace,
        vec![
            value_change(label, "label", ""),
            value_change(enabled, "enabled", "true"),
        ],
    );
    let preview = workspace.prepare_change(&explicit).unwrap();
    let result = workspace
        .apply_change(&explicit, &preview.change_revision)
        .unwrap();
    assert_eq!(
        result
            .projection
            .fields
            .iter()
            .find(|field| field.field_id == label.field_id)
            .unwrap()
            .current,
        ValueState::Explicit {
            value: TypedValue {
                kind: ValueKind::String,
                lexeme: String::new()
            }
        }
    );
    let ratio = result
        .projection
        .fields
        .iter()
        .find(|field| field.definition.definition_id == "/Vendor/Custom/Config/Ratio")
        .unwrap();
    let callback = result
        .projection
        .fields
        .iter()
        .find(|field| field.definition.definition_id == "/Vendor/Custom/Config/Callback")
        .unwrap();
    let before_failure = workspace.input_fingerprint().unwrap();
    for invalid in [
        value_change(ratio, "invalid", "NaN"),
        value_change(callback, "invalid", "callback()"),
    ] {
        let invalid = batch(
            &workspace,
            vec![
                value_change(counter, "valid-first", "9007199254740993"),
                invalid,
            ],
        );
        assert!(workspace.prepare_change(&invalid).is_err());
        assert_eq!(workspace.input_fingerprint().unwrap(), before_failure);
    }
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    let manifest_path =
        autosar_config_core::arxml::resolve_project_manifest_path(&directory).unwrap();
    let restored = Workspace::open_project_manifest(&manifest_path, &cache).unwrap();
    assert_eq!(
        projection(&restored).accepted_extension_definitions,
        vec![identity.clone()]
    );
    assert!(
        restored
            .definition_catalog()
            .get("/Vendor/Custom/Config/Counter")
            .is_some()
    );
    let missing =
        Workspace::open_project_manifest(&manifest_path, &scratch.0.join("missing-cache")).unwrap();
    assert_eq!(
        projection(&missing).accepted_extension_definitions,
        vec![identity.clone()]
    );
    assert!(
        missing
            .definition_catalog()
            .get("/Vendor/Custom/Config/Counter")
            .is_none()
    );
    assert!(
        projection(&missing)
            .fields
            .iter()
            .find(|field| field.definition.definition_id == independent_definition)
            .unwrap()
            .definition
            .writable
    );
    let source_before_remove = fs::read(directory.join("ecuc.arxml")).unwrap();
    workspace
        .remove_definition_catalog(&identity.catalog_id)
        .unwrap();
    assert!(projection(&workspace).dirty);
    assert_eq!(
        fs::read(directory.join("ecuc.arxml")).unwrap(),
        source_before_remove
    );
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    let reopened = Workspace::open_project_manifest(&manifest_path, &cache).unwrap();
    assert!(
        projection(&reopened)
            .accepted_extension_definitions
            .is_empty()
    );
    assert!(
        reopened
            .definition_catalog()
            .get("/Vendor/Custom/Config/Counter")
            .is_none()
    );
}

#[test]
fn builtin_save_as_preserves_original_sources_and_rejects_name_collisions() {
    let scratch = Scratch::new();
    let original = signals(&scratch.0.join("Original"), "Original");
    let source = scratch.0.join("Original/ecuc.arxml");
    let before = fs::read(&source).unwrap();
    let direct = Workspace::open(vec![source.clone()]).unwrap();
    let preview = direct
        .preview_save_as_project(&scratch.0.join("Portable"))
        .unwrap();
    assert!(!scratch.0.join("Portable").exists());
    let portable = direct.save_as_project_previewed(&preview).unwrap();
    assert_eq!(fs::read(&source).unwrap(), before);
    assert_eq!(
        portable
            .source_text(&projection(&portable).sources[0].source_id)
            .unwrap()
            .as_bytes(),
        before
    );
    assert_ne!(
        projection(&portable).workspace_epoch,
        projection(&original).workspace_epoch
    );
    fs::create_dir(scratch.0.join("Other")).unwrap();
    let other = scratch.0.join("Other/ecuc.arxml");
    fs::write(&other, r#"<?xml version="1.0"?><AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Other</SHORT-NAME><ELEMENTS/></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#).unwrap();
    let collision = Workspace::open(vec![source.clone(), other]).unwrap();
    assert!(
        collision
            .preview_save_as_project(&scratch.0.join("Collision"))
            .is_err()
    );
    assert!(!scratch.0.join("Collision").exists());
    assert_eq!(fs::read(&source).unwrap(), before);
}

#[test]
fn builtin_workspace_name_is_the_created_ecu_instance_and_issues_do_not_repeat_projection() {
    let scratch = Scratch::new();
    let name = "Powertrain_Central_Gateway_ECU_Variant_Long_Name_2026";
    let created = signals(&scratch.0.join("Named"), name);
    assert_eq!(created.view().name, name);
    let reopened =
        Workspace::open_project_manifest(&scratch.0.join("Named"), &scratch.0.join("cache"))
            .unwrap();
    assert_eq!(reopened.view().name, name);
    let copy = reopened
        .preview_save_as_project(&scratch.0.join("Copy"))
        .unwrap();
    assert_eq!(copy.name, name);
    assert_eq!(
        reopened
            .save_as_project_previewed(&copy)
            .unwrap()
            .view()
            .name,
        name
    );

    // A direct input without exactly one ECU-INSTANCE is identified by its first file.
    let mut direct = Workspace::open(vec![scratch.0.join("Named/ecuc.arxml")]).unwrap();
    assert_eq!(direct.view().name, "ecuc.arxml");
    let view = direct.validate().unwrap();
    let automatic = projection(&direct).diagnostics;
    assert!(!automatic.is_empty() && !view.issues.is_empty());
    for issue in &view.issues {
        assert!(
            !automatic
                .iter()
                .any(|diagnostic| diagnostic.code == issue.code && diagnostic.path == issue.path),
            "explicit validation repeats an automatic diagnostic: {issue:?}"
        );
    }
}

#[test]
fn builtin_cross_file_batch_keeps_members_and_untouched_original_bytes() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("Split");
    let preview = Workspace::preview_project_creation(&directory, "Split", "standard-ecu").unwrap();
    Workspace::create_project_previewed(&preview).unwrap();
    let ecuc = directory.join("ecuc.arxml");
    let original = fs::read_to_string(&ecuc).unwrap();
    let document = roxmltree::Document::parse(&original).unwrap();
    let module = document
        .descendants()
        .find(|node| {
            node.is_element()
                && node.tag_name().name() == "ECUC-MODULE-CONFIGURATION-VALUES"
                && node.children().any(|node| {
                    node.tag_name().name() == "SHORT-NAME" && node.text() == Some("CanIf")
                })
        })
        .unwrap();
    let range = module.range();
    let part = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Configuration</SHORT-NAME><ELEMENTS>{}</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#,
        &original[range.clone()]
    );
    let mut remainder = original.clone();
    remainder.replace_range(range, "");
    fs::write(&ecuc, remainder).unwrap();
    fs::write(directory.join("canif.arxml"), part).unwrap();
    let manifest_path =
        autosar_config_core::arxml::resolve_project_manifest_path(&directory).unwrap();
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest["inputs"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({"path": "canif.arxml", "roleHint": "ecuc_values"}));
    fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    let mut workspace =
        Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache")).unwrap();
    let view = projection(&workspace);
    let com = view
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/ComSignalInitValue")
        })
        .unwrap();
    let canif = view
        .fields
        .iter()
        .find(|field| field.definition.definition_id.ends_with("/CanIfInitCfgSet"))
        .unwrap();
    let com_source = &view
        .objects
        .iter()
        .find(|object| object.object_id == com.object_id)
        .unwrap()
        .source_id;
    let canif_source = &view
        .objects
        .iter()
        .find(|object| object.object_id == canif.object_id)
        .unwrap()
        .source_id;
    assert_ne!(com_source, canif_source);
    let before: std::collections::BTreeMap<_, _> = view
        .sources
        .iter()
        .map(|source| (source.source_id.clone(), fs::read(&source.path).unwrap()))
        .collect();
    let manifest_before = fs::read(&manifest_path).unwrap();
    let changes = batch(
        &workspace,
        vec![
            value_change(com, "com", "77"),
            value_change(canif, "canif", "RenamedSet"),
        ],
    );
    let preview = workspace.prepare_change(&changes).unwrap();
    let outcome = workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    for (field, expected) in [(com, "77"), (canif, "RenamedSet")] {
        assert_eq!(
            outcome
                .projection
                .fields
                .iter()
                .find(|actual| actual.field_id == field.field_id)
                .unwrap()
                .current,
            ValueState::Explicit {
                value: TypedValue {
                    kind: field.definition.kind.unwrap(),
                    lexeme: expected.into()
                }
            }
        );
    }
    for source in &view.sources {
        assert_eq!(fs::read(&source.path).unwrap(), before[&source.source_id]);
    }
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    for source in view
        .sources
        .iter()
        .filter(|source| source.source_id != *com_source && source.source_id != *canif_source)
    {
        assert_eq!(fs::read(&source.path).unwrap(), before[&source.source_id]);
    }
    assert_eq!(fs::read(&manifest_path).unwrap(), manifest_before);
    let reopened =
        Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache")).unwrap();
    let reopened_view = projection(&reopened);
    for (definition, expected) in [
        (&com.definition.definition_id, "77"),
        (&canif.definition.definition_id, "RenamedSet"),
    ] {
        let actual = reopened_view
            .fields
            .iter()
            .find(|field| &field.definition.definition_id == definition)
            .unwrap();
        assert_eq!(
            actual.current,
            ValueState::Explicit {
                value: TypedValue {
                    kind: actual.definition.kind.unwrap(),
                    lexeme: expected.into()
                }
            }
        );
    }
}

#[test]
fn builtin_duplicate_source_paths_keep_distinct_owned_identities_across_refresh() {
    let scratch = Scratch::new();
    let source = scratch.0.join("duplicates.arxml");
    let xml = r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Duplicates</SHORT-NAME><ELEMENTS><IMPLEMENTATION-DATA-TYPE><SHORT-NAME>Retained</SHORT-NAME><CATEGORY>VALUE</CATEGORY></IMPLEMENTATION-DATA-TYPE><IMPLEMENTATION-DATA-TYPE><SHORT-NAME>Retained</SHORT-NAME><CATEGORY>VALUE</CATEGORY></IMPLEMENTATION-DATA-TYPE></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#;
    fs::write(&source, xml).unwrap();
    let mut workspace = Workspace::open(vec![source.clone()]).unwrap();
    let first = projection(&workspace);
    let duplicated: Vec<_> = first
        .objects
        .iter()
        .filter(|object| object.path == "/Duplicates/Retained")
        .collect();
    assert_eq!(duplicated.len(), 2);
    assert_ne!(duplicated[0].object_id, duplicated[1].object_id);
    workspace.validate().unwrap();
    let refreshed = projection(&workspace);
    for object in duplicated {
        let actual = refreshed
            .objects
            .iter()
            .find(|item| item.object_id == object.object_id)
            .unwrap();
        assert_eq!(actual.path, object.path);
        assert_eq!(actual.source_id, object.source_id);
        assert!(!actual.writable);
        assert_eq!(
            actual.lock.as_ref().unwrap().reason,
            LockReason::DuplicateObjectPath
        );
    }
    assert_eq!(
        workspace.source_text(&first.sources[0].source_id).unwrap(),
        xml
    );
    assert_eq!(fs::read_to_string(&source).unwrap(), xml);
    let dir = scratch.0.join("DuplicateReadonly");
    let baseline = signals(&dir, "DuplicateReadonly");
    let mut manifest = baseline.project_manifest().unwrap().clone();
    manifest
        .inputs
        .push(autosar_config_core::arxml::ProjectInput {
            path: "duplicates.arxml".into(),
            readonly: true,
            role_hint: None,
        });
    fs::write(dir.join("duplicates.arxml"), xml).unwrap();
    let path = baseline.project_manifest_path().unwrap();
    fs::write(path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    let view =
        projection(&Workspace::open_project_manifest(path, &scratch.0.join("cache")).unwrap());
    let duplicates = view
        .objects
        .iter()
        .filter(|o| o.path == "/Duplicates/Retained")
        .collect::<Vec<_>>();
    assert_eq!(duplicates.len(), 2);
    for object in duplicates {
        let lock = object.lock.as_ref().unwrap();
        assert_eq!(lock.reason, LockReason::ReadOnlySourceFile);
        assert_eq!(lock.editable_hint.as_deref(), Some("duplicates.arxml"));
        assert!(
            view.fields
                .iter()
                .filter(|f| f.object_id == object.object_id)
                .all(|f| f.provenance == ValueProvenance::Unconfirmed
                    && f.lock.as_ref() == Some(lock))
        );
    }
}

#[test]
fn builtin_split_packages_allow_owned_creation_but_refuse_ambiguous_identity_changes() {
    let scratch = Scratch::new();
    let first_path = scratch.0.join("first.arxml");
    let second_path = scratch.0.join("second.arxml");
    let xml = r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Shared</SHORT-NAME><ELEMENTS/></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#;
    fs::write(&first_path, xml).unwrap();
    fs::write(&second_path, xml).unwrap();
    let mut workspace = Workspace::open(vec![first_path.clone(), second_path.clone()]).unwrap();
    // Sources report canonical (`\\?\` on Windows) paths.
    let canonical_first = fs::canonicalize(&first_path).unwrap();
    let view = projection(&workspace);
    let packages = view
        .objects
        .iter()
        .filter(|object| object.path == "/Shared")
        .collect::<Vec<_>>();
    assert_eq!(packages.len(), 2);
    assert!(
        packages.iter().all(|object| object.writable),
        "{packages:?}"
    );
    assert_ne!(packages[0].object_id, packages[1].object_id);
    let parent = packages
        .iter()
        .find(|object| {
            object.source_id
                == view
                    .sources
                    .iter()
                    .find(|source| source.path == canonical_first)
                    .unwrap()
                    .source_id
        })
        .unwrap();
    for change in [
        ConfigurationChange::RenameInstance {
            change_id: "ambiguous-rename".into(),
            object: ObjectRef::Existing {
                object_id: parent.object_id.clone(),
            },
            expected_short_name: "Shared".into(),
            short_name: "Renamed".into(),
        },
        ConfigurationChange::RemoveInstance {
            change_id: "ambiguous-remove".into(),
            object: ObjectRef::Existing {
                object_id: parent.object_id.clone(),
            },
            expected_short_name: "Shared".into(),
        },
    ] {
        assert!(
            workspace
                .prepare_change(&batch(&workspace, vec![change]))
                .is_err()
        );
    }
    let create = ConfigurationChange::CreateInstance {
        change_id: "owned-component".into(),
        parent: ObjectRef::Existing {
            object_id: parent.object_id.clone(),
        },
        source_id: parent.source_id.clone(),
        definition_id: "APPLICATION-SW-COMPONENT-TYPE".into(),
        short_name: "LocalComponent".into(),
    };
    let mut mismatched = create.clone();
    if let ConfigurationChange::CreateInstance { source_id, .. } = &mut mismatched {
        *source_id = packages
            .iter()
            .find(|object| object.source_id != parent.source_id)
            .unwrap()
            .source_id
            .clone();
    }
    assert!(
        workspace
            .prepare_change(&batch(&workspace, vec![mismatched]))
            .is_err()
    );
    let changes = batch(&workspace, vec![create]);
    let preview = workspace.prepare_change(&changes).unwrap();
    workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    assert_eq!(fs::read_to_string(&second_path).unwrap(), xml);
    let first_bytes = fs::read_to_string(&first_path).unwrap();
    assert!(first_bytes.contains("<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>LocalComponent</SHORT-NAME></APPLICATION-SW-COMPONENT-TYPE>"));
    let reopened = Workspace::open(vec![first_path.clone(), second_path]).unwrap();
    let reopened_view = projection(&reopened);
    let component = reopened_view
        .objects
        .iter()
        .find(|object| object.path == "/Shared/LocalComponent")
        .unwrap();
    assert_eq!(
        component.source_id,
        reopened_view
            .sources
            .iter()
            .find(|source| source.path == canonical_first)
            .unwrap()
            .source_id
    );
}

#[test]
fn builtin_application_initialization_is_reviewed_create_only_and_owns_real_live_bytes() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("ApplicationOwned");
    let creation =
        Workspace::preview_project_creation(&directory, "ApplicationOwned", "standard-ecu")
            .unwrap();
    let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
    let before = projection(&workspace);
    let original_sources: Vec<_> = before
        .sources
        .iter()
        .map(|source| (source.path.clone(), fs::read(&source.path).unwrap()))
        .collect();
    let old_identity = workspace.input_fingerprint().unwrap();
    let preview = workspace.preview_application_initialization().unwrap();
    assert_eq!(preview.slots.len(), 1);
    let application = directory.join(&preview.slots[0].source_paths[0]);
    let mut altered = preview.clone();
    altered.files[0].contents = "/* untrusted replacement */\n".into();
    assert!(
        workspace
            .initialize_application_previewed(&altered)
            .is_err()
    );
    assert!(!application.exists());
    assert_eq!(workspace.input_fingerprint().unwrap(), old_identity);
    assert!(!workspace.view().application_initialized);
    let outcome = workspace
        .initialize_application_previewed(&preview)
        .unwrap();
    assert!(workspace.view().application_initialized);
    assert!(!outcome.projection.dirty);
    assert_eq!(outcome.projection.workspace_epoch, before.workspace_epoch);
    assert_ne!(workspace.input_fingerprint().unwrap(), old_identity);
    for (path, bytes) in original_sources {
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    let snapshot = workspace.generation_snapshot().unwrap();
    assert_eq!(
        snapshot.manifest.application_inputs,
        vec![autosar_config_core::arxml::ApplicationInput {
            path: preview.slots[0].source_paths[0].clone(),
            producer_slot:
                "singlecore-ecu-v1:/Application/ReferenceComposition/EchoApplicationInstance".into(),
        }]
    );
    assert_eq!(
        snapshot.manifest_bytes,
        fs::read(autosar_config_core::arxml::resolve_project_manifest_path(&directory).unwrap())
            .unwrap()
    );
    let mut user_bytes = fs::read(&application).unwrap();
    user_bytes
        .extend_from_slice(b"\n/* Live user code: preserve through delivery and re-open. */\n");
    fs::write(&application, &user_bytes).unwrap();
    assert!(workspace.generation_snapshot().is_err());
    assert!(
        workspace
            .initialize_application_previewed(&preview)
            .is_err()
    );
    assert_eq!(fs::read(&application).unwrap(), user_bytes);
    let restored = Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
    let current = restored.generation_snapshot().unwrap();
    assert_eq!(current.applications[0].bytes, user_bytes);
    assert!(restored.preview_application_initialization().is_err());
}

#[test]
fn builtin_application_initialization_refuses_a_late_user_path_without_touching_membership() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("ApplicationCollision");
    let creation =
        Workspace::preview_project_creation(&directory, "ApplicationCollision", "standard-ecu")
            .unwrap();
    let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
    let preview = workspace.preview_application_initialization().unwrap();
    let manifest = directory.join("ApplicationCollision.autra");
    let original_manifest = fs::read(&manifest).unwrap();
    let before = workspace.input_fingerprint().unwrap();
    assert_eq!(preview.slots.len(), 1);
    let application = directory.join(&preview.slots[0].source_paths[0]);
    fs::create_dir_all(application.parent().unwrap()).unwrap();
    let user_bytes = b"/* This pre-existing source is owned by the user, not the initializer. */\n";
    fs::write(&application, user_bytes).unwrap();
    assert!(
        workspace
            .initialize_application_previewed(&preview)
            .is_err()
    );
    assert_eq!(fs::read(&application).unwrap(), user_bytes);
    assert_eq!(fs::read(&manifest).unwrap(), original_manifest);
    assert_eq!(workspace.input_fingerprint().unwrap(), before);
    assert!(
        workspace
            .project_manifest()
            .unwrap()
            .application_inputs
            .is_empty()
    );
}

#[test]
fn builtin_unsupported_ecuc_edition_keeps_owned_bytes_and_only_that_module_readonly() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("WrongEdition");
    let workspace = signals(&directory, "WrongEdition");
    let initial = projection(&workspace);
    let editable = initial
        .objects
        .iter()
        .find(|object| {
            object.kind == "ECUC-MODULE-CONFIGURATION-VALUES"
                && initial.fields.iter().any(|field| {
                    field.definition.writable
                        && field.definition.kind == Some(ValueKind::Boolean)
                        && initial.objects.iter().any(|owner| {
                            owner.object_id == field.object_id
                                && owner.path.starts_with(&format!("{}/", object.path))
                        })
                })
        })
        .unwrap();
    let module_name = editable.short_name.clone();
    let source = directory.join("ecuc.arxml");
    let original = fs::read_to_string(&source).unwrap();
    let document = roxmltree::Document::parse(&original).unwrap();
    let module = document
        .descendants()
        .find(|node| {
            node.is_element()
                && node.tag_name().name() == "ECUC-MODULE-CONFIGURATION-VALUES"
                && node.children().any(|child| {
                    child.is_element()
                        && child.tag_name().name() == "SHORT-NAME"
                        && child.text() == Some(module_name.as_str())
                })
        })
        .unwrap();
    let edition = module
        .children()
        .find(|node| node.is_element() && node.tag_name().name() == "ECUC-DEF-EDITION");
    let range = edition.map(|node| node.range()).unwrap_or_else(|| {
        let end = module
            .children()
            .find(|node| node.is_element() && node.tag_name().name() == "DEFINITION-REF")
            .unwrap()
            .range()
            .end;
        end..end
    });
    let mut changed = original.clone();
    changed.replace_range(range, "<ECUC-DEF-EDITION>4.9.0</ECUC-DEF-EDITION>");
    fs::write(&source, &changed).unwrap();
    drop(workspace);
    let owned = Workspace::open(vec![source.clone()]).unwrap();
    let view = projection(&owned);
    let module = view
        .objects
        .iter()
        .find(|object| {
            object.kind == "ECUC-MODULE-CONFIGURATION-VALUES" && object.short_name == module_name
        })
        .unwrap();
    assert!(!module.writable);
    assert_eq!(
        module.lock.as_ref().unwrap().reason,
        LockReason::UnsupportedDefinitionEdition
    );
    let descendant = format!("{}/", module.path);
    let blocked: std::collections::BTreeSet<_> = view
        .objects
        .iter()
        .filter(|object| object.path == module.path || object.path.starts_with(&descendant))
        .map(|object| object.object_id.as_str())
        .collect();
    let field = view
        .fields
        .iter()
        .find(|field| {
            blocked.contains(field.object_id.as_str())
                && field.definition.kind == Some(ValueKind::Boolean)
        })
        .unwrap();
    assert!(
        view.fields
            .iter()
            .filter(|field| blocked.contains(field.object_id.as_str()))
            .all(|field| !field.definition.writable)
    );
    assert!(
        view.fields
            .iter()
            .any(|field| !blocked.contains(field.object_id.as_str()) && field.definition.writable)
    );
    let changed_value = match &field.current {
        ValueState::Explicit { value } if matches!(value.lexeme.as_str(), "true" | "1") => "false",
        _ => "true",
    };
    let invalid = batch(
        &owned,
        vec![value_change(field, "unsupported-edition", changed_value)],
    );
    assert!(owned.prepare_change(&invalid).is_err());
    assert_eq!(
        owned.source_text(&view.sources[0].source_id).unwrap(),
        changed
    );
    assert_eq!(fs::read(source).unwrap(), changed.as_bytes());
}

#[test]
fn builtin_live_application_reopens_generic_configuration_without_authorizing_target_generation() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("GenericLive");
    let creation =
        Workspace::preview_project_creation(&directory, "GenericLive", "standard-ecu").unwrap();
    let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
    let initialization = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&initialization)
        .unwrap();
    let before = workspace.generation_snapshot().unwrap();
    let view = projection(&workspace);
    let field = view
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/OsScalabilityClass")
        })
        .unwrap();
    let changes = batch(
        &workspace,
        vec![value_change(field, "generic-class", "SC2")],
    );
    let preview = workspace.prepare_change(&changes).unwrap();
    workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    let save = workspace.preview_save().unwrap();
    workspace.save_previewed(&save.revision).unwrap();
    let expected = workspace.generation_snapshot().unwrap();
    assert_eq!(expected.applications[0].bytes, before.applications[0].bytes);
    let reopened = Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
    let actual = reopened.generation_snapshot().unwrap();
    assert_eq!(actual.manifest, expected.manifest);
    assert_eq!(actual.manifest_bytes, expected.manifest_bytes);
    assert_eq!(actual.applications[0].bytes, expected.applications[0].bytes);
    for (actual, expected) in actual.inputs.iter().zip(&expected.inputs) {
        assert_eq!(actual.logical_path, expected.logical_path);
        assert_eq!(actual.bytes, expected.bytes);
    }
    assert_eq!(actual.inputs.len(), expected.inputs.len());
    let view = projection(&reopened);
    let field = view
        .fields
        .iter()
        .find(|field| {
            field
                .definition
                .definition_id
                .ends_with("/OsScalabilityClass")
        })
        .unwrap();
    assert!(matches!(&field.current, ValueState::Explicit { value } if value.lexeme == "SC2"));
    assert_eq!(
        view.validation
            .iter()
            .find(|scope| scope.scope == ValidationScope::Definition)
            .unwrap()
            .status,
        ValidationStatus::Passed,
    );
    let definition = view
        .validation
        .iter()
        .find(|scope| scope.scope == ValidationScope::Definition)
        .unwrap();
    assert!(definition.diagnostics.is_empty());
    let target = view
        .validation
        .iter()
        .find(|scope| scope.scope == ValidationScope::TargetGeneration)
        .unwrap();
    assert_ne!(target.status, ValidationStatus::Passed);
    assert!(reopened.integration_plan().is_err());
    assert!(reopened.saved_integration_plan().is_err());
}

#[test]
fn builtin_live_application_reopen_refuses_membership_and_producer_drift() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("LiveOwnership");
    let creation =
        Workspace::preview_project_creation(&directory, "LiveOwnership", "standard-ecu").unwrap();
    let mut workspace = Workspace::create_project_previewed(&creation).unwrap();
    let initialization = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&initialization)
        .unwrap();
    let snapshot = workspace.generation_snapshot().unwrap();
    let manifest_path = directory.join("LiveOwnership.autra");
    let open = || Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache"));
    assert!(open().is_ok());
    let mut foreign_path = snapshot.manifest.clone();
    foreign_path.application_inputs[0].path = "application/Foreign.c".into();
    fs::write(
        directory.join("application/Foreign.c"),
        &snapshot.applications[0].bytes,
    )
    .unwrap();
    let mut foreign_slot = snapshot.manifest.clone();
    foreign_slot.application_inputs[0].producer_slot = "foreign-producer".into();
    let mut duplicate = snapshot.manifest.clone();
    duplicate
        .application_inputs
        .push(duplicate.application_inputs[0].clone());
    let mut missing = snapshot.manifest.clone();
    missing.application_inputs[0].path = "application/Missing.c".into();
    for manifest in [foreign_path, foreign_slot, duplicate, missing] {
        let bytes = serde_json::to_vec_pretty(&manifest).unwrap();
        fs::write(&manifest_path, &bytes).unwrap();
        assert!(open().is_err());
        assert_eq!(fs::read(&manifest_path).unwrap(), bytes);
        assert_eq!(
            fs::read(&snapshot.applications[0].disk_path).unwrap(),
            snapshot.applications[0].bytes
        );
    }
    fs::write(&manifest_path, &snapshot.manifest_bytes).unwrap();
    let component = snapshot
        .inputs
        .iter()
        .find(|source| {
            std::str::from_utf8(&source.bytes)
                .unwrap()
                .contains("<APPLICATION-SW-COMPONENT-TYPE>")
        })
        .unwrap();
    let changed = std::str::from_utf8(&component.bytes).unwrap().replace(
        "APPLICATION-SW-COMPONENT-TYPE",
        "SENSOR-ACTUATOR-SW-COMPONENT-TYPE",
    );
    assert_ne!(changed.as_bytes(), component.bytes);
    fs::write(&component.disk_path, &changed).unwrap();
    assert!(open().is_err());
    assert_eq!(fs::read(&component.disk_path).unwrap(), changed.as_bytes());
    assert_eq!(
        fs::read(&snapshot.applications[0].disk_path).unwrap(),
        snapshot.applications[0].bytes
    );
}

#[test]
fn builtin_remove_preserves_unsupported_subtrees_and_attributes_but_allows_known_edits() {
    let scratch = Scratch::new();
    for (case, child, attribute) in [
        ("Supported", "", ""),
        ("UnknownChild", "<VENDOR-DATA>calibration</VENDOR-DATA>", ""),
        (
            "UnknownAttribute",
            "",
            " VENDOR-CALIBRATION=\"calibration\"",
        ),
    ] {
        let directory = scratch.0.join(case);
        let workspace = signals(&directory, case);
        let view = projection(&workspace);
        let source = view
            .sources
            .iter()
            .find(|source| source.path.ends_with("ecuc.arxml"))
            .unwrap();
        let original = workspace.source_text(&source.source_id).unwrap();
        let document = roxmltree::Document::parse(&original).unwrap();
        let node = document
            .descendants()
            .find(|node| {
                node.is_element()
                    && node.tag_name().name() == "ECUC-CONTAINER-VALUE"
                    && node.children().any(|child| {
                        child.tag_name().name() == "DEFINITION-REF"
                            && child.text()
                                == Some(
                                    "/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu",
                                )
                    })
            })
            .unwrap();
        let name = node
            .children()
            .find(|child| child.tag_name().name() == "SHORT-NAME")
            .unwrap();
        let mut spare = original[node.range()].to_string();
        spare.replace_range(
            name.range().start - node.range().start..name.range().end - node.range().start,
            "<SHORT-NAME>Spare</SHORT-NAME>",
        );
        let end = spare.rfind("</").unwrap();
        spare.insert_str(end, child);
        let start = spare.find('>').unwrap();
        spare.insert_str(start, attribute);
        let mut raw = original.clone();
        raw.insert_str(node.range().end, &spare);
        fs::write(&source.path, &raw).unwrap();
        let mut workspace =
            Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
        let view = projection(&workspace);
        let ecuc = view
            .sources
            .iter()
            .find(|source| source.path.ends_with("ecuc.arxml"))
            .unwrap()
            .source_id
            .clone();
        let owner = view
            .objects
            .iter()
            .find(|object| object.short_name == "Spare")
            .unwrap();
        let remove = batch(
            &workspace,
            vec![ConfigurationChange::RemoveInstance {
                change_id: "remove-spare".into(),
                object: ObjectRef::Existing {
                    object_id: owner.object_id.clone(),
                },
                expected_short_name: owner.short_name.clone(),
            }],
        );
        if child.is_empty() && attribute.is_empty() {
            let preview = workspace.prepare_change(&remove).unwrap();
            let outcome = workspace
                .apply_change(&remove, &preview.change_revision)
                .unwrap();
            assert!(
                !outcome
                    .projection
                    .objects
                    .iter()
                    .any(|object| object.object_id == owner.object_id)
            );
            assert_eq!(workspace.source_text(&ecuc).unwrap(), original);
        } else {
            assert!(view.diagnostics.iter().any(|diagnostic| {
                diagnostic.code == "NATIVE_UNSUPPORTED"
                    && diagnostic.object_id.as_deref() == Some(owner.object_id.as_str())
            }));
            assert!(workspace.prepare_change(&remove).is_err());
            assert!(workspace.apply_change(&remove, "unreviewed").is_err());
            assert_eq!(
                workspace.input_fingerprint().unwrap(),
                remove.input_fingerprint
            );
            assert_eq!(workspace.source_text(&ecuc).unwrap(), raw);
            let field = view
                .fields
                .iter()
                .find(|field| {
                    field.object_id == owner.object_id
                        && field.definition.definition_id.ends_with("/PduLength")
                })
                .unwrap();
            let ValueState::Explicit { value } = &field.current else {
                panic!("The cloned PDU must retain its explicit length.");
            };
            let length = if value.lexeme == "5" { "6" } else { "5" };
            let expected_spare = spare.replace(
                &format!("<VALUE>{}</VALUE>", value.lexeme),
                &format!("<VALUE>{length}</VALUE>"),
            );
            assert_ne!(expected_spare, spare);
            let changes = batch(
                &workspace,
                vec![value_change(field, "known-length", length)],
            );
            let preview = workspace.prepare_change(&changes).unwrap();
            workspace
                .apply_change(&changes, &preview.change_revision)
                .unwrap();
            let edited = workspace.source_text(&ecuc).unwrap();
            assert!(edited.contains(&expected_spare));
        }
        assert_eq!(fs::read(&source.path).unwrap(), raw.as_bytes());
    }
}

#[test]
fn projection_indexes_wide_siblings_without_changing_paths_or_safety_boundaries() {
    let scratch = Scratch::new();
    let source = scratch.0.join("indexed.arxml");
    let siblings: String = (0..512)
        .map(|index| format!("<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>Item_{index}</SHORT-NAME><CATEGORY>VALUE</CATEGORY></IMPLEMENTATION-DATA-TYPE>"))
        .collect();
    fs::write(&source, format!(r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:foreign="urn:foreign" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES>
<AR-PACKAGE><SHORT-NAME>Safe</SHORT-NAME><ELEMENTS>{siblings}</ELEMENTS></AR-PACKAGE>
<AR-PACKAGE><SHORT-NAME>Conditional</SHORT-NAME><ELEMENTS><SW-SYSCOND/><AR-PACKAGE><SHORT-NAME>Nested</SHORT-NAME></AR-PACKAGE></ELEMENTS></AR-PACKAGE>
<AR-PACKAGE><SHORT-NAME>Variant</SHORT-NAME><ELEMENTS><AR-PACKAGE><SHORT-NAME>Nested</SHORT-NAME><VARIATION-POINT/></AR-PACKAGE></ELEMENTS></AR-PACKAGE>
<AR-PACKAGE><SHORT-NAME>Foreign</SHORT-NAME><ELEMENTS><foreign:wrapper><SHORT-NAME>RetainedAncestor</SHORT-NAME><AR-PACKAGE><SHORT-NAME>Nested</SHORT-NAME></AR-PACKAGE></foreign:wrapper></ELEMENTS></AR-PACKAGE>
</AR-PACKAGES></AUTOSAR>"#)).unwrap();
    let workspace = Workspace::open(vec![source.clone()]).unwrap();
    let view = projection(&workspace);
    let object = |path: &str| {
        view.objects
            .iter()
            .find(|object| object.path == path)
            .unwrap()
    };
    assert!(object("/Safe").writable, "{:?}", object("/Safe"));
    for index in 0..512 {
        let item = object(&format!("/Safe/Item_{index}"));
        assert_eq!(item.short_name, format!("Item_{index}"));
        assert_eq!(item.parent_id, Some(object("/Safe").object_id.clone()));
    }
    // A direct marker on an unnamed ancestor affects its descendants; a
    // descendant variation also keeps the containing package read-only.
    assert!(object("/Conditional").writable);
    assert!(!object("/Conditional/Nested").writable);
    assert!(!object("/Variant").writable);
    assert_eq!(
        object("/Variant").lock.as_ref().unwrap().reason,
        LockReason::UnsupportedVariationPoint
    );
    assert!(!object("/Variant/Nested").writable);
    // Path names on foreign ancestors were retained even though those nodes
    // themselves are outside the native object projection.
    assert!(object("/Foreign/RetainedAncestor/Nested").writable);
    assert!(
        !view
            .objects
            .iter()
            .any(|object| object.short_name == "RetainedAncestor")
    );
    assert_eq!(view.objects.len(), 519);
    assert_eq!(
        fs::read_to_string(source).unwrap().matches("Item_").count(),
        512
    );
}

#[test]
fn catalog_wide_creation_completes_mandatory_container_subtrees() {
    use autosar_config_core::definitions::DefinitionCatalog;
    let catalog = DefinitionCatalog::builtin().unwrap();
    let scratch = Scratch::new();
    let mut checked = 0;
    for definition in catalog
        .definitions()
        .filter(|d| d.writable && d.kind.is_none() && d.definition_id.starts_with('/'))
    {
        // Import only the ancestor chain, so each creation is tested independently,
        // including optional containers which a module creation does not instantiate.
        let mut ancestors = Vec::new();
        let mut parent = definition.definition_id.rsplit_once('/').map(|(id, _)| id);
        while let Some(item) = parent.and_then(|id| catalog.get(id)) {
            ancestors.push(item);
            parent = item.definition_id.rsplit_once('/').map(|(id, _)| id);
        }
        let mut xml = String::new();
        for ancestor in &ancestors {
            let (tag, group) = if ancestor.element_kind == "ECUC-MODULE-DEF" {
                ("ECUC-MODULE-CONFIGURATION-VALUES", "CONTAINERS")
            } else {
                ("ECUC-CONTAINER-VALUE", "SUB-CONTAINERS")
            };
            let name = ancestor.definition_id.rsplit('/').next().unwrap();
            xml = format!(
                "<{tag}><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"{}\">{}</DEFINITION-REF><{group}>{xml}</{group}></{tag}>",
                ancestor.element_kind, ancestor.definition_id
            );
        }
        let file = scratch.0.join("catalog.arxml");
        fs::write(&file, crate::support::definition_sources::document(&xml).replace("<AUTOSAR xmlns=\"http://autosar.org/schema/r4.0\">", "<AUTOSAR xmlns=\"http://autosar.org/schema/r4.0\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:schemaLocation=\"http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd\">")).unwrap();
        let mut workspace = Workspace::open(vec![file.clone()]).unwrap();
        let view = projection(&workspace);
        let parent = view
            .objects
            .iter()
            .find(|o| {
                if let Some(ancestor) = ancestors.first() {
                    o.definition_id.as_deref() == Some(&ancestor.definition_id)
                } else {
                    o.kind == "AR-PACKAGE"
                }
            })
            .unwrap();
        let path = format!("{}/New", parent.path);
        let changes = batch(
            &workspace,
            vec![ConfigurationChange::CreateInstance {
                change_id: "create".into(),
                parent: ObjectRef::Existing {
                    object_id: parent.object_id.clone(),
                },
                source_id: parent.source_id.clone(),
                definition_id: definition.definition_id.clone(),
                short_name: "New".into(),
            }],
        );
        if definition
            .definition_id
            .split('/')
            .any(|part| part.ends_with("PublishedInformation"))
        {
            assert!(
                !view
                    .definition_templates
                    .contains_key(&definition.definition_id)
            );
            assert!(
                workspace.prepare_change(&changes).is_err(),
                "{}",
                definition.definition_id
            );
            continue;
        }
        assert!(
            parent.writable,
            "{}: {:?}, {:?}",
            definition.definition_id, parent, view.diagnostics
        );
        let preview = workspace
            .prepare_change(&changes)
            .unwrap_or_else(|e| panic!("{}: {e}", definition.definition_id));
        let outcome = workspace
            .apply_change(&changes, &preview.change_revision)
            .unwrap();
        let view = outcome.projection;
        for object in view
            .objects
            .iter()
            .filter(|o| o.path == path || o.path.starts_with(&format!("{path}/")))
        {
            let owner_definition = catalog
                .get(object.definition_id.as_deref().unwrap())
                .unwrap();
            for child in catalog
                .children(&owner_definition.definition_id)
                .into_iter()
                .filter(|d| d.writable && d.kind.is_none())
            {
                if child.definition_id.ends_with("PublishedInformation") {
                    assert!(!view.definition_templates.contains_key(&child.definition_id));
                    continue;
                }
                let count = view
                    .objects
                    .iter()
                    .filter(|o| {
                        o.parent_id.as_deref() == Some(&object.object_id)
                            && o.definition_id.as_deref() == Some(&child.definition_id)
                    })
                    .count();
                assert!(
                    count >= child.lower_multiplicity as usize,
                    "{} missing {}",
                    object.path,
                    child.definition_id
                );
            }
            for field in view.fields.iter().filter(|f| {
                f.object_id == object.object_id
                    && f.definition.lower_multiplicity > 0
                    && f.definition.default_value.is_some()
            }) {
                assert_eq!(
                    field.current,
                    ValueState::Explicit {
                        value: field.definition.default_value.clone().unwrap()
                    },
                    "{}",
                    field.definition.definition_id
                );
            }
        }
        if definition.definition_id == "/AUTOSAR/EcucDefs/CanTp" {
            let channel = view
                .objects
                .iter()
                .find(|o| o.path == format!("{path}/CanTpConfig/CanTpChannel"))
                .expect("CanTp mandatory grandchild");
            assert_eq!(
                channel.definition_id.as_deref(),
                Some("/AUTOSAR/EcucDefs/CanTp/CanTpConfig/CanTpChannel")
            );
        }
        checked += 1;
    }
    assert!(
        checked > 100,
        "catalog traversal unexpectedly narrowed: {checked}"
    );
}

#[test]
fn incomplete_creation_save_reopen_repair_and_plan_recovery() {
    let scratch = Scratch::new();
    let directory = scratch.0.join("Incomplete");
    let mut workspace = signals(&directory, "Incomplete");
    let initialization = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&initialization)
        .unwrap();
    let view = projection(&workspace);
    let parent = view
        .objects
        .iter()
        .find(|o| {
            o.definition_id.as_deref()
                == Some("/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection")
        })
        .unwrap();
    let changes = batch(
        &workspace,
        vec![ConfigurationChange::CreateInstance {
            change_id: "create".into(),
            parent: ObjectRef::Existing {
                object_id: parent.object_id.clone(),
            },
            source_id: parent.source_id.clone(),
            definition_id: format!("{}/Pdu", parent.definition_id.as_ref().unwrap()),
            short_name: "IncompletePdu".into(),
        }],
    );
    let preview = workspace.prepare_change(&changes).unwrap();
    let result = workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    let id = &result.created_ids[0].object_id;
    let issue = result
        .projection
        .diagnostics
        .iter()
        .find(|d| d.code == "MULTIPLICITY_LOWER" && d.object_id.as_ref() == Some(id))
        .unwrap();
    assert!(matches!(
        issue.severity,
        autosar_config_core::model::Severity::Error
    ));
    assert_eq!(
        issue.message.to_string(),
        format!(
            "{}/IncompletePdu is missing required PduLength entries (at least 1, currently 0)",
            parent.path
        )
    );
    assert!(
        issue
            .witness
            .as_ref()
            .unwrap()
            .constraint
            .to_string()
            .contains("PduLength")
    );
    let preview = workspace.preview_save().unwrap();
    workspace.save_previewed(&preview.revision).unwrap();
    let mut reopened =
        Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
    let view = projection(&reopened);
    let issue = view
        .diagnostics
        .iter()
        .find(|d| d.code == "MULTIPLICITY_LOWER" && d.path == issue.path)
        .unwrap();
    assert!(issue.object_id.is_some());
    for errors in [
        reopened.integration_plan().err().unwrap(),
        reopened.saved_integration_plan().err().unwrap(),
    ] {
        assert!(
            errors
                .iter()
                .any(|d| d.code == "MULTIPLICITY_LOWER" && d.object == issue.path),
            "{errors:?}"
        );
    }
    let field = view
        .fields
        .iter()
        .find(|f| {
            Some(&f.object_id) == issue.object_id.as_ref()
                && f.definition.definition_id.ends_with("/PduLength")
        })
        .unwrap();
    let bad = batch(&reopened, vec![value_change(field, "bad", "-1")]);
    assert!(reopened.prepare_change(&bad).is_err());
    let changes = batch(&reopened, vec![value_change(field, "repair", "4")]);
    let preview = reopened.prepare_change(&changes).unwrap();
    let result = reopened
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    assert!(
        !result
            .projection
            .diagnostics
            .iter()
            .any(|d| d.code == "MULTIPLICITY_LOWER" && d.path == issue.path)
    );
    reopened.save().unwrap();
    let plan = reopened.saved_integration_plan().unwrap();
    let output = scratch.0.join("Generated");
    autosar_config_core::prepared::prepare_ecu_project_for_workspace(
        &reopened,
        &plan,
        tooling::native_target(),
        false,
    )
    .unwrap()
    .generate(&output)
    .unwrap();
    assert!(output.join("CMakeLists.txt").is_file());
}

#[test]
fn accepted_extension_creation_recurses_and_writes_repeated_defaults() {
    use sha2::{Digest, Sha256};
    let scratch = Scratch::new();
    let path = author_extension(&scratch.0.join("extension_catalog"));
    let source = path.parent().unwrap().join("custom.arxml");
    let text = fs::read_to_string(&source).unwrap()
        .replace("<SHORT-NAME>Config</SHORT-NAME><LOWER-MULTIPLICITY>0</LOWER-MULTIPLICITY>", "<SHORT-NAME>Config</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY>")
        .replace("<SHORT-NAME>Counter</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY>", "<SHORT-NAME>Counter</SHORT-NAME><LOWER-MULTIPLICITY>2</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>2</UPPER-MULTIPLICITY><DEFAULT-VALUE>42</DEFAULT-VALUE>")
        .replace("</PARAMETERS></ECUC-PARAM-CONF-CONTAINER-DEF>", "</PARAMETERS><SUB-CONTAINERS><ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>Nested</SHORT-NAME><LOWER-MULTIPLICITY>2</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>2</UPPER-MULTIPLICITY></ECUC-PARAM-CONF-CONTAINER-DEF><ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>Nested_1</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY></ECUC-PARAM-CONF-CONTAINER-DEF></SUB-CONTAINERS></ECUC-PARAM-CONF-CONTAINER-DEF>");
    fs::write(&source, &text).unwrap();
    let mut inventory: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    inventory["files"][0]["sha256"] = hex::encode(Sha256::digest(text.as_bytes())).into();
    fs::write(&path, serde_json::to_vec(&inventory).unwrap()).unwrap();
    let mut workspace = signals(&scratch.0.join("Extension"), "Extension");
    workspace
        .accept_definition_catalog(&path, &scratch.0.join("cache"))
        .unwrap();
    let view = projection(&workspace);
    let parent = view
        .objects
        .iter()
        .find(|o| o.kind == "AR-PACKAGE")
        .unwrap();
    let changes = batch(
        &workspace,
        vec![ConfigurationChange::CreateInstance {
            change_id: "create".into(),
            parent: ObjectRef::Existing {
                object_id: parent.object_id.clone(),
            },
            source_id: parent.source_id.clone(),
            definition_id: "/Vendor/Custom".into(),
            short_name: "Custom".into(),
        }],
    );
    let preview = workspace.prepare_change(&changes).unwrap();
    assert!(
        preview
            .impacts
            .iter()
            .any(|i| serde_json::to_string(i).unwrap().contains("Nested_2"))
    );
    let result = workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    let config = result
        .projection
        .objects
        .iter()
        .find(|o| o.definition_id.as_deref() == Some("/Vendor/Custom/Config"))
        .unwrap();
    let names: Vec<_> = result
        .projection
        .objects
        .iter()
        .filter(|o| o.parent_id.as_ref() == Some(&config.object_id))
        .map(|o| o.short_name.as_str())
        .collect();
    assert_eq!(names, ["Nested", "Nested_2", "Nested_1"]);
    let counters: Vec<_> = result
        .projection
        .fields
        .iter()
        .filter(|f| {
            f.object_id == config.object_id && f.definition.definition_id.ends_with("/Counter")
        })
        .collect();
    assert_eq!(counters.len(), 2);
    for field in counters {
        assert_eq!(
            field.current,
            ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "42".into()
                }
            }
        );
    }
    assert!(
        !result
            .projection
            .diagnostics
            .iter()
            .any(|d| d.code == "MULTIPLICITY_LOWER"
                && d.path.as_ref().is_some_and(|p| p.contains("/Custom")))
    );

    let module = result
        .projection
        .objects
        .iter()
        .find(|o| o.definition_id.as_deref() == Some("/Vendor/Custom"))
        .unwrap();
    let mut edits = vec![
        ConfigurationChange::RemoveInstance {
            change_id: "remove".into(),
            object: ObjectRef::Existing {
                object_id: config.object_id.clone(),
            },
            expected_short_name: config.short_name.clone(),
        },
        ConfigurationChange::CreateInstance {
            change_id: "replacement".into(),
            parent: ObjectRef::Existing {
                object_id: module.object_id.clone(),
            },
            source_id: module.source_id.clone(),
            definition_id: "/Vendor/Custom/Config".into(),
            short_name: "Replacement".into(),
        },
    ];
    for (entry, value) in [("first", "42"), ("second", "43")] {
        edits.push(ConfigurationChange::SetValue {
            change_id: entry.into(),
            field: FieldRef::New {
                object: ObjectRef::Created {
                    change_id: "replacement".into(),
                },
                definition_id: "/Vendor/Custom/Config/Counter".into(),
                entry_key: entry.into(),
            },
            expected: ValueState::Absent,
            value: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: value.into(),
                },
            },
        });
    }
    let changes = batch(&workspace, edits);
    let preview = workspace.prepare_change(&changes).unwrap();
    let result = workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    assert_eq!(result.created_fields.len(), 2);
    let values: Vec<_> = result
        .projection
        .fields
        .iter()
        .filter(|f| f.definition.definition_id == "/Vendor/Custom/Config/Counter")
        .map(|f| match &f.current {
            ValueState::Explicit { value } => value.lexeme.as_str(),
            _ => panic!("seeded default missing"),
        })
        .collect();
    assert_eq!(values, ["42", "43"]);
    let config = result
        .projection
        .objects
        .iter()
        .find(|o| o.definition_id.as_deref() == Some("/Vendor/Custom/Config"))
        .unwrap();
    let changes = batch(
        &workspace,
        vec![
            ConfigurationChange::RemoveInstance {
                change_id: "remove".into(),
                object: ObjectRef::Existing {
                    object_id: config.object_id.clone(),
                },
                expected_short_name: config.short_name.clone(),
            },
            ConfigurationChange::CreateInstance {
                change_id: "replacement".into(),
                parent: ObjectRef::Existing {
                    object_id: module.object_id.clone(),
                },
                source_id: module.source_id.clone(),
                definition_id: "/Vendor/Custom/Config".into(),
                short_name: "Cleared".into(),
            },
            ConfigurationChange::SetValue {
                change_id: "clear".into(),
                field: FieldRef::New {
                    object: ObjectRef::Created {
                        change_id: "replacement".into(),
                    },
                    definition_id: "/Vendor/Custom/Config/Counter".into(),
                    entry_key: "clear".into(),
                },
                expected: ValueState::Absent,
                value: ValueState::Absent,
            },
        ],
    );
    let preview = workspace.prepare_change(&changes).unwrap();
    let result = workspace
        .apply_change(&changes, &preview.change_revision)
        .unwrap();
    assert!(result.created_fields.is_empty());
    let issue = result
        .projection
        .diagnostics
        .iter()
        .find(|d| {
            d.code == "MULTIPLICITY_LOWER"
                && d.path.as_ref().is_some_and(|p| p.ends_with("/Cleared"))
        })
        .unwrap();
    assert!(
        issue
            .message
            .to_string()
            .contains("at least 2, currently 1")
    );
}

#[test]
fn creation_rejects_module_and_container_upper_bounds_atomically() {
    let scratch = Scratch::new();
    let mut workspace = signals(&scratch.0.join("Upper"), "Upper");
    let view = projection(&workspace);
    let module = view
        .objects
        .iter()
        .find(|o| o.definition_id.as_deref() == Some("/AUTOSAR/EcucDefs/CanIf"))
        .unwrap();
    let container = view
        .objects
        .iter()
        .find(|o| o.definition_id.as_deref() == Some("/AUTOSAR/EcucDefs/CanIf/CanIfPublicCfg"))
        .unwrap();
    for (item, code) in [(module, "MODULE_MULTIPLICITY"), (container, "MULTIPLICITY")] {
        let parent = view
            .objects
            .iter()
            .find(|o| Some(&o.object_id) == item.parent_id.as_ref())
            .unwrap();
        let changes = batch(
            &workspace,
            vec![ConfigurationChange::CreateInstance {
                change_id: "duplicate".into(),
                parent: ObjectRef::Existing {
                    object_id: parent.object_id.clone(),
                },
                source_id: parent.source_id.clone(),
                definition_id: item.definition_id.clone().unwrap(),
                short_name: "Duplicate".into(),
            }],
        );
        let before = workspace.input_fingerprint().unwrap();
        let error = workspace.prepare_change(&changes).unwrap_err();
        assert!(error.to_string().contains(code), "{error}");
        assert!(error.to_string().contains(&parent.path), "{error}");
        if code == "MULTIPLICITY" {
            // The message names the child definition, its multiplicity and the actual count.
            assert!(
                error
                    .to_string()
                    .contains("too many CanIfPublicCfg entries (allowed 1..1, currently 2)"),
                "{error}"
            );
        }
        assert_eq!(workspace.input_fingerprint().unwrap(), before);
        assert_eq!(
            serde_json::to_value(projection(&workspace)).unwrap(),
            serde_json::to_value(&view).unwrap()
        );
    }
    workspace.save().unwrap();
}

#[test]
fn integration_patch_refusals_preserve_source_and_workspace_bytes() {
    use autosar_config_core::integration::IntegrationEdit;
    const NS: &str = "http://autosar.org/schema/r4.0";
    for (case, message) in [
        ("leading_comment", "value_not_simple_text"),
        ("trailing_comment", "value_has_mixed_content"),
    ] {
        let scratch = Scratch::new();
        let directory = scratch.0.join("Refusal");
        let workspace = signals(&directory, "Refusal");
        let channel = workspace.inspect_integration().description.unwrap().signals[0].clone();
        let target = &channel.trigger;
        let mut changed = false;
        for source in projection(&workspace).sources {
            let mut text = fs::read_to_string(&source.path).unwrap();
            let document = roxmltree::Document::parse(&text).unwrap();
            let node = document.descendants().find(|node| {
                node.is_element()
                    && named_xml_path(*node) == *target
                    && node
                        .children()
                        .any(|child| child.has_tag_name((NS, "SHORT-NAME")))
            });
            let Some(node) = node else {
                continue;
            };
            let identifier = node
                .children()
                .find(|child| child.has_tag_name((NS, "IDENTIFIER")))
                .unwrap();
            let range = identifier.range();
            let replacement = if case == "leading_comment" {
                format!(
                    "<IDENTIFIER><!-- retained -->{}</IDENTIFIER>",
                    channel.can_id
                )
            } else {
                format!(
                    "<IDENTIFIER>{}<!-- retained --></IDENTIFIER>",
                    channel.can_id
                )
            };
            text.replace_range(range, &replacement);
            fs::write(&source.path, text).unwrap();
            changed = true;
            break;
        }
        assert!(changed, "{case}: target {target}");
        let mut workspace =
            Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
        assert!(
            workspace.inspect_integration().diagnostics.is_empty(),
            "{case}: {:?}",
            workspace.inspect_integration().diagnostics
        );
        let before = workspace.preview_integration_save().unwrap();
        let fingerprint = workspace.input_fingerprint().unwrap();
        let projection_before = serde_json::to_value(projection(&workspace)).unwrap();
        let bytes: Vec<_> = before
            .files
            .iter()
            .map(|file| (file.path.clone(), fs::read(&file.path).unwrap()))
            .collect();
        let issues = workspace
            .edit_integration(IntegrationEdit {
                can_ids: [(channel.port.clone(), (channel.can_id + 1) % 0x800)].into(),
                application_period_ms: None,
                ..IntegrationEdit::default()
            })
            .unwrap_err();
        assert_eq!(issues.len(), 1, "{case}: {issues:?}");
        let issue = &issues[0];
        assert_eq!(issue.code, "EDIT_UNSAFE", "{case}");
        assert_eq!(issue.object.as_deref(), Some(target.as_str()), "{case}");
        assert_eq!(issue.file.as_deref(), Some("extract.arxml"), "{case}");
        assert_eq!(
            serde_json::to_value(&issue.message).unwrap()["key"],
            format!("backend.arxml.persistence.{message}"),
            "{case}"
        );
        assert_eq!(
            workspace.input_fingerprint().unwrap(),
            fingerprint,
            "{case}"
        );
        assert_eq!(
            serde_json::to_value(projection(&workspace)).unwrap(),
            projection_before,
            "{case}"
        );
        assert_eq!(
            serde_json::to_value(workspace.preview_integration_save().unwrap()).unwrap(),
            serde_json::to_value(before).unwrap(),
            "{case}"
        );
        for (path, original) in bytes {
            assert_eq!(fs::read(path).unwrap(), original, "{case}");
        }
    }
}

fn named_xml_path(node: roxmltree::Node<'_, '_>) -> String {
    let mut names: Vec<_> = node
        .ancestors()
        .filter_map(|ancestor| {
            ancestor
                .children()
                .find(|child| child.has_tag_name(("http://autosar.org/schema/r4.0", "SHORT-NAME")))
                .and_then(|child| child.text())
        })
        .collect();
    names.reverse();
    format!("/{}", names.join("/"))
}

#[test]
fn integration_plan_refuses_missing_and_duplicate_patch_inputs_before_editing() {
    use autosar_config_core::integration::IntegrationEdit;
    for case in ["missing_child", "missing_parameter", "duplicate_parameter"] {
        let scratch = Scratch::new();
        let directory = scratch.0.join("Invalid");
        let workspace = signals(&directory, "Invalid");
        let channel = workspace.inspect_integration().description.unwrap().signals[0].clone();
        let (file, target) = if case == "missing_child" {
            ("extract.arxml", &channel.trigger)
        } else {
            ("ecuc.arxml", &channel.can_if_pdu)
        };
        let source = projection(&workspace)
            .sources
            .into_iter()
            .find(|source| source.path.ends_with(file))
            .unwrap();
        let mut text = fs::read_to_string(&source.path).unwrap();
        let document = roxmltree::Document::parse(&text).unwrap();
        let owner = document
            .descendants()
            .find(|node| {
                node.is_element()
                    && named_xml_path(*node) == *target
                    && node
                        .children()
                        .any(|child| child.tag_name().name() == "SHORT-NAME")
            })
            .unwrap();
        let input = if case == "missing_child" {
            owner
                .children()
                .find(|child| child.tag_name().name() == "IDENTIFIER")
                .unwrap()
        } else {
            let parameter = if channel.receive {
                "CanIfRxPduCanId"
            } else {
                "CanIfTxPduCanId"
            };
            owner
                .descendants()
                .find(|node| {
                    node.tag_name().name() == "ECUC-NUMERICAL-PARAM-VALUE"
                        && node.children().any(|child| {
                            child.tag_name().name() == "DEFINITION-REF"
                                && child
                                    .text()
                                    .is_some_and(|text| text.ends_with(&format!("/{parameter}")))
                        })
                })
                .unwrap()
        };
        let range = input.range();
        let replacement = if case == "duplicate_parameter" {
            text[range.clone()].repeat(2)
        } else {
            String::new()
        };
        text.replace_range(range, &replacement);
        fs::write(&source.path, &text).unwrap();
        let mut workspace =
            Workspace::open_project_manifest(&directory, &scratch.0.join("cache")).unwrap();
        let before = serde_json::to_value(projection(&workspace)).unwrap();
        let fingerprint = workspace.input_fingerprint().unwrap();
        let issues = workspace
            .edit_integration(IntegrationEdit {
                can_ids: [(channel.port.clone(), channel.can_id + 1)].into(),
                application_period_ms: None,
                ..IntegrationEdit::default()
            })
            .unwrap_err();
        let (code, key) = match case {
            "missing_child" => (
                "CAN_ID_CONFLICT",
                "backend.integration.communication.classical_can_identifier_or_format_invalid",
            ),
            "missing_parameter" => (
                "CAN_ID_CONFLICT",
                "backend.integration.communication.canif_identifier_or_addressing_type_mismatch",
            ),
            _ => (
                "MULTIPLICITY",
                "backend.definitions.validation.invalid_entry_cardinality",
            ),
        };
        assert!(
            issues.iter().any(|issue| issue.code == code
                && issue.file.as_deref() == Some(file)
                && issue.object.as_deref() == Some(target.as_str())
                && serde_json::to_value(&issue.message).unwrap()["key"] == key),
            "{case}: {issues:?}"
        );
        assert_eq!(
            serde_json::to_value(projection(&workspace)).unwrap(),
            before,
            "{case}"
        );
        assert_eq!(
            workspace.input_fingerprint().unwrap(),
            fingerprint,
            "{case}"
        );
        assert_eq!(fs::read_to_string(&source.path).unwrap(), text, "{case}");
    }
}

#[test]
fn provenance_tracks_explicit_derived_default_and_unconfirmed_fields() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("Origins");
    let w = signals(&dir, "Origins");
    let file = dir.join("ecuc.arxml");
    let xml = fs::read_to_string(&file).unwrap();
    let start = xml.find("OsTaskPriority</DEFINITION-REF>").unwrap();
    let start = start + xml[start..].find("<VALUE>").unwrap() + 7;
    let end = start + xml[start..].find("</VALUE>").unwrap();
    let xml = format!("{}10{}", &xml[..start], &xml[end..]);
    for (gid, expected) in [
        ("", ValueProvenance::UserExplicit),
        (
            "DbcSource",
            ValueProvenance::Derived {
                source_kind: DerivedSourceKind::Dbc,
                source_ref: "bus-1".into(),
            },
        ),
        (
            "LdfSource",
            ValueProvenance::Derived {
                source_kind: DerivedSourceKind::Ldf,
                source_ref: "bus-1".into(),
            },
        ),
    ] {
        let marker = if gid.is_empty() {
            String::new()
        } else {
            format!(
                r#"<ADMIN-DATA><SDGS><SDG GID="{gid}"><SD GID="sourceId">bus-1</SD></SDG></SDGS></ADMIN-DATA>"#
            )
        };
        let name = "<SHORT-NAME>Task_Ecu</SHORT-NAME>";
        fs::write(&file, xml.replace(name, &format!("{name}{marker}"))).unwrap();
        let view = projection(&Workspace::open(vec![file.clone()]).unwrap());
        let field = view
            .fields
            .iter()
            .find(|f| f.definition.definition_id.ends_with("/OsTaskPriority"))
            .unwrap();
        assert_eq!(field.provenance, expected);
        assert!(matches!(&field.current,ValueState::Explicit{value} if value.lexeme=="10"));
    }
    let view = projection(&w);
    assert!(view.fields.iter().any(|f| f.current == ValueState::Absent
        && f.definition.default_value.is_some()
        && f.provenance == ValueProvenance::DefinitionDefault));
    assert!(view.fields.iter().any(|f| f.current == ValueState::Absent
        && f.definition.default_value.is_none()
        && f.provenance == ValueProvenance::Unconfirmed));
}

#[test]
fn readonly_source_keeps_diagnostics_and_rejects_changes_and_fixes() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("External");
    signals(&dir, "External");
    let manifest = dir.join("External.autra");
    let mut json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    for input in json["inputs"].as_array_mut().unwrap() {
        match input["path"].as_str().unwrap() {
            "ecuc.arxml" => {
                input["readonly"] = true.into();
                input["roleHint"] = "external-mcal".into();
            }
            "bsw.arxml" => input["roleHint"] = "vendor-future".into(),
            _ => {
                input.as_object_mut().unwrap().remove("roleHint");
            }
        }
    }
    json["futureSettings"] = serde_json::json!({"policy":[10,"vendor"]});
    let bytes = serde_json::to_vec(&json).unwrap();
    fs::write(&manifest, &bytes).unwrap();
    let original = Workspace::open_project_manifest(&manifest, &scratch.0.join("cache")).unwrap();
    let v = projection(&original);
    let target = v
        .objects
        .iter()
        .find(|o| o.path == "/Application/EchoApplication/Behavior/Periodic10ms")
        .unwrap();
    assert!(target.writable);
    let period = v
        .fields
        .iter()
        .find(|f| {
            f.definition.definition_id == "TIMING-EVENT#PERIOD" && f.object_id == target.object_id
        })
        .unwrap();
    assert!(period.definition.writable && period.linked_edit.is_none());
    assert!(matches!(
        period.provenance,
        ValueProvenance::Derived {
            source_kind: DerivedSourceKind::LinkedGroup,
            ..
        }
    ));
    for change in [
        ConfigurationChange::RenameInstance {
            change_id: "rename".into(),
            object: ObjectRef::Existing {
                object_id: target.object_id.clone(),
            },
            expected_short_name: target.short_name.clone(),
            short_name: "ChangedEvent".into(),
        },
        value_change(period, "linked", "0.02"),
    ] {
        let error = original
            .prepare_change(&batch(&original, vec![change]))
            .unwrap_err();
        let message = serde_json::to_string(&error).unwrap();
        assert!(
            message.contains("backend.arxml.projection.readonly_source")
                && message.contains("ecuc.arxml"),
            "{message}"
        );
        for source in &v.sources {
            assert_eq!(
                fs::read_to_string(&source.path).unwrap(),
                original.source_text(&source.source_id).unwrap()
            );
        }
    }
    let preview = original
        .preview_save_as_project(&scratch.0.join("Copy"))
        .unwrap();
    let copy = original.save_as_project_previewed(&preview).unwrap();
    assert_eq!(
        copy.project_manifest().unwrap().extra["futureSettings"],
        json["futureSettings"]
    );
    for input in &original.project_manifest().unwrap().inputs {
        assert!(copy.project_manifest().unwrap().inputs.contains(input));
    }
    let file = dir.join("ecuc.arxml");
    let xml = fs::read_to_string(&file).unwrap();
    let start = xml.find("OsTaskPriority</DEFINITION-REF>").unwrap();
    let start = start + xml[start..].find("<VALUE>").unwrap() + 7;
    let end = start + xml[start..].find("</VALUE>").unwrap();
    let xml = format!("{}4294967296{}", &xml[..start], &xml[end..]);
    fs::write(&file, &xml).unwrap();
    let mut w = Workspace::open_project_manifest(&manifest, &scratch.0.join("cache")).unwrap();
    let view = projection(&w);
    let source = view
        .sources
        .iter()
        .find(|s| s.path.ends_with("ecuc.arxml"))
        .unwrap();
    assert!(source.readonly);
    assert_eq!(source.role_hint.as_deref(), Some("external-mcal"));
    assert!(
        view.sources
            .iter()
            .any(|s| !s.readonly && s.role_hint.as_deref() == Some("vendor-future"))
    );
    let field = view
        .fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with("/OsTaskPriority"))
        .unwrap();
    let owner = view
        .objects
        .iter()
        .find(|o| o.object_id == field.object_id)
        .unwrap();
    assert!(!owner.writable && !field.definition.writable);
    for lock in [&owner.lock, &field.lock] {
        let lock = lock.as_ref().unwrap();
        assert_eq!(lock.reason, LockReason::ReadOnlySourceFile);
        assert_eq!(lock.editable_hint.as_deref(), Some("ecuc.arxml"));
    }
    let object = ObjectRef::Existing {
        object_id: owner.object_id.clone(),
    };
    let reference = view
        .fields
        .iter()
        .find(|f| {
            matches!(f.reference, Some(ReferenceState::Explicit { .. }))
                && f.lock
                    .as_ref()
                    .is_some_and(|l| l.reason == LockReason::ReadOnlySourceFile)
        })
        .unwrap();
    for change in [
        value_change(field, "set", "10"),
        ConfigurationChange::SetValue {
            change_id: "clear".into(),
            field: FieldRef::Existing {
                field_id: field.field_id.clone(),
            },
            expected: field.current.clone(),
            value: ValueState::Absent,
        },
        ConfigurationChange::SetReference {
            change_id: "ref".into(),
            field: FieldRef::Existing {
                field_id: reference.field_id.clone(),
            },
            expected: reference.reference.clone().unwrap(),
            value: ReferenceState::Absent,
        },
        ConfigurationChange::RenameInstance {
            change_id: "rename".into(),
            object: object.clone(),
            expected_short_name: owner.short_name.clone(),
            short_name: "Renamed".into(),
        },
        ConfigurationChange::RemoveInstance {
            change_id: "remove".into(),
            object: object.clone(),
            expected_short_name: owner.short_name.clone(),
        },
        ConfigurationChange::CreateInstance {
            change_id: "create".into(),
            parent: object,
            source_id: source.source_id.clone(),
            definition_id: "/AUTOSAR/EcucDefs/Os/OsTask/OsTaskTimingProtection".into(),
            short_name: "New".into(),
        },
    ] {
        let changes = batch(&w, vec![change]);
        for error in [
            w.prepare_change(&changes).unwrap_err(),
            w.apply_change(&changes, "forged").unwrap_err(),
        ] {
            let value = serde_json::to_value(error).unwrap();
            let messages = value
                .as_array()
                .map_or(std::slice::from_ref(&value), Vec::as_slice);
            assert!(
                messages
                    .iter()
                    .any(|m| m["key"] == "backend.arxml.projection.readonly_source"
                        && m["params"]["path"] == "ecuc.arxml"),
                "{value}"
            );
        }
    }
    let issue = view
        .diagnostics
        .iter()
        .find(|d| d.code == "VALUE_RANGE" && d.field_id.as_ref() == Some(&field.field_id))
        .unwrap();
    assert!(issue.remediations.is_empty());
    let error = w
        .plan_diagnostic_fixes(&[DiagnosticFixSelection {
            diagnostic_id: issue.diagnostic_id.clone().unwrap(),
            action_id: None,
        }])
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap()["key"],
        "backend.arxml.projection.readonly_source"
    );
    assert_eq!(w.source_text(&source.source_id).unwrap(), xml);
    assert_eq!(fs::read_to_string(&file).unwrap(), xml);
    assert_eq!(fs::read(manifest).unwrap(), bytes);
    assert!(!projection(&w).dirty);
}

#[test]
fn published_information_is_locked_and_invalid_values_are_diagnosed() {
    let scratch = Scratch::new();
    let path = scratch.0.join("published.arxml");
    let id = "/AUTOSAR/EcucDefs/Mcu/McuPublishedInformation/McuResetReasonConf";
    fs::write(&path,format!(r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Cfg</SHORT-NAME><ELEMENTS>
    <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Mcu</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Mcu</DEFINITION-REF><CONTAINERS>
    <ECUC-CONTAINER-VALUE><SHORT-NAME>Info</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Mcu/McuPublishedInformation</DEFINITION-REF><SUB-CONTAINERS>
    <ECUC-CONTAINER-VALUE><SHORT-NAME>Reset</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{id}</DEFINITION-REF><PARAMETER-VALUES>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{id}/McuResetReason</DEFINITION-REF><VALUE>256</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{id}/Unknown</DEFINITION-REF><VALUE>10</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    </PARAMETER-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#)).unwrap();
    let w = Workspace::open(vec![path]).unwrap();
    let view = projection(&w);
    let field = |suffix: &str| {
        view.fields
            .iter()
            .find(|f| f.definition.definition_id.ends_with(suffix))
            .unwrap()
    };
    let published = field("/McuResetReason");
    assert_eq!(
        published.lock.as_ref().unwrap().reason,
        LockReason::PublishedInformation
    );
    assert!(!published.definition.writable);
    for name in ["Mcu", "Info", "Reset"] {
        let o = view.objects.iter().find(|o| o.short_name == name).unwrap();
        if name != "Mcu" {
            assert_eq!(
                o.lock.as_ref().unwrap().reason,
                LockReason::PublishedInformation
            );
            assert!(!o.writable);
        }
        let object = ObjectRef::Existing {
            object_id: o.object_id.clone(),
        };
        for change in [
            ConfigurationChange::RenameInstance {
                change_id: "rename".into(),
                object: object.clone(),
                expected_short_name: name.into(),
                short_name: "Other".into(),
            },
            ConfigurationChange::RemoveInstance {
                change_id: "remove".into(),
                object,
                expected_short_name: name.into(),
            },
        ] {
            let err = w.prepare_change(&batch(&w, vec![change])).unwrap_err();
            assert!(
                serde_json::to_string(&err)
                    .unwrap()
                    .contains("backend.arxml.projection.published_information"),
                "{name}: {err}"
            );
        }
    }
    assert!(view.diagnostics.iter().any(|d| d.code == "VALUE_RANGE"
        && d.field_id.as_ref() == Some(&published.field_id)
        && d.remediations.is_empty()));
    assert_eq!(
        field("/Unknown").lock.as_ref().unwrap().reason,
        LockReason::UnknownDefinition
    );
    assert_eq!(field("/Unknown").provenance, ValueProvenance::Unconfirmed);
}

#[test]
fn legacy_projection_json_defaults_to_unconfirmed_and_unlocked() {
    fn legacy<T: serde::Serialize + serde::de::DeserializeOwned>(item: &T) -> T {
        let mut json = serde_json::to_value(item).unwrap();
        for key in ["lock", "provenance", "roleHint"] {
            json.as_object_mut().unwrap().remove(key);
        }
        serde_json::from_value(json).unwrap()
    }
    let scratch = Scratch::new();
    let view = projection(&signals(&scratch.0.join("Legacy"), "Legacy"));
    let field = legacy(&view.fields[0]);
    assert_eq!(field.provenance, ValueProvenance::Unconfirmed);
    assert!(field.lock.is_none() && legacy(&view.objects[0]).lock.is_none());
    assert!(legacy(&view.sources[0]).role_hint.is_none());
}

#[test]
fn published_adc_and_watchdog_fields_are_locked_even_when_absent() {
    let scratch = Scratch::new();
    let path = scratch.0.join("supplier.arxml");
    for (module, names) in [
        (
            "Adc",
            &[
                "AdcChannelValueSigned",
                "AdcGroupFirstChannelFixed",
                "AdcMaxChannelResolution",
            ][..],
        ),
        ("Wdg", &["WdgTriggerMode"][..]),
    ] {
        let id = format!("/AUTOSAR/EcucDefs/{module}/{module}PublishedInformation");
        fs::write(&path,format!(r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Cfg</SHORT-NAME><ELEMENTS>
        <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>{module}</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/{module}</DEFINITION-REF><CONTAINERS>
        <ECUC-CONTAINER-VALUE><SHORT-NAME>Info</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{id}</DEFINITION-REF></ECUC-CONTAINER-VALUE>
        </CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#)).unwrap();
        let view = projection(&Workspace::open(vec![path.clone()]).unwrap());
        let owner = view
            .objects
            .iter()
            .find(|o| o.short_name == "Info")
            .unwrap();
        assert!(!owner.writable);
        assert_eq!(
            owner.lock.as_ref().unwrap().reason,
            LockReason::PublishedInformation
        );
        for name in names {
            let field = view
                .fields
                .iter()
                .find(|f| f.definition.definition_id == format!("{id}/{name}"))
                .unwrap();
            assert!(!field.definition.writable);
            assert_eq!(
                field.lock.as_ref().unwrap().reason,
                LockReason::PublishedInformation
            );
        }
    }
}

#[test]
fn extension_classifies_published_conditional_and_unsafe_fields() {
    let scratch = Scratch::new();
    let path = scratch.0.join("vendor.arxml");
    let catalog = write_extension(&scratch.0.join("extension"), |xml| {
        let class = "<CONFIG-CLASS>PUBLISHED-INFORMATION</CONFIG-CLASS>";
        xml.replace("<SHORT-NAME>Ratio</SHORT-NAME>","<SHORT-NAME>Ratio</SHORT-NAME><LOWER-MULTIPLICITY-CONDITION/>")
           .replace("</CONTAINERS>",&format!(r#"
            <ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>PublishedByClass</SHORT-NAME><MULTIPLICITY-CONFIG-CLASSES>{class}</MULTIPLICITY-CONFIG-CLASSES></ECUC-PARAM-CONF-CONTAINER-DEF>
            <ECUC-PARAM-CONF-CONTAINER-DEF><SHORT-NAME>PublishedByChildren</SHORT-NAME><PARAMETERS><ECUC-INTEGER-PARAM-DEF><SHORT-NAME>Number</SHORT-NAME><VALUE-CONFIG-CLASSES>{class}</VALUE-CONFIG-CLASSES></ECUC-INTEGER-PARAM-DEF></PARAMETERS></ECUC-PARAM-CONF-CONTAINER-DEF>
            </CONTAINERS>"#))
    });
    fs::write(&path,r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Cfg</SHORT-NAME><ELEMENTS>
    <ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Custom</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/Vendor/Custom</DEFINITION-REF><CONTAINERS>
    <ECUC-CONTAINER-VALUE><SHORT-NAME>Config</SHORT-NAME><ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">can</SD></SDG></SDGS></ADMIN-DATA><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/Vendor/Custom/Config</DEFINITION-REF><PARAMETER-VALUES>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/Vendor/Custom/Config/Counter</DEFINITION-REF><VALUE>1<UNKNOWN/>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/Vendor/Custom/Config/Unknown</DEFINITION-REF><VALUE>10</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
    </PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE><SHORT-NAME>ByClass</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/Vendor/Custom/PublishedByClass</DEFINITION-REF></ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE><SHORT-NAME>ByChildren</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/Vendor/Custom/PublishedByChildren</DEFINITION-REF></ECUC-CONTAINER-VALUE>
    </CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#).unwrap();
    let mut w = Workspace::open(vec![path]).unwrap();
    w.accept_definition_catalog(&catalog, &scratch.0.join("cache"))
        .unwrap();
    let view = projection(&w);
    for name in ["ByClass", "ByChildren"] {
        let object = view.objects.iter().find(|o| o.short_name == name).unwrap();
        assert_eq!(
            object.lock.as_ref().unwrap().reason,
            LockReason::PublishedInformation
        );
    }
    for (name, reason) in [
        ("/Counter", LockReason::UnsafeXmlContext),
        ("/Ratio", LockReason::UnsupportedVariationPoint),
        ("/Unknown", LockReason::UnknownDefinition),
    ] {
        let field = view
            .fields
            .iter()
            .find(|f| f.definition.definition_id.ends_with(name))
            .unwrap();
        assert_eq!(field.lock.as_ref().unwrap().reason, reason);
        assert_eq!(field.provenance, ValueProvenance::Unconfirmed);
    }
}
