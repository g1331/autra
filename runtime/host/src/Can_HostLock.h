/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can_HostLock.h
 *  @module    Can  (Host / Simulation Adapter)
 *  @brief     Host driver lock and per-module strict exclusive areas.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CAN_HOSTLOCK_H
#define CAN_HOSTLOCK_H

/* ============================================================================
 *  [01] PRIVATE TYPES
 * ============================================================================ */

/* Strict SchM areas, one per module; the driver uses Can_Lock. Each
 * protects its module's data only: a thread holding one that enters any area terminates the ECU
 * with status 134. Exit must match the current thread's exact area, including the driver lock. */
typedef enum
{
    CAN_HOST_AREA_DET = 0,
    CAN_HOST_AREA_CANIF,
    CAN_HOST_AREA_SCHM_MODE,
    CAN_HOST_AREA_PDUR,
    CAN_HOST_AREA_LSDUR,
    CAN_HOST_AREA_COM,
    CAN_HOST_AREA_CANTP,
    CAN_HOST_AREA_DCM,
    CAN_HOST_AREA_COMM,
    CAN_HOST_AREA_BSWM,
    CAN_HOST_AREA_BUSSM,
    CAN_HOST_AREA_FEE,
    CAN_HOST_AREA_MEMACC,
    CAN_HOST_AREA_NVM,
    CAN_HOST_AREA_DEM,
    CAN_HOST_AREA_CANSM,
    CAN_HOST_AREA_CANNM,
    CAN_HOST_AREA_OSEKNM,
    CAN_HOST_AREA_NM,
    CAN_HOST_AREA_FLS,
    CAN_HOST_AREA_GPT,
    CAN_HOST_AREA_ECUM,
    CAN_HOST_AREA_WDGM,
    CAN_HOST_AREA_WDG,
    CAN_HOST_AREA_CANTRCV,
    CAN_HOST_AREA_DIO,
    CAN_HOST_AREA_ADC,
    CAN_HOST_AREA_PWM,
    CAN_HOST_AREA_IOHWAB,
    CAN_HOST_AREA_LIN,
    CAN_HOST_AREA_LINTRCV,
    CAN_HOST_AREA_LINIF,
    CAN_HOST_AREA_LINSM,
    CAN_HOST_AREA_RTE,
#if (AUTRA_HOST_FIM == 1)
    CAN_HOST_AREA_FIM,
#endif
    CAN_HOST_AREA_XCP,
    CAN_HOST_AREA_COUNT
} Can_HostAreaType;

/* ============================================================================
 *  [02] PRIVATE FUNCTIONS
 * ============================================================================ */

void Can_Lock(void);

void Can_Unlock(void);

void Can_HostAreaEnter(Can_HostAreaType area);

void Can_HostAreaExit(Can_HostAreaType area);

#endif
