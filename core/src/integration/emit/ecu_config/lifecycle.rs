use super::super::outputs::ECU;
use super::super::{
    PlanDescription, PlanDiagnostic, ValidatedIntegrationPlan, artifacts, c_layout, can_runtime,
    com, composition, handoff, memmap, mode_binding, outputs,
};
use super::configuration_data::RuntimeConfigSource;
use super::failure;
use crate::integration::INTEGRATION_FORMAT;
use crate::target::BuildTarget;

fn render_stack_lifecycle_variant(
    description: &PlanDescription,
    com: &com::ComRuntimeContract,
    testing: bool,
) -> Result<String, Vec<PlanDiagnostic>> {
    let transport = &description.diagnostic_transport;
    let mode = description.ecu_mode()?;
    let cdd = mode
        .channels
        .iter()
        .any(|channel| !channel.can_bus && !channel.lin_bus);
    let mut config = String::new();
    // Eight initialization stages; a test build can fail before each one, and
    // retirement undoes only the stages that began, newest first.
    let stage = |number: u8| {
        let mut text = String::new();
        if testing {
            text.push_str(&format!(
                r#"    if (Ecu_TargetTestFailStage({number}u) != 0)
    {{
        return E_NOT_OK;
    }}
"#
            ));
        }
        text.push_str(&format!("    *reached = {number}u;\n"));
        text
    };
    let entry = if description.persistence.is_some() {
        "Ecu_StackPrepare"
    } else {
        "Ecu_StackBootstrap"
    };
    config.push_str(&format!(
        "RTE_Ecu_SEC_CODE Std_ReturnType {entry}(uint8 *reached)\n{{\n"
    ));
    config.push_str(
        r#"    if ((reached == NULL_PTR) || (Ecu_TargetCheckLifecycleContext(TRUE) != E_OK))
    {
        return E_NOT_OK;
    }
    *reached = 0u;
"#,
    );
    config.push_str(&stage(1));
    config.push_str(
        r#"    SchM_Init(&Ecu_SchMConfig);
    SchM_Start();
    if (Ecu_SchMReady() == FALSE)
    {
        return E_NOT_OK;
    }
"#,
    );
    config.push_str(&stage(2));
    config.push_str(
        r#"    Det_Init(&det_config);
    Det_Start();
"#,
    );
    if description.ecum.is_some() {
        config.push_str("    EcuM_Init();\n");
    }
    if description.persistence.is_some() {
        config.push_str(
            r#"    SchM_StartTiming();
    return Ecu_SchMTimingActive() ? E_OK : E_NOT_OK;
}
RTE_Ecu_SEC_CODE Std_ReturnType Ecu_StackBootstrap(uint8 *reached)
{
    if ((reached == NULL_PTR) || (*reached != 2u) || (Ecu_TargetCheckLifecycleContext(TRUE) != E_OK) ||
        (Ecu_TargetIsOwner() == 0))
    {
        return E_NOT_OK;
    }
    EcuM_StartupTwo();
"#,
        );
    } else if description.ecum.is_some() {
        config.push_str("    EcuM_StartupTwo();\n");
    }
    config.push_str(&stage(3));
    config.push_str("    Can_Init(Ecu_Policy.can_config);\n");
    if description.cantrcv.is_some() {
        config.push_str("    CanTrcv_Init(&CanTrcv_Config);\n");
    }
    if description.watchdog.wdg.is_some() {
        config.push_str("    Wdg_Init(&Wdg_Config);\n");
    }
    if description.adc.is_some() {
        config.push_str("    Adc_Init(&Adc_Config);\n");
    }
    if description.pwm.is_some() {
        config.push_str("    Pwm_Init(&Pwm_Config);\n");
    }
    if description.iohwab.is_some() {
        config.push_str("    IoHwAb_Init(&IoHwAb_Config);\n");
    }
    if description.lin.lin.is_some() {
        config.push_str("    Lin_Init(&Lin_Config);\n");
    }
    if description.lin.lin_trcv.is_some() {
        config.push_str("    LinTrcv_Init(&LinTrcv_Config);\n");
    }
    if description.gpt.is_some() {
        config.push_str("    Gpt_Init(&Gpt_Config);\n");
        for counter in &description.schedule.timing.counters {
            if let Some(driver) = &counter.gpt_driver {
                let channel = super::super::symbolic_names::name(
                    "Gpt",
                    "GptChannelConfiguration",
                    &driver.channel_path,
                );
                config.push_str(&format!(
                    "    Gpt_EnableNotification({channel});\n    Gpt_StartTimer({channel}, {}u);\n",
                    driver.target_ticks
                ));
            }
        }
    }
    config.push_str(&stage(4));
    config.push_str("    CanIf_Init(&CanIf_Config);\n");
    if cdd {
        config.push_str("    Ecu_HostBusSM_Init(&bus_config);\n");
    }
    if !mode.network.can_sm.is_empty() {
        config.push_str("    CanSM_Init(&CanSM_Config);\n");
    }
    if description.lin.lin_if.is_some() {
        config.push_str("    LinIf_Init(&LinIf_Config);\n");
    }
    if description.lin.lin_sm.is_some() {
        config.push_str("    LinSM_Init(&LinSM_Config);\n");
    }
    config.push_str(&stage(5));
    config.push_str(
        r#"    LSduR_Init(&LSduR_Config);
    PduR_Init(&PduR_Config);
"#,
    );
    if description.xcp.is_some() {
        config.push_str("    Xcp_Init(&Xcp_Config);\n");
    }
    if !mode.network.can_nm.is_empty() {
        config.push_str("    CanNm_Init(&CanNm_Config);\n");
    }
    if !mode.network.osek_nm.is_empty() {
        config.push_str("    OsekNm_Init(&OsekNm_Config);\n");
    }
    if mode.network.has_nm() {
        config.push_str("    Nm_Init(NULL_PTR);\n");
    }
    config.push_str(&stage(6));
    config.push_str(
        r#"    Com_Init(&com_config);
    Com_IpduGroupStart(com_config.receive_group, TRUE);
    Com_EnableReceptionDM(com_config.receive_group);
    ComM_Init(&comm_config);
    BswM_Init(&bswm_config);
"#,
    );
    if description.watchdog.wdg_m.is_some() {
        config.push_str("    WdgM_Init(&WdgM_Config);\n");
    }
    // Stage 7 exists only with a diagnostic transport; the numbering stays fixed.
    if description.has_transport() {
        config.push_str(&stage(7));
        config.push_str("    CanTp_Init(&tp_config);\n");
        if transport.is_some() {
            config.push_str("    Dcm_Init(&dcm_config);\n");
        }
    }
    config.push_str(&stage(8));
    config.push_str(
        r#"    if ((Rte_Start() != E_OK) || (Ecu_StartCommunication() != E_OK))
    {
        return E_NOT_OK;
    }
"#,
    );
    if description.persistence.is_none() {
        config.push_str("    SchM_StartTiming();\n");
    }
    config.push_str(
        r#"    return Ecu_SchMTimingActive() ? E_OK : E_NOT_OK;
}
RTE_Ecu_SEC_CODE Std_ReturnType Ecu_StackRunCycle(EventMaskType events)
{
    if ((Ecu_TargetIsOwner() == 0) || (Ecu_SchMTimingActive() == FALSE))
    {
        return E_NOT_OK;
    }
"#,
    );
    if cdd {
        config.push_str("    Ecu_HostBusSM_PublishPendingMode();\n");
    }
    let composition = description.ecu_composition()?;
    let mut active_mask = None;
    let mut calls = description
        .schedule
        .entities
        .iter()
        .filter(|e| e.task == description.schedule.task)
        .map(|e| {
            (
                e.position,
                e.os_event.as_str(),
                composition.invocation(&e.instance, &e.symbol),
                Some(e),
            )
        })
        .chain(
            description
                .schedule
                .data_received
                .iter()
                .filter(|a| a.task == description.schedule.task)
                .map(|a| {
                    (
                        a.position,
                        a.os_event.as_deref().unwrap_or(""),
                        composition.invocation(&a.instance, &a.symbol),
                        None,
                    )
                }),
        )
        .collect::<Vec<_>>();
    calls.sort_by_key(|c| c.0);
    for (_, event, symbol, entity) in calls {
        let mask = description.event_mask(event)?;
        if active_mask != Some(mask) {
            if active_mask.is_some() {
                config.push_str("    }\n");
            }
            config.push_str(&format!("    if ((events & {mask}u) != 0u)\n    {{\n"));
            active_mask = Some(mask);
        }
        config.push_str(&format!("        {symbol}\n"));
        let Some(entity) = entity else { continue };
        for companion in entity.companions() {
            config.push_str(&format!("        {companion}();\n"));
        }
        if !entity.application && entity.symbol == com.transmit_main.symbol {
            // Flush remains unconditional and before the next scheduled entity.
            config.push_str(
                r#"    }
    if (Can_HostFlush() != ECU_OK)
    {
        return E_NOT_OK;
    }
"#,
            );
            active_mask = None;
        }
    }
    if active_mask.is_some() {
        config.push_str("    }\n");
    }
    if description.ecum.is_some() {
        config.push_str("    EcuM_MainFunction();\n");
    }
    if description
        .cantrcv
        .as_ref()
        .is_some_and(|cfg| cfg.wakeup_by_polling)
    {
        config.push_str("    CanTrcv_MainFunction();\n");
    }
    if description.watchdog.wdg_m.is_some() {
        config.push_str("    WdgM_MainFunction();\n");
    }
    if description.lin.lin_if.is_some() {
        config.push_str("    LinIf_MainFunction();\n");
    }
    if description.lin.lin_sm.is_some() {
        config.push_str("    LinSM_MainFunction();\n");
    }
    config.push_str(
        r#"    return (Can_HostFlush() == ECU_OK) ? E_OK : E_NOT_OK;
}
"#,
    );
    let mut activations = description
        .schedule
        .data_received
        .iter()
        .filter(|activation| activation.task == description.schedule.task)
        .collect::<Vec<_>>();
    activations.sort_by_key(|activation| activation.position);
    if !activations.is_empty() {
        config
            .push_str("RTE_Ecu_SEC_CODE void Ecu_StackRunDataReceived(EventMaskType events)\n{\n");
        for activation in activations {
            let event = activation
                .os_event
                .as_ref()
                .ok_or_else(|| PlanDiagnostic::plan_premise(&activation.event))?;
            let mask = description.event_mask(event)?;
            config.push_str(&format!(
                "    if ((events & {mask}u) != 0u)\n    {{\n        {}\n    }}\n",
                composition.invocation(&activation.instance, &activation.symbol)
            ));
        }
        config.push_str("}\n");
    }
    config.push_str(
        r#"RTE_Ecu_SEC_CODE Std_ReturnType Ecu_StackRetire(uint8 reached, StatusType reason)
{
    Std_ReturnType status = E_OK;
"#,
    );
    // Det (2) and the routing tables (5) have no deinitialization service.
    let mut rte_stop = "(void)Rte_Stop();\n".to_owned();
    if description.persistence.is_some() {
        rte_stop.push_str("        status = Ecu_HostGoDown(reason);\n");
    } else {
        config.push_str("    (void)reason;\n");
    }
    let mut retired = vec![(8, rte_stop)];
    if description.has_transport() {
        retired.push((7, "CanTp_Shutdown();\n".to_owned()));
    }
    let mut stage6_retire = String::new();
    if description.watchdog.wdg_m.is_some() {
        stage6_retire.push_str("WdgM_DeInit();\n        ");
    }
    stage6_retire.push_str(
        r#"BswM_Deinit();
        Com_DeInit();
"#,
    );
    retired.push((6, stage6_retire));
    let retire_bus = if cdd {
        "Ecu_HostBusSM_DeInit();\n        "
    } else {
        ""
    };
    retired.push((4, format!("{retire_bus}CanIf_DeInit();\n")));
    let mut stage3_retire = String::new();
    if let Some(gpt) = &description.gpt {
        for counter in &description.schedule.timing.counters {
            if let Some(driver) = &counter.gpt_driver {
                let channel = super::super::symbolic_names::name(
                    "Gpt",
                    "GptChannelConfiguration",
                    &driver.channel_path,
                );
                stage3_retire.push_str(&format!("Gpt_StopTimer({channel});\n        "));
            }
        }
        if gpt.deinit_api {
            stage3_retire.push_str("Gpt_DeInit();\n        ");
        }
    }
    stage3_retire.push_str(
        r#"Can_MainFunction_BusOff();
        for (uint16 i = 0u; i < CAN_CONTROLLER_CAPACITY; ++i)
        {
            const Can_ControllerConfigType *controller = &Ecu_Policy.can_config->controllers[i];
            (void)Can_SetControllerMode(controller->controller, CAN_CS_STOPPED);
        }
        Can_MainFunction_Mode();
        Can_DeInit();
"#,
    );
    retired.push((3, stage3_retire));
    let mut stage1_retire = String::new();
    if description.ecum.is_some() {
        stage1_retire.push_str("EcuM_Shutdown();\n        ");
    }
    stage1_retire.push_str("SchM_Deinit();\n");
    retired.push((1, stage1_retire));
    for (number, body) in retired {
        config.push_str(&format!("    if (reached >= {number}u)\n    {{\n"));
        if testing {
            config.push_str(&format!("        Ecu_TargetTestRetire({number}u);\n"));
        }
        config.push_str(&format!("        {body}    }}\n"));
    }
    config.push_str("    return status;\n}\n");
    Ok(config)
}

pub(super) fn append_stack_lifecycle(
    description: &PlanDescription,
    com: &com::ComRuntimeContract,
    source: &mut RuntimeConfigSource,
) -> Result<(), Vec<PlanDiagnostic>> {
    if description.persistence.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_MemAcc.h\"\n");
        source.versions.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            "SchM_MemAcc.h",
            "RTE",
        ));
        source.includes.push_str("#include \"EcuM.h\"\n#include \"Ecu_HostGoDown.h\"\n#include \"Fee.h\"\n#include \"Fls.h\"\n#include \"MemAcc.h\"\n#include \"MemIf.h\"\n#include \"NvM.h\"\n");
    }
    if description.xcp.is_some() {
        source
            .includes
            .push_str("#include \"Xcp.h\"\n#include \"Xcp_Cfg.h\"\n");
        for header in ["Xcp.h", "Xcp_Cfg.h"] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                "XCP",
            ));
        }
    }
    if description.dem.as_ref().is_some_and(|d| d.fim.is_some()) {
        source
            .scheduler_includes
            .push_str("#include \"SchM_FiM.h\"\n");
        source.versions.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            "SchM_FiM.h",
            "RTE",
        ));
    }
    if description.dem.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_Dem.h\"\n");
        for (header, prefix) in [
            ("SchM_Dem.h", "RTE"),
            ("Dem.h", "DEM"),
            ("Dem_Cfg.h", "DEM"),
        ] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source.includes.push_str(
            "#include \"Dem.h\"\n#include \"Dem_Cfg.h\"\n#include \"Fls_HostStoreControl.h\"\n",
        );
    }
    if description.gpt.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_Gpt.h\"\n");
        for (header, prefix) in [
            ("SchM_Gpt.h", "RTE"),
            ("Gpt.h", "GPT"),
            ("Gpt_Cfg.h", "GPT"),
        ] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"Gpt.h\"\n#include \"Gpt_Cfg.h\"\n");
    }
    if description.ecum.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_EcuM.h\"\n");
        for (header, prefix) in [
            ("SchM_EcuM.h", "RTE"),
            ("EcuM.h", "ECUM"),
            ("EcuM_Cfg.h", "ECUM"),
        ] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        if description.persistence.is_none() {
            source.includes.push_str("#include \"EcuM.h\"\n");
        }
        source.includes.push_str("#include \"EcuM_Cfg.h\"\n");
    }
    if description.cantrcv.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_CanTrcv.h\"\n");
        for (header, prefix) in [
            ("SchM_CanTrcv.h", "RTE"),
            ("CanTrcv.h", "CANTRCV"),
            ("CanTrcv_Cfg.h", "CANTRCV"),
        ] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"CanTrcv.h\"\n#include \"CanTrcv_Cfg.h\"\n");
    }
    if description.adc.is_some() {
        for (header, prefix) in [("Adc.h", "ADC"), ("Adc_Cfg.h", "ADC")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"Adc.h\"\n#include \"Adc_Cfg.h\"\n");
    }
    if description.pwm.is_some() {
        for (header, prefix) in [("Pwm.h", "PWM"), ("Pwm_Cfg.h", "PWM")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"Pwm.h\"\n#include \"Pwm_Cfg.h\"\n");
    }
    if description.iohwab.is_some() {
        for (header, prefix) in [("IoHwAb.h", "IOHWAB"), ("IoHwAb_Cfg.h", "IOHWAB")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"IoHwAb.h\"\n#include \"IoHwAb_Cfg.h\"\n");
    }
    if description.lin.lin.is_some() {
        for (header, prefix) in [("Lin.h", "LIN"), ("Lin_Cfg.h", "LIN")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"Lin.h\"\n#include \"Lin_Cfg.h\"\n");
    }
    if description.lin.lin_trcv.is_some() {
        for (header, prefix) in [("LinTrcv.h", "LINTRCV"), ("LinTrcv_Cfg.h", "LINTRCV")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"LinTrcv.h\"\n#include \"LinTrcv_Cfg.h\"\n");
    }
    if description.lin.lin_if.is_some() {
        for (header, prefix) in [("LinIf.h", "LINIF"), ("LinIf_Cfg.h", "LINIF")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"LinIf.h\"\n#include \"LinIf_Cfg.h\"\n");
    }
    if description.lin.lin_sm.is_some() {
        for (header, prefix) in [("LinSM.h", "LINSM"), ("LinSM_Cfg.h", "LINSM")] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"LinSM.h\"\n#include \"LinSM_Cfg.h\"\n");
    }
    if description.watchdog.wdg.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_Wdg.h\"\n");
        for (header, prefix) in [
            ("SchM_Wdg.h", "RTE"),
            ("Wdg.h", "WDG"),
            ("Wdg_Cfg.h", "WDG"),
        ] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"Wdg.h\"\n#include \"Wdg_Cfg.h\"\n");
    }
    if description.watchdog.wdg_m.is_some() {
        source
            .scheduler_includes
            .push_str("#include \"SchM_WdgM.h\"\n");
        for (header, prefix) in [
            ("SchM_WdgM.h", "RTE"),
            ("WdgM.h", "WDGM"),
            ("WdgM_Cfg.h", "WDGM"),
        ] {
            source.versions.push_str(&c_layout::release_check(
                "Ecu_RuntimeConfig.c",
                header,
                prefix,
            ));
        }
        source
            .includes
            .push_str("#include \"WdgM.h\"\n#include \"WdgM_Cfg.h\"\n");
    }
    let config = &mut source.public_functions;
    if description.dem.is_some() {
        config.push_str(
            "#define DEM_START_SEC_CODE\n#include \"Dem_MemMap.h\"\nDEM_SEC_CODE Std_ReturnType Dem_CommitNvStore(void)\n{\n    return Fls_HostStoreCommit();\n}\n#define DEM_STOP_SEC_CODE\n#include \"Dem_MemMap.h\"\n",
        );
    }
    for testing in [true, false] {
        config.push_str(if testing {
            "#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)\n"
        } else {
            "#else\n"
        });
        config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
        config.push_str(&render_stack_lifecycle_variant(description, com, testing)?);
        config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
    }
    config.push_str("#endif\n");
    Ok(())
}

fn render_config_only_schm_main(
    partition_id: u16,
    mode_includes: &str,
    mode_data: &str,
    init_modes: &str,
    mode_functions: &str,
) -> String {
    let includes = c_layout::banner("Includes");
    let private_macros = c_layout::banner("Private Macros");
    let private_data = c_layout::banner("Private Data");
    let public_data = c_layout::banner("Public Data");
    let public_api = c_layout::banner("Public Functions & Callbacks");
    let os_include = if mode_functions.contains("SuspendAllInterrupts(")
        || mode_functions.contains("ResumeAllInterrupts(")
    {
        "#include \"Os.h\"\n"
    } else {
        ""
    };
    format!(
        r#"/** @file SchM lifecycle and mode state generated for target-neutral GenData delivery. */
{includes}#include "Rte_Main.h"
#include "Rte_Type.h"
{os_include}#include "SchM_Dcm.h"
{mode_includes}{private_macros}#define SCHM_LIFECYCLE_UNALLOCATED 0U
#define SCHM_LIFECYCLE_INITIALIZED 1U
#define SCHM_LIFECYCLE_STARTED     2U
#define SCHM_LIFECYCLE_TIMING      3U
#define SCHM_LIFECYCLE_RETIRED     4U
{private_data}#define RTE_Rte_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Rte_MemMap.h"
static uint8 schm_lifecycle RTE_Rte_SEC_VAR_CLEARED_UNSPECIFIED;
#define RTE_Rte_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Rte_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "SchM_Main.c -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "SchM_Main.c -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif
{mode_data}{public_data}#define RTE_Rte_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Rte_MemMap.h"
const SchM_ConfigType Ecu_SchMConfig RTE_Rte_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED = {{{partition_id}u}};
#define RTE_Rte_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Rte_MemMap.h"
{public_api}#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void SchM_Init(const SchM_ConfigType *ConfigPtr)
{{
    if ((schm_lifecycle == SCHM_LIFECYCLE_UNALLOCATED) && (ConfigPtr != NULL_PTR) && (ConfigPtr->partition == {partition_id}u))
    {{
{init_modes}        schm_lifecycle = SCHM_LIFECYCLE_INITIALIZED;
    }}
}}
RTE_Rte_SEC_CODE void SchM_Start(void)
{{
    if (schm_lifecycle == SCHM_LIFECYCLE_INITIALIZED)
    {{
        schm_lifecycle = SCHM_LIFECYCLE_STARTED;
    }}
}}
RTE_Rte_SEC_CODE void SchM_StartTiming(void)
{{
    if (schm_lifecycle == SCHM_LIFECYCLE_STARTED)
    {{
        schm_lifecycle = SCHM_LIFECYCLE_TIMING;
    }}
}}
RTE_Rte_SEC_CODE void SchM_Deinit(void)
{{
    if (schm_lifecycle != SCHM_LIFECYCLE_UNALLOCATED)
    {{
        schm_lifecycle = SCHM_LIFECYCLE_RETIRED;
    }}
}}
RTE_Rte_SEC_CODE boolean Ecu_SchMReady(void)
{{
    return (schm_lifecycle == SCHM_LIFECYCLE_STARTED) || (schm_lifecycle == SCHM_LIFECYCLE_TIMING);
}}
RTE_Rte_SEC_CODE boolean Ecu_SchMTimingActive(void)
{{
    return schm_lifecycle == SCHM_LIFECYCLE_TIMING;
}}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
{mode_functions}"#
    )
}

pub(super) fn emit_schm_main_and_package_outputs(
    plan: &ValidatedIntegrationPlan,
    delivery: (BuildTarget, crate::arxml::DeliveryMode),
    composition: &composition::CompositionContract,
    communication: &can_runtime::CommunicationRuntimeContract,
    authentication_group: &str,
    mut config: RuntimeConfigSource,
    outputs: &mut outputs::EcuOutputs,
) -> Result<String, Vec<PlanDiagnostic>> {
    let (target, delivery_mode) = delivery;
    let description = plan.description();
    let mode_scope = memmap::dcm_scope(composition);
    let path = "src/SchM_Main.c";
    let (mode_data, mode_functions) = mode_binding::storage(
        composition,
        mode_scope,
        authentication_group,
        description
            .diagnostic_transport
            .as_ref()
            .map(|tp| &tp.uds.control),
        delivery_mode,
    );
    let mode_includes = composition
        .mode_machines
        .iter()
        .map(|machine| &machine.module)
        .filter(|module| module.as_str() != "Dcm")
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .map(|module| format!("#include \"SchM_{module}.h\"\n"))
        .collect::<String>();
    let indent = if delivery_mode.is_config_only() {
        "        "
    } else {
        "    "
    };
    let init_modes = composition
        .mode_machines
        .iter()
        .map(|machine| {
            format!(
                "{indent}(void){}({}u);\n",
                machine.switch_symbol, machine.initial
            )
        })
        .collect::<String>();

    if delivery_mode.is_config_only() {
        let lifecycle = render_config_only_schm_main(
            communication.partition.id,
            &mode_includes,
            &mode_data,
            &init_modes,
            &mode_functions,
        );
        outputs.emit_rendered(ECU, path, lifecycle)?;
        let mut metadata = serde_json::json!({
            "format": INTEGRATION_FORMAT,
            "deliveryMode": delivery_mode.as_str(),
            "plan": description,
            "target": target.spec().id,
            "owner": "single source-derived AUTOSTART extended task",
            "originalBswSources": {}
        });
        let network = &description.ecu_mode()?.network;
        if !network.can_sm.is_empty() {
            metadata["networkManagement"] = serde_json::json!(network);
        }
        outputs.emit(ECU, outputs::INTEGRATION_PATH, format!("{metadata:#}\n"))?;
        outputs.emit_all(
            "templates",
            plan.application_seed_files()?
                .into_iter()
                .map(|(path, bytes)| {
                    let name = path.trim_start_matches("application/");
                    (format!("generated/templates/{name}"), bytes)
                }),
        )?;
        let readme = r#"# AUTOSAR Classic Config-Only (GenData) Delivery

Delivery mode: `config-only` (`GenData`). This package contains only standard AUTOSAR Classic configuration headers (`*_Cfg.h`, `Os_Cfg.h`, `ComStack_Cfg.h`), post-build configuration sources (`*_PBcfg.c`), RTE/SchM interfaces and implementations (`Rte*`, `SchM_*`), Memory Mapping headers (`*_MemMap.h`), ARTI descriptions (`generated/descriptions/`), application entry-point skeletons (`generated/templates/`), and traceability metadata (`meta/`).

It intentionally excludes host simulation glue, virtual ECU testbench executables, bundled BSW/MCAL/OS sources, and the host RTOS kernel.

## External SDK / Build System Integration

Consume this directory directly from an external MCU SDK, IAR, GreenHills, Make, or CMake project:

- **CMake (`add_subdirectory` or `include`)**: include `autra_gendata.cmake` or `add_subdirectory(<path-to-gendata> autra_gendata)` and link against `autra_gendata` (object library) or `autra_gendata_headers` (interface headers), supplying your external SDK headers via `AUTRA_EXTERNAL_SDK_INCLUDE_DIRS` and BSW headers via `AUTRA_BSW_INCLUDE_DIRS`. Pass `-DAUTRA_EXTERNAL_CAN_MCAL=ON` when an external vendor CAN MCAL supplies its own `Can_Cfg.h`/`Can_MemMap.h`/`SchM_Can.h`, `-DAUTRA_EXTERNAL_COMSTACK_CFG=ON` when the external SDK owns `ComStack_Cfg.h`, `-DAUTRA_EXTERNAL_OS=ON` when an external target OS owns `Os.h`/`Os_Cfg.h`/`Os_Types.h`, and optionally `-DAUTRA_EXTERNAL_MCAL_AR_MINOR=4` (R4.4) or `7` (R21-11 `4.7`) to opt into exact external MCAL header boundaries (default remains strict R24-11 `4.10`).
- **File inventory (`meta/gendata-manifest.json`)**: machine-readable list of `includeDirs`, `mcalFallbackIncludeDirs`, `platformFallbackIncludeDirs`, `osFallbackIncludeDirs`, `sources`, `headers`, `memmapHeaders`, `mcalFallbackHeaders`, `platformFallbackHeaders`, `osFallbackHeaders`, `descriptions`, `templates`, and input provenance SHA-256 fingerprints for non-CMake toolchains.
- **Standalone static/syntax check**:

```sh
cmake -S . -B build -G Ninja -DCMAKE_EXPORT_COMPILE_COMMANDS=ON -DAUTRA_BSW_INCLUDE_DIRS="<semicolon-separated BSW/OS/common include paths>"
cmake --build build
```

## Layout

- `generated/include/`: Standard `*_Cfg.h`, `Bsw_ProfileConfig.h`, `Com_PBcfg.h`, `Rte*.h`, `SchM_*.h`, and `{Mip}_MemMap.h`.
- `generated/mcal/include/`: Optional Autra CAN MCAL fallback headers (`Can_Cfg.h`, `Can_MemMap.h`, `SchM_Can.h`), automatically excluded when `AUTRA_EXTERNAL_CAN_MCAL=ON`.
- `generated/platform/include/`: Optional Autra `ComStack_Cfg.h` fallback header, automatically excluded when `AUTRA_EXTERNAL_COMSTACK_CFG=ON`.
- `generated/os/include/`: Optional Autra OS fallback headers (`Os_Cfg.h`, `Os_Counter.h`, `Rte_Os.h`), automatically excluded (along with `generated/src/Rte_OsService.c`) when `AUTRA_EXTERNAL_OS=ON`.
- `generated/src/`: Standard `*_PBcfg.c` (including `Com_PBcfg.c`), target-neutral `Rte.c`, and `SchM_Main.c`.
- `generated/descriptions/`: `Os_Arti.arxml` description.
- `generated/templates/`: Reference SW-C entry-point skeletons (not compiled).
- `meta/`: `contract.json`, `integration.json`, `gendata-manifest.json` (and `handoff.json` when `--handoff` is requested).
- `CMakeLists.txt`: Lightweight build fragment and static-analysis entry point.
"#
        .to_owned();
        return Ok(readme);
    }

    if description.diagnostic_transport.is_some() {
        let function = c_layout::short_function(
            "static RTE_Dcm_SEC_CODE void Ecu_DcmAuthenticationMode(uint8 state)",
            &format!("(void)SchM_Switch_Dcm_{authentication_group}(state);"),
        );
        config.private_functions.push_str(&format!(
            r#"{start_code}{function}
{stop_code}"#,
            start_code = c_layout::section("RTE_Dcm", "Rte", "CODE", true),
            stop_code = c_layout::section("RTE_Dcm", "Rte", "CODE", false)
        ));
    }
    config.private_data.push_str(&c_layout::release_check(
        "Ecu_RuntimeConfig.c",
        "Rte_MemMap.h",
        "MEMMAP",
    ));
    outputs.emit(ECU, "src/Ecu_RuntimeConfig.c", config.render())?;
    let lifecycle = outputs::render(
        outputs.template(ECU, path)?,
        path,
        &[
            outputs::Edit::Every("@PARTITION@", &communication.partition.id.to_string()),
            outputs::Edit::Once("@MODE_DATA@", &mode_data),
            outputs::Edit::Once("@MODE_FUNCTIONS@", &mode_functions),
            outputs::Edit::Once("@MODE_INCLUDES@", &mode_includes),
            outputs::Edit::Once("@INIT_MODES@", &init_modes),
        ],
    )?;
    outputs.emit_rendered(ECU, path, lifecycle)?;
    outputs.emit_verbatim(ECU)?;
    // Only assets delivered byte-for-byte are original sources; templates an
    // emitter extended are generated outputs.
    let original_sources = outputs.original_assets();
    let mut metadata = serde_json::json!({
        "format": INTEGRATION_FORMAT,
        "deliveryMode": delivery_mode.as_str(),
        "plan": description,
        "target": target.spec().id,
        "owner": "single source-derived AUTOSTART extended task",
        "originalBswSources": original_sources
    });
    let network = &description.ecu_mode()?.network;
    if !network.can_sm.is_empty() {
        metadata["networkManagement"] = serde_json::json!(network);
    }
    outputs.emit(ECU, outputs::INTEGRATION_PATH, format!("{metadata:#}\n"))?;
    let verification = handoff::verification_files(plan).map_err(|_| failure())?;
    let readme = format!(
        r#"# ECU integration source project

Target: `{}`. Caller application sources are sealed under `app/`; the source-derived component, communication and OS contracts are in `meta/integration.json`. Original MIT notices of the fixed FreeRTOS kernel remain in `kernel/LICENSE.md`; Autra runtime, tool and template code is licensed under Apache-2.0 (see LICENSE and NOTICE). User-provided configurations and application code retain their own licensing.

## Independent native build

{}
`CMakeLists.txt` is the single standard build and test entry point. It compiles `bsw/`, `mcal/`, `os/`, `kernel/`, `integration/`, `generated/`, and `app/` in parallel via an `OBJECT` library (`autra_ecu`), exports `compile_commands.json`, builds `ecu_host_batch` and `ecu_probe`, and registers `ecu_probe` under CTest (`ctest --test-dir <build> --output-on-failure`).

## Layout

The selected implementation description is [Host_Implementation.arxml](generated/descriptions/Host_Implementation.arxml); input BSW descriptions remain source provenance.

`common/include/` holds shared headers. Each module in `bsw/<group>/<module>/` or `mcal/<module>/` holds its headers and sources in `include/` and `src/`. `integration/` holds the host adapters and both mains. `os/` and `kernel/` hold the OS adaptation and patched FreeRTOS kernel. `generated/` holds every configuration-derived file and is rewritten on each generation; `generated/templates/` holds component entry-point skeletons that are not compiled. `app/<component>/` is user-owned and preserved when regenerating into this directory; `inputs/` holds the configuration snapshot and `meta/` holds package metadata.
{}"#,
        target.spec().id,
        crate::generator::delivery::native_build_prerequisites(target),
        if handoff::reference_shape(plan).is_some() {
            r#"
## Reference behaviour verification

This configuration has one 32-bit CAN receive signal, one 32-bit CAN transmit signal and an application DID, so `meta/verification-inputs.json` records their configured endpoints. Run `ctest --test-dir <build> --output-on-failure` (add `-C Debug` for multi-config generators such as Visual Studio) or drive `ecu_host_batch` through its stdin batch interface.
"#
        } else if verification.is_empty() {
            ""
        } else {
            r#"
## Configured CAN endpoints

`meta/verification-inputs.json` records each configured endpoint's channel, CAN ID, frame format and length. Use those values when driving `ecu_host_batch` against expectations from the application under test. Each channel number maps to its full physical channel path in the same file.
"#
        }
    );
    outputs.emit_all("handoff-verification", verification)?;
    let artifacts = artifacts::files(description, &outputs.contents())?;
    outputs.emit_all("artifacts", artifacts)?;
    // Not compiled: the create-only live seed, to compare entry points after a configuration change.
    outputs.emit_all(
        "templates",
        plan.application_seed_files()?
            .into_iter()
            .map(|(path, bytes)| {
                let name = path.trim_start_matches("application/");
                (format!("generated/templates/{name}"), bytes)
            }),
    )?;
    Ok(readme)
}
