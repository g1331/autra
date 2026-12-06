/*
 * FreeRTOS Kernel V11.3.1
 * Copyright 2020 Cambridge Consultants Ltd.
 *
 * SPDX-License-Identifier: MIT
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * https://www.FreeRTOS.org
 * https://github.com/FreeRTOS
 *
 */


#ifndef PORTMACRO_H
#define PORTMACRO_H

/* *INDENT-OFF* */
#ifdef __cplusplus
    extern "C" {
#endif
/* *INDENT-ON* */

#include <limits.h>
#include <stdint.h>

/*-----------------------------------------------------------
 * Port specific definitions.
 *
 * The settings in this file configure FreeRTOS correctly for the
 * given hardware and compiler.
 *
 * These settings should not be altered.
 *-----------------------------------------------------------
 */

/* Type definitions. */
#define portCHAR                 char
#define portFLOAT                float
#define portDOUBLE               double
#define portLONG                 long
#define portSHORT                short
#define portSTACK_TYPE           size_t

#define portPOINTER_SIZE_TYPE    size_t

typedef portSTACK_TYPE StackType_t;
typedef long long BaseType_t;
typedef unsigned long long UBaseType_t;

#if configTICK_TYPE_WIDTH_IN_BITS != TICK_TYPE_WIDTH_32_BITS
#error The controlled POSIX target requires a 32-bit FreeRTOS tick.
#endif
typedef uint32_t TickType_t;
#define portMAX_DELAY ((TickType_t)UINT32_MAX)
#define portTICK_TYPE_IS_ATOMIC    1

/*-----------------------------------------------------------*/

/* Architecture specifics. */
#define portSTACK_GROWTH                   ( -1 )
/* MR12 RULE 2.5 VIOLATION: Retain the fixed kernel/port selection interface; optional consumers vary by program. */
#define portTICK_PERIOD_MS                 ((TickType_t)1000u / configTICK_RATE_HZ)
#define portBYTE_ALIGNMENT                 8
/*-----------------------------------------------------------*/

/* The single native dispatcher owns all simulated ISR bodies. */
#define portINTERRUPT_YIELD                        0u
#define portINTERRUPT_TICK                         1u

extern volatile BaseType_t xInsideInterrupt;
extern void vPortGenerateSimulatedInterrupt(uint32_t interrupt);
extern void Os_PosixPostInterrupt(uint32_t interrupt);
extern void vPortSetInterruptHandler(uint32_t interrupt, uint32_t (*handler)(void));
#define portYIELD() vPortGenerateSimulatedInterrupt(portINTERRUPT_YIELD)
/* MR12 RULE 2.5 VIOLATION: Retain the fixed kernel/port selection interface; optional consumers vary by program. */
#define portEND_SWITCHING_ISR(requested) return (requested)
/* MR12 RULE 2.5 VIOLATION: Retain the fixed kernel/port selection interface; optional consumers vary by program. */
#define portYIELD_FROM_ISR(requested) portEND_SWITCHING_ISR(requested)
#define portSOFTWARE_BARRIER() \
    do { \
        while (__atomic_load_n(&xInsideInterrupt, __ATOMIC_SEQ_CST) != pdFALSE) { \
        } \
    } while (false)
/*-----------------------------------------------------------*/

/* A park signal is masked only while the native gate is owned. */
extern void vPortEnterCritical(void);
extern void vPortExitCritical(void);
extern UBaseType_t xPortSetInterruptMask(void);
extern void vPortClearInterruptMask(UBaseType_t mask);
#define portSET_INTERRUPT_MASK_FROM_ISR() xPortSetInterruptMask()
#define portCLEAR_INTERRUPT_MASK_FROM_ISR(mask) vPortClearInterruptMask(mask)
#define portDISABLE_INTERRUPTS() vPortEnterCritical()
/* MR12 RULE 2.5 VIOLATION: Retain the fixed kernel/port selection interface; optional consumers vary by program. */
#define portENABLE_INTERRUPTS() vPortExitCritical()
#define portENTER_CRITICAL() vPortEnterCritical()
#define portEXIT_CRITICAL() vPortExitCritical()

extern void vPortCloseRunningThread(void *task, volatile BaseType_t *pending_yield);
extern void vPortDeleteThread(void *task);
#define portPRE_TASK_DELETE_HOOK(task, pending) vPortCloseRunningThread((task), (pending))
#define portCLEAN_UP_TCB(task) vPortDeleteThread(task)
/*-----------------------------------------------------------*/

#define portTASK_FUNCTION_PROTO(function, parameters) void function(void *parameters)
#define portTASK_FUNCTION(function, parameters) void function(void *parameters)
/*-----------------------------------------------------------*/

/* The gate, park acknowledgement and dispatcher handoff impose ordering. */
#define portMEMORY_BARRIER() __asm__ volatile("" ::: "memory")

/* *INDENT-OFF* */
#ifdef __cplusplus
    }
#endif
/* *INDENT-ON* */

#endif /* PORTMACRO_H */
