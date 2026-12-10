# Mainline integration plan

`build_plan_native` is the all-or-nothing constructor for the mainline
`singlecore-ecu-v1` profile. It receives original `InputSource` bytes and the
product's built-in `DefinitionCatalog`; official XSD/MOD archives are not
inputs. The result has private fields, no unchecked constructor, no mutable
accessor and no `Deserialize` implementation. Consumers borrow `description()`
and `sources()`.

`Workspace::integration_plan` uses the same constructor for the current
in-memory inputs. It rejects external edits to saved sources and derives
portable file identities below their common input root. The plan's raw-byte
identities include unsaved edits. Saving those edits and generating an ECU are
separate operations.

The preflight `InputInspection` runs the built-in structural and definition rules and checks typed references.
Before generation, the final constructor also checks the selected
component/type/service relationships, communication and
canonical PDU links, task/alarm scheduling, routing, explicit target configuration
policies, and unique symbols/handles. Original bytes remain the authority for
roundtrip edits; the semantic graph is never serialized back into XML.

The graph uses full AUTOSAR paths. A source may contain retained unrelated
objects, including duplicate short names at distinct paths. Generated handles
are allocated deterministically in their domains. Configured CanIf/PduR IDs keep
their direction/API namespaces; equal Rx and Tx numbers do not merge objects.
Physical CAN identifiers must remain unique in the selected network.

The producer symbol inventory (`catalog.rs`) is derived for each plan from the
selected Com and mode contracts; immutable BSW bytes and their identities come
from assets discovered and embedded by `core-assets` at build time. Product
parsing does not read fixture expectations or call the inventory materializer.

BSW declarations and definitions are mapped to their source files. Plan
validation checks the input relationships; linking the ECU, SC1 and ARTI
behavior, C quality and independent engineering handoff require separate
checks.

The plan's `runtimeSources` lists trusted BSW and host runtime asset paths
and SHA-256 digests.

## Modules

Integration uses `inspect/` for ARXML graph parsing and immutable plan building,
`emit/` for C99, ARXML, and package generation, `editor/` for signal and
connection editing, and `testbench/` for interactive virtual ECU sessions.

| Module | Responsibility |
| --- | --- |
| `inspect/plan.rs` | `build_plan_native`, the validated plan and its `PlanDescription` |
| `inspect/graph.rs`, `inspect/configuration.rs`, `inspect/native_configuration.rs` | Path graph of the inputs, ECUC values and descriptor-only physical parameters |
| `inspect/component.rs`, `inspect/composition.rs`, `inspect/composition/` | Component contracts, BSW targets, Dcm services, ports, connections, and symbol validation for the flat composition |
| `inspect/signals.rs`, `inspect/com.rs`, `inspect/routing.rs`, `inspect/can_runtime.rs` | Port-to-signal mapping, COM groups and timebases, PduR/CanTp routes, CAN types and polling |
| `inspect/diagnostic.rs`, `inspect/mode.rs`, `inspect/schedule.rs` | Dcm/CanTp contracts, ComM/BswM mode users, OS events and scheduled entities |
| `inspect/catalog.rs`, `inspect/os_service.rs` | Selected BSW symbol catalog, runtime source identities, and OS counter service binding |
| `emit/rte.rs`, `emit/c_layout.rs`, `emit/memmap.rs` | RTE producers, deterministic C99 layout helpers, and MemMap section tables |
| `emit/ecu_config.rs`, `emit/ecu_config/` | ECU headers, communication and diagnostic configuration, mode tables, and lifecycle generation |
| `emit/artifacts.rs`, `emit/arti.rs` | Implementation and ARTI descriptions |
| `emit/outputs.rs` | ECU output registry: one producer per path, single rendering of reserved runtime templates |
| `emit/ecu.rs`, `emit/handoff.rs` | Delivered ECU project assembly, native build and verification of the sealed project |
| `emit/contracts.rs` | Component contract kit for application compilation |
| `editor/` (`edits.rs`, `connections.rs`, `signal.rs`) | Integration panel inspection, signal settings, and connection edits |
| `testbench.rs`, `testbench/` | Frame catalog and codecs, ISO-TP and UDS, HostBatchV2 protocol, and virtual ECU session lifecycle |

`PlanDiagnostic` distinguishes input errors, unsupported target choices, missing
external dependencies and tool/source-inventory errors. It carries the logical
file, complete object path, cause and remedy when applicable. Rejection produces
no plan and writes no engineering output.

The component contract consumer is `plan.component_contract_files()`. It returns a
read-only deterministic file collection containing the mainline
`Platform_Types.h`/`Std_Types.h`, shared RTE types/statuses, the component
headers, provenance and integrity records.
Use `contracts.preview(output)` and then
`contracts.generate_previewed(output, &preview.revision)` to install exactly
the reviewed bytes with the existing generator's output protection and backup.
The contract contains declarations only. Application compilation checks these
interfaces; ECU/RTE linking and runtime behavior are verified separately.

## RTE shared contract and generation

`rte_types` owns standard RTE/SchM statuses and accepted input type declarations.
`rte_configuration` resolves source generator policy and configuration revisions.
`rte_memory` provides the same receiver allocation table to `rte` and the BSWMD
emitter; `memmap` owns the RTE/configuration section table and SWC mappings.
`contracts` renders the same public headers for the contract kit and ECU project,
including communication widths from `can_runtime`. Neither phase reparses inputs
or patches rendered text. Application entry definitions remain in caller-owned
slots; generated SWC headers use their own MemMap and RTE buffers use RTE scopes.

Concrete APIs follow `Rte_Read/Write/Call_<component type>_<extension>`; application
short names map to those functions. See [the profile](../../../docs/standards/multi-component-profile.md)
for required ECUC input, the strict-unconnected option and source revision metadata.
