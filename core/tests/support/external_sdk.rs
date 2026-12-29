//! Minimal vendor-neutral AUTOSAR R24-11 MCAL/platform mock SDK fixtures for external SDK seam tests.

use std::fs;
use std::path::Path;

fn documented_header(name: &str, body: String) -> String {
    format!("/** @file Minimal external vendor {name} stub for seam verification. */\n{body}")
}

pub(crate) fn platform_types_header(major: u32, minor: u32) -> String {
    format!(
        r#"#ifndef PLATFORM_TYPES_H
#define PLATFORM_TYPES_H
#include <stdbool.h>
#include <stdint.h>

#define PLATFORM_AR_RELEASE_MAJOR_VERSION {major}U
#define PLATFORM_AR_RELEASE_MINOR_VERSION {minor}U
#define PLATFORM_AR_RELEASE_REVISION_VERSION 0U

#define CPU_TYPE_8 8u
#define CPU_TYPE_16 16u
#define CPU_TYPE_32 32u
#define CPU_TYPE_64 64u
#define CPU_TYPE CPU_TYPE_32
#define MSB_FIRST 0u
#define LSB_FIRST 1u
#define CPU_BIT_ORDER LSB_FIRST
#define HIGH_BYTE_FIRST 0u
#define LOW_BYTE_FIRST 1u
#define CPU_BYTE_ORDER LOW_BYTE_FIRST

#ifndef TRUE
#define TRUE true
#endif
#ifndef FALSE
#define FALSE false
#endif

typedef _Bool boolean;
typedef int8_t sint8;
typedef int16_t sint16;
typedef int32_t sint32;
typedef int64_t sint64;
typedef uint8_t uint8;
typedef uint16_t uint16;
typedef uint32_t uint32;
typedef uint64_t uint64;
typedef int_least8_t sint8_least;
typedef int_least16_t sint16_least;
typedef int_least32_t sint32_least;
typedef uint_least8_t uint8_least;
typedef uint_least16_t uint16_least;
typedef uint_least32_t uint32_least;
typedef float float32;
typedef double float64;
#endif
"#
    )
}

pub(crate) fn compiler_header(major: u32, minor: u32, includes: &str, extra: &str) -> String {
    format!(
        r#"#ifndef COMPILER_H
#define COMPILER_H
{includes}#define COMPILER_AR_RELEASE_MAJOR_VERSION {major}U
#define COMPILER_AR_RELEASE_MINOR_VERSION {minor}U
#define AUTOMATIC
#define TYPEDEF
#define STATIC static
#define INLINE inline
#define LOCAL_INLINE static inline
#define FUNC(rettype, memclass) rettype
#define P2VAR(ptrtype, memclass, ptrclass) ptrtype *
#define P2CONST(ptrtype, memclass, ptrclass) const ptrtype *
#define CONSTP2VAR(ptrtype, memclass, ptrclass) ptrtype * const
#define CONSTP2CONST(ptrtype, memclass, ptrclass) const ptrtype * const
#define CONST(consttype, memclass) const consttype
#define VAR(vartype, memclass) vartype
{extra}#endif
"#
    )
}

pub(crate) fn mock_compiler_header(extra: &str) -> String {
    documented_header("Compiler.h", compiler_header(4, 10, "", extra))
}

pub(crate) fn can_header(version_include: &str, version_defaults: &str) -> String {
    format!(
        r#"/** @file Minimal external vendor Can.h MCAL stub for seam verification. */
#ifndef CAN_H
#define CAN_H
{version_include}#include "Can_GeneralTypes.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

{version_defaults}#define CAN_SID_MAIN_FUNCTION_READ 0x08u

typedef struct {{
    uint8 controller_count;
}} Can_ConfigType;

#define CAN_START_SEC_CODE
#include "Can_MemMap.h"
CAN_SEC_CODE void Can_Init(const Can_ConfigType *Config);
CAN_SEC_CODE void Can_DeInit(void);
CAN_SEC_CODE Std_ReturnType Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition);
CAN_SEC_CODE Std_ReturnType Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr);
CAN_SEC_CODE Std_ReturnType Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);
CAN_SEC_CODE Std_ReturnType Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo);
CAN_SEC_CODE void Can_MainFunction_Write(void);
CAN_SEC_CODE void Can_MainFunction_Read(void);
CAN_SEC_CODE void Can_MainFunction_BusOff(void);
CAN_SEC_CODE void Can_MainFunction_Mode(void);
#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"
#endif
"#
    )
}

const CAN_VERSION_DEFAULTS: &str = r#"#ifndef CAN_AR_RELEASE_MAJOR_VERSION
#define CAN_AR_RELEASE_MAJOR_VERSION 4U
#endif
#ifndef CAN_AR_RELEASE_MINOR_VERSION
#define CAN_AR_RELEASE_MINOR_VERSION 10U
#endif

"#;

pub(crate) const MOCK_FLS_H: &str = r#"/** @file Minimal external vendor Fls.h MCAL stub for seam verification. */
#ifndef FLS_H
#define FLS_H
#include "MemIf_Types.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

#define FLS_AR_RELEASE_MAJOR_VERSION 4U
#define FLS_AR_RELEASE_MINOR_VERSION 10U

typedef uint32 Fls_AddressType;
typedef uint32 Fls_LengthType;
typedef void (*Fls_NotificationType)(void);

typedef struct {
    Fls_LengthType total_size;
} Fls_ConfigType;

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE void Fls_Init(const Fls_ConfigType *ConfigPtr);
FLS_SEC_CODE void Fls_MainFunction(void);
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif
"#;

pub(crate) const MOCK_GPT_H: &str = r#"/** @file Minimal external vendor Gpt.h MCAL stub for seam verification. */
#ifndef GPT_H
#define GPT_H
#include "Std_Types.h"
#include "MemMap_Version.h"

#define GPT_AR_RELEASE_MAJOR_VERSION 4U
#define GPT_AR_RELEASE_MINOR_VERSION 10U

typedef uint32 Gpt_ChannelType;
typedef uint32 Gpt_ValueType;

typedef enum {
    GPT_MODE_NORMAL = 0x00u,
    GPT_MODE_SLEEP = 0x01u
} Gpt_ModeType;

typedef enum {
    GPT_CH_MODE_CONTINUOUS = 0x00u,
    GPT_CH_MODE_ONESHOT = 0x01u
} Gpt_ChannelModeType;

typedef void (*Gpt_NotificationType)(void);

typedef struct {
    Gpt_ChannelType channel_id;
    Gpt_ChannelModeType mode;
    uint32 tick_frequency_hz;
    Gpt_ValueType tick_value_max;
    Gpt_NotificationType notification;
} Gpt_ChannelConfigType;

typedef struct {
    const Gpt_ChannelConfigType *channels;
    uint32 channel_count;
} Gpt_ConfigType;

#define GPT_START_SEC_CODE
#include "Gpt_MemMap.h"
GPT_SEC_CODE void Gpt_Init(const Gpt_ConfigType *ConfigPtr);
GPT_SEC_CODE void Gpt_DeInit(void);
GPT_SEC_CODE void Gpt_StartTimer(Gpt_ChannelType Channel, Gpt_ValueType Value);
GPT_SEC_CODE void Gpt_StopTimer(Gpt_ChannelType Channel);
GPT_SEC_CODE Gpt_ValueType Gpt_GetTimeElapsed(Gpt_ChannelType Channel);
GPT_SEC_CODE Gpt_ValueType Gpt_GetTimeRemaining(Gpt_ChannelType Channel);
GPT_SEC_CODE void Gpt_EnableNotification(Gpt_ChannelType Channel);
GPT_SEC_CODE void Gpt_DisableNotification(Gpt_ChannelType Channel);
GPT_SEC_CODE void Gpt_SetMode(Gpt_ModeType Mode);
#define GPT_STOP_SEC_CODE
#include "Gpt_MemMap.h"
#endif
"#;

pub(crate) const MOCK_WDG_H: &str = r#"/** @file Minimal external vendor Wdg.h MCAL stub for seam verification. */
#ifndef WDG_H
#define WDG_H
#include "WdgIf_Types.h"
#include "MemMap_Version.h"

#define WDG_AR_RELEASE_MAJOR_VERSION 4U
#define WDG_AR_RELEASE_MINOR_VERSION 10U

typedef struct {
    WdgIf_ModeType default_mode;
    uint16 initial_timeout_ms;
    uint16 max_timeout_ms;
    boolean disable_allowed;
    boolean dev_error_detect;
} Wdg_ConfigType;

#define WDG_START_SEC_CODE
#include "Wdg_MemMap.h"
WDG_SEC_CODE void Wdg_Init(const Wdg_ConfigType *ConfigPtr);
WDG_SEC_CODE Std_ReturnType Wdg_SetMode(WdgIf_ModeType Mode);
WDG_SEC_CODE void Wdg_SetTriggerCondition(uint16 timeout);
WDG_SEC_CODE void Wdg_GetVersionInfo(Std_VersionInfoType *versioninfo);
#define WDG_STOP_SEC_CODE
#include "Wdg_MemMap.h"
#endif
"#;

pub(crate) const MOCK_DIO_H: &str = r#"/** @file Minimal external vendor Dio.h MCAL stub for seam verification. */
#ifndef DIO_H
#define DIO_H
#include "Std_Types.h"
#include "MemMap_Version.h"

#define DIO_AR_RELEASE_MAJOR_VERSION 4U
#define DIO_AR_RELEASE_MINOR_VERSION 10U

typedef uint32 Dio_ChannelType;
typedef uint32 Dio_PortType;
typedef uint8 Dio_LevelType;
typedef uint32 Dio_PortLevelType;

typedef struct {
    uint32 mask;
    uint8 offset;
    Dio_PortType port;
} Dio_ChannelGroupType;

typedef struct {
    Dio_PortType port_id;
} Dio_PortConfigType;

typedef struct {
    Dio_ChannelType channel_id;
    Dio_PortType port_id;
    uint8 bit_position;
} Dio_ChannelConfigType;

typedef struct {
    const Dio_PortConfigType *ports;
    uint32 port_count;
    const Dio_ChannelConfigType *channels;
    uint32 channel_count;
    boolean dev_error_detect;
    boolean flip_channel_api;
    boolean version_info_api;
} Dio_ConfigType;

#define DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"
extern const DIO_SEC_CONFIG_DATA Dio_ConfigType Dio_Config;
#define DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"

#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"
DIO_SEC_CODE Dio_LevelType Dio_ReadChannel(Dio_ChannelType ChannelId);
DIO_SEC_CODE void Dio_WriteChannel(Dio_ChannelType ChannelId, Dio_LevelType Level);
DIO_SEC_CODE Dio_LevelType Dio_FlipChannel(Dio_ChannelType ChannelId);
DIO_SEC_CODE Dio_PortLevelType Dio_ReadPort(Dio_PortType PortId);
DIO_SEC_CODE void Dio_WritePort(Dio_PortType PortId, Dio_PortLevelType Level);
DIO_SEC_CODE Dio_PortLevelType Dio_ReadChannelGroup(const Dio_ChannelGroupType *ChannelGroupIdPtr);
DIO_SEC_CODE void Dio_WriteChannelGroup(
    const Dio_ChannelGroupType *ChannelGroupIdPtr,
    Dio_PortLevelType Level);
#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"
#endif
"#;

pub(crate) const MOCK_ADC_H: &str = r#"/** @file Minimal external vendor Adc.h MCAL stub for seam verification. */
#ifndef ADC_H
#define ADC_H
#include "Std_Types.h"
#include "MemMap_Version.h"

#define ADC_AR_RELEASE_MAJOR_VERSION 4U
#define ADC_AR_RELEASE_MINOR_VERSION 10U

typedef uint16 Adc_ChannelType;
typedef uint16 Adc_GroupType;
typedef uint16 Adc_ValueGroupType;
typedef uint16 Adc_StreamNumSampleType;
typedef void (*Adc_NotificationFnType)(void);

typedef enum {
    ADC_IDLE = 0u,
    ADC_BUSY = 1u,
    ADC_COMPLETED = 2u,
    ADC_STREAM_COMPLETED = 3u
} Adc_StatusType;

typedef enum {
    ADC_TRIGG_SRC_SW = 0u,
    ADC_TRIGG_SRC_HW = 1u
} Adc_TriggerSourceType;

typedef enum {
    ADC_CONV_MODE_ONESHOT = 0u,
    ADC_CONV_MODE_CONTINUOUS = 1u
} Adc_GroupConvModeType;

typedef enum {
    ADC_ACCESS_MODE_SINGLE = 0u,
    ADC_ACCESS_MODE_STREAMING = 1u
} Adc_GroupAccessModeType;

typedef enum {
    ADC_STREAM_BUFFER_LINEAR = 0u,
    ADC_STREAM_BUFFER_CIRCULAR = 1u
} Adc_StreamBufferModeType;

typedef struct {
    Adc_GroupType group_id;
    const Adc_ChannelType *channels;
    uint16 channel_count;
    Adc_GroupConvModeType conv_mode;
    Adc_GroupAccessModeType access_mode;
    Adc_TriggerSourceType trigg_src;
    Adc_StreamBufferModeType stream_buffer_mode;
    Adc_StreamNumSampleType stream_num_samples;
    Adc_NotificationFnType notification;
} Adc_GroupConfigType;

typedef struct {
    const Adc_GroupConfigType *groups;
    uint16 group_count;
    boolean dev_error_detect;
    boolean deinit_api;
    boolean enable_start_stop_group_api;
    boolean read_group_api;
    boolean grp_notif_capability;
    boolean version_info_api;
} Adc_ConfigType;

#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"
ADC_SEC_CODE void Adc_Init(const Adc_ConfigType *ConfigPtr);
ADC_SEC_CODE void Adc_DeInit(void);
ADC_SEC_CODE Std_ReturnType Adc_SetupResultBuffer(Adc_GroupType Group, Adc_ValueGroupType *DataBufferPtr);
ADC_SEC_CODE void Adc_StartGroupConversion(Adc_GroupType Group);
ADC_SEC_CODE void Adc_StopGroupConversion(Adc_GroupType Group);
ADC_SEC_CODE Std_ReturnType Adc_ReadGroup(Adc_GroupType Group, Adc_ValueGroupType *DataBufferPtr);
ADC_SEC_CODE Adc_StatusType Adc_GetGroupStatus(Adc_GroupType Group);
ADC_SEC_CODE void Adc_EnableGroupNotification(Adc_GroupType Group);
ADC_SEC_CODE void Adc_DisableGroupNotification(Adc_GroupType Group);
#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"
#endif
"#;

pub(crate) const MOCK_PWM_H: &str = r#"/** @file Minimal external vendor Pwm.h MCAL stub for seam verification. */
#ifndef PWM_H
#define PWM_H
#include "Std_Types.h"
#include "MemMap_Version.h"

#define PWM_AR_RELEASE_MAJOR_VERSION 4U
#define PWM_AR_RELEASE_MINOR_VERSION 10U

typedef uint16 Pwm_ChannelType;
typedef uint32 Pwm_PeriodType;

typedef enum {
    PWM_LOW = 0u,
    PWM_HIGH = 1u
} Pwm_OutputStateType;

typedef enum {
    PWM_VARIABLE_PERIOD = 0u,
    PWM_FIXED_PERIOD = 1u,
    PWM_FIXED_PERIOD_SHIFTED = 2u
} Pwm_ChannelClassType;

typedef struct {
    Pwm_ChannelType channel_id;
    Pwm_ChannelClassType channel_class;
    Pwm_PeriodType default_period;
    uint16 default_duty_cycle;
    Pwm_OutputStateType polarity;
    Pwm_OutputStateType idle_state;
} Pwm_ChannelConfigType;

typedef struct {
    const Pwm_ChannelConfigType *channels;
    uint16 channel_count;
    boolean dev_error_detect;
    boolean deinit_api;
    boolean set_duty_cycle_api;
    boolean set_period_and_duty_api;
    boolean set_output_to_idle_api;
    boolean get_output_state_api;
    boolean version_info_api;
} Pwm_ConfigType;

#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"
PWM_SEC_CODE void Pwm_Init(const Pwm_ConfigType *ConfigPtr);
PWM_SEC_CODE void Pwm_DeInit(void);
PWM_SEC_CODE void Pwm_SetDutyCycle(Pwm_ChannelType ChannelNumber, uint16 DutyCycle);
PWM_SEC_CODE void Pwm_SetPeriodAndDuty(Pwm_ChannelType ChannelNumber, Pwm_PeriodType Period, uint16 DutyCycle);
PWM_SEC_CODE void Pwm_SetOutputToIdle(Pwm_ChannelType ChannelNumber);
PWM_SEC_CODE Pwm_OutputStateType Pwm_GetOutputState(Pwm_ChannelType ChannelNumber);
#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"
#endif
"#;

pub(crate) const MOCK_LIN_H: &str = r#"/** @file Minimal external vendor Lin.h MCAL stub for seam verification. */
#ifndef LIN_H
#define LIN_H
#include "Lin_GeneralTypes.h"
#include "MemMap_Version.h"

#ifndef LIN_AR_RELEASE_MAJOR_VERSION
#define LIN_AR_RELEASE_MAJOR_VERSION 4U
#endif
#ifndef LIN_AR_RELEASE_MINOR_VERSION
#define LIN_AR_RELEASE_MINOR_VERSION 10U
#endif

typedef void (*Lin_WakeupNotificationType)(uint32 WakeupSource);

typedef struct {
    uint8 channel_id;
    uint32 baudrate;
    boolean wakeup_support;
    uint32 wakeup_source_mask;
    Lin_WakeupNotificationType wakeup_notification;
} Lin_ChannelConfigType;

typedef struct {
    const Lin_ChannelConfigType *channels;
    uint8 channel_count;
    boolean dev_error_detect;
} Lin_ConfigType;

#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"
LIN_SEC_CODE void Lin_Init(const Lin_ConfigType *Config);
LIN_SEC_CODE void Lin_GetVersionInfo(Std_VersionInfoType *versioninfo);
LIN_SEC_CODE Std_ReturnType Lin_SendFrame(uint8 Channel, const Lin_PduType *PduInfoPtr);
LIN_SEC_CODE Std_ReturnType Lin_GoToSleep(uint8 Channel);
LIN_SEC_CODE Std_ReturnType Lin_GoToSleepInternal(uint8 Channel);
LIN_SEC_CODE Std_ReturnType Lin_Wakeup(uint8 Channel);
LIN_SEC_CODE Std_ReturnType Lin_WakeupInternal(uint8 Channel);
LIN_SEC_CODE Lin_StatusType Lin_GetStatus(uint8 Channel, uint8 **Lin_SduPtr);
LIN_SEC_CODE Std_ReturnType Lin_CheckWakeup(uint8 Channel);
#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"
#endif
"#;

pub(crate) const MOCK_LIN_GENERAL_TYPES_H: &str = r#"/** @file Minimal external vendor Lin_GeneralTypes.h stub for seam verification. */
#ifndef LIN_GENERALTYPES_H
#define LIN_GENERALTYPES_H
#include "Std_Types.h"

#define LIN_AR_RELEASE_MAJOR_VERSION 4U
#define LIN_AR_RELEASE_MINOR_VERSION 10U

typedef uint8 Lin_FramePidType;
typedef uint8 Lin_FrameDlType;

typedef enum {
    LIN_ENHANCED_CS = 0u,
    LIN_CLASSIC_CS = 1u
} Lin_FrameCsModelType;

typedef enum {
    LIN_FRAMERESPONSE_TX = 0u,
    LIN_FRAMERESPONSE_RX = 1u,
    LIN_FRAMERESPONSE_IGNORE = 2u
} Lin_FrameResponseType;

typedef struct {
    Lin_FramePidType Pid;
    Lin_FrameCsModelType Cs;
    Lin_FrameResponseType Drc;
    Lin_FrameDlType Dl;
    uint8 *SduPtr;
} Lin_PduType;

typedef enum {
    LIN_NOT_OK = 0u,
    LIN_TX_OK = 1u,
    LIN_TX_BUSY = 2u,
    LIN_TX_HEADER_ERROR = 3u,
    LIN_TX_ERROR = 4u,
    LIN_RX_OK = 5u,
    LIN_RX_BUSY = 6u,
    LIN_RX_ERROR = 7u,
    LIN_RX_NO_RESPONSE = 8u,
    LIN_OPERATIONAL = 9u,
    LIN_CH_SLEEP = 10u
} Lin_StatusType;

typedef enum {
    LINTRCV_TRCV_MODE_NORMAL = 0u,
    LINTRCV_TRCV_MODE_STANDBY = 1u,
    LINTRCV_TRCV_MODE_SLEEP = 2u
} LinTrcv_TrcvModeType;

typedef enum {
    LINTRCV_WUMODE_ENABLE = 0u,
    LINTRCV_WUMODE_DISABLE = 1u,
    LINTRCV_WUMODE_CLEAR = 2u
} LinTrcv_TrcvWakeupModeType;

typedef enum {
    LINTRCV_WU_ERROR = 0u,
    LINTRCV_WU_NOT_SUPPORTED = 1u,
    LINTRCV_WU_BY_BUS = 2u,
    LINTRCV_WU_BY_PIN = 3u,
    LINTRCV_WU_INTERNALLY = 4u,
    LINTRCV_WU_RESET = 5u,
    LINTRCV_WU_POWER_ON = 6u
} LinTrcv_TrcvWakeupReasonType;
#endif
"#;

pub(crate) fn populate_base_sdk(sdk_root: &Path) {
    for rel_dir in [
        "include",
        "mcal/Can/include",
        "mcal/Dio/include",
        "startup",
        "linker",
        "cmake",
    ] {
        fs::create_dir_all(sdk_root.join(rel_dir)).unwrap();
    }

    for (rel_path, content) in [
        (
            "include/Platform_Types.h",
            documented_header("Platform_Types.h", platform_types_header(4, 10)).as_str(),
        ),
        ("startup/startup_mock.c", "void Reset_Handler(void) {}\n"),
        ("startup/irq_vectors.S", "/* mock vector table */\n"),
        (
            "linker/linker.ld",
            "MEMORY { FLASH (rx) : ORIGIN = 0x00400000, LENGTH = 2M }\n",
        ),
        (
            "cmake/chip_toolchain.cmake",
            "# Mock chip toolchain fragment\n",
        ),
    ] {
        fs::write(sdk_root.join(rel_path), content).unwrap();
    }
}

/// Populate a full vendor-neutral mock external chip SDK containing all R24-11 MCAL headers.
pub(crate) fn populate_full_mcal_mock_sdk(sdk_root: &Path) {
    populate_base_sdk(sdk_root);
    for rel_dir in [
        "mcal/Fls/include",
        "mcal/Gpt/include",
        "mcal/Wdg/include",
        "mcal/Adc/include",
        "mcal/Pwm/include",
        "mcal/Lin/include",
    ] {
        fs::create_dir_all(sdk_root.join(rel_dir)).unwrap();
    }

    for (rel_path, content) in [
        ("include/Compiler.h", mock_compiler_header("").as_str()),
        (
            "mcal/Can/include/Can.h",
            can_header("", CAN_VERSION_DEFAULTS).as_str(),
        ),
        ("mcal/Fls/include/Fls.h", MOCK_FLS_H),
        ("mcal/Gpt/include/Gpt.h", MOCK_GPT_H),
        ("mcal/Wdg/include/Wdg.h", MOCK_WDG_H),
        ("mcal/Dio/include/Dio.h", MOCK_DIO_H),
        ("mcal/Adc/include/Adc.h", MOCK_ADC_H),
        ("mcal/Pwm/include/Pwm.h", MOCK_PWM_H),
        ("mcal/Lin/include/Lin.h", MOCK_LIN_H),
    ] {
        fs::write(sdk_root.join(rel_path), content).unwrap();
    }
}
