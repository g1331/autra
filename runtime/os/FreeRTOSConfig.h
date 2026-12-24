/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      FreeRTOSConfig.h
 *  @module    Os  (OS / Runtime)
 *  @brief     FreeRTOS kernel configuration: static allocation, 1 kHz tick, 32
 *             priorities.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_FREERTOS_CONFIG_H
#define AUTOSAR_FREERTOS_CONFIG_H
#include "Autra_Compiler.h"
#include "Platform_Types.h"
#define configUSE_PREEMPTION                    1
#define configUSE_TIME_SLICING                  0
#define configUSE_PORT_OPTIMISED_TASK_SELECTION 0
#define configOS_REQUEST_FIFO                   1
void Os_BackendOnSwitch(void);
void Os_BackendBeforeSelect(const void *current, const void *next);
#define traceOS_TASK_SELECTED(current, next) Os_BackendBeforeSelect((current), (next))
#define traceTASK_SWITCHED_IN()              Os_BackendOnSwitch()
#define configUSE_IDLE_HOOK                  1
#define configUSE_TICK_HOOK                  1
/* MR12 RULE 2.5 VIOLATION: the native configuration retains its published kernel tick-rate macro.
 */
#define configTICK_RATE_HZ            1000
#define configMAX_PRIORITIES          32u
#define configMINIMAL_STACK_SIZE      512
#define configMAX_TASK_NAME_LEN       16u
#define configTICK_TYPE_WIDTH_IN_BITS TICK_TYPE_WIDTH_32_BITS
/* List sentinels have the same complete type as every traversed list item. */
#define configUSE_MINI_LIST_ITEM              0
#define configSUPPORT_STATIC_ALLOCATION       1
#define configSUPPORT_DYNAMIC_ALLOCATION      0
#define configUSE_TIMERS                      0
#define configUSE_MUTEXES                     0
#define configUSE_TASK_NOTIFICATIONS          1
#define configTASK_NOTIFICATION_ARRAY_ENTRIES 1u
#define configUSE_TRACE_FACILITY              1
#define configCHECK_FOR_STACK_OVERFLOW        0
#define configUSE_CO_ROUTINES                 0
#define INCLUDE_vTaskSuspend                  1
#define INCLUDE_vTaskPrioritySet              1
#define INCLUDE_uxTaskPriorityGet             1
#define INCLUDE_vTaskDelay                    0
#define INCLUDE_vTaskDelete                   0
#define INCLUDE_xTaskGetCurrentTaskHandle     1
#define INCLUDE_eTaskGetState                 1
#define INCLUDE_xTaskGetHandle                1
AUTRA_NORETURN void Os_BackendAssert(const char *file, sint32 line);
#define configASSERT(x)                           \
    do                                            \
    {                                             \
        if (!(x))                                 \
        {                                         \
            Os_BackendAssert(__FILE__, __LINE__); \
        }                                         \
    } while (FALSE)
#endif
