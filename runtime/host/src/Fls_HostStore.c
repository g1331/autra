/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fls_HostStore.c
 *  @module    Fls  (Host / Simulation Adapter)
 *  @brief     Atomic checkpoints of the host Fls RAM image.
 *  @details   The ECU owner serializes checkpoints of the process image.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif

#ifdef _WIN32
/* Exclude RPC headers that declare their own boolean type. */
#define WIN32_LEAN_AND_MEAN
#endif

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fls_HostStoreControl.h"
#include "Fls_HostSector.h"
#include "Ecu_ProfileConfig.h"
#if defined(DCM_RESTART_SUPPORT) && (DCM_RESTART_SUPPORT == STD_ON)
#include "Dcm_Externals.h"
#endif

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#include <io.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif

/* ============================================================================
 *  [02] PRIVATE MACROS
 * ============================================================================ */

#define FLS_IMAGE_NAME "host_fee_image.bin"

/* ============================================================================
 *  [03] PRIVATE DATA
 * ============================================================================ */

static const char
    *store_directory;      /**< Borrowed process-lifetime directory or NULL for volatile storage. */
static uint8 *store_image; /**< Generated process image selected by the startup task. */
static uint32 store_size;  /**< Configured byte length of the process image. */
static char   store_path[4096]; /**< Resolved image path, set before processing jobs. */
static char   store_temp[sizeof(store_path)]; /**< Scratch path for the serialized checkpoint. */

/* ============================================================================
 *  [04] PRIVATE FUNCTIONS
 * ============================================================================ */

static void report(const char *status)
{
    (void)fprintf(stderr, "host-emulated-nv-store: %s\n", status);
}

static FILE *open_temp(char *path, size_t capacity)
{
#ifdef _WIN32
    if ((strlen(store_directory) >= (MAX_PATH - 14u)) || (capacity < MAX_PATH) ||
        (GetTempFileNameA(store_directory, "fee", 0u, path) == 0u))
    {
        return NULL;
    }
    return fopen(path, "wb");
#else
    const int length = snprintf(path, capacity, "%s/.host_fee_image.XXXXXX", store_directory);
    if ((length < 0) || ((size_t)length >= capacity))
    {
        path[0] = '\0';
        return NULL;
    }
    const int fd = mkstemp(path);
    if (fd < 0)
    {
        path[0] = '\0';
        return NULL;
    }
    FILE *file = fdopen(fd, "wb");
    if (file == NULL)
    {
        (void)close(fd);
    }
    return file;
#endif
}

static int sync_file(FILE *file)
{
#ifdef _WIN32
    intptr_t handle = _get_osfhandle(_fileno(file));
    return (handle != -1) && (FlushFileBuffers((HANDLE)handle) != 0);
#else
    return fsync(fileno(file)) == 0;
#endif
}

static int publish(const char *temp, const char *destination)
{
#ifdef _WIN32
    return MoveFileExA(temp, destination, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
#else
    const int dir = open(store_directory, O_RDONLY);
    if (dir < 0)
    {
        return 0;
    }
    const int saved  = (rename(temp, destination) == 0) && (fsync(dir) == 0);
    const int closed = close(dir);
    return saved && (closed == 0);
#endif
}

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

void Fls_HostStoreDirectory(const char *directory)
{
    store_directory = directory;
}

void Fls_HostStoreLoad(uint8 *image, uint32 size)
{
    store_image = image;
    store_size  = size;
    if (store_directory != NULL_PTR)
    {
        const int length =
            snprintf(store_path, sizeof(store_path), "%s/" FLS_IMAGE_NAME, store_directory);
        if ((length < 0) || ((size_t)length >= sizeof(store_path)))
        {
            store_path[0] = '\0';
            report("directory path too long");
        }
        else
        {
            FILE *file = fopen(store_path, "rb");
            if (file != NULL)
            {
                const boolean loaded = (fread(image, 1u, size, file) == size) &&
                    (fgetc(file) == EOF) && (ferror(file) == 0);
                const int closed = fclose(file);
                if (!loaded || (closed != 0))
                {
                    (void)memset(image, FLS_HOST_ERASED, size);
                    report("invalid image size or read failure; using erased flash");
                }
            }
            else if (errno != ENOENT)
            {
                report("image open failed; using erased flash");
            }
            else
            {
                /* Fls_Init already initialized this image to the erased value. */
            }
        }
    }
}

Std_ReturnType Fls_HostStoreCommit(void)
{
    if (store_directory == NULL)
    {
        return E_OK;
    }
#if defined(FLS_HOST_STORE_TESTS) && (FLS_HOST_STORE_TESTS == STD_ON)
    if (getenv("AUTRA_TEST_NV_STORE_WRITE_FAILURE") != NULL)
    {
        report("injected image write failure");
        return E_NOT_OK;
    }
#endif
    store_temp[0] = '\0';
    FILE *file    = (store_path[0] != '\0') ? open_temp(store_temp, sizeof(store_temp)) : NULL;
    if (file != NULL)
    {
        const int written = (fwrite(store_image, 1u, store_size, file) == store_size) &&
            (fflush(file) == 0) && sync_file(file);
        const int closed = fclose(file);
        if (written && (closed == 0) && publish(store_temp, store_path))
        {
            store_temp[0] = '\0';
            return E_OK;
        }
    }
    if (store_temp[0] != '\0')
    {
        (void)remove(store_temp);
        store_temp[0] = '\0';
    }
    report("image commit failed");
    return E_NOT_OK;
}

#if defined(DCM_RESTART_SUPPORT) && (DCM_RESTART_SUPPORT == STD_ON)
/* Independent retained RAM mailbox. Host instances exchange a versioned,
 * big-endian record, never an ABI-dependent dump of the native structure. */
static Dcm_ProgConditionsType mailbox; /**< Volatile profile, survives Dcm_Init. */
static int                    mailbox_path(char *path, size_t capacity)
{
    const int n = snprintf(path, capacity, "%s/dcm_prog.bin", store_directory);
    return (n > 0) && ((size_t)n < capacity);
}
static uint8 mailbox_check(const uint8 *data)
{
    uint8 check = 0xa5u;
    for (size_t i = 0u; i < 10u; ++i)
    {
        check ^= data[i];
    }
    return check;
}
Std_ReturnType Dcm_SetProgConditions(
    Dcm_OpStatusType              OpStatus,
    const Dcm_ProgConditionsType *ProgConditions)
{
    if ((ProgConditions == NULL_PTR) || (OpStatus != DCM_INITIAL))
    {
        return E_NOT_OK;
    }
    if (store_directory == NULL_PTR)
    {
        mailbox = *ProgConditions;
        return E_OK;
    }
    char path[sizeof(store_path)];
    if (!mailbox_path(path, sizeof(path)))
    {
        return E_NOT_OK;
    }
    if (ProgConditions->Sid == 0u)
    {
        return ((remove(path) == 0) || (errno == ENOENT)) ? E_OK : E_NOT_OK;
    }
    uint8 data[11] = {
        1u,
        (uint8)(ProgConditions->ConnectionId >> 8u),
        (uint8)ProgConditions->ConnectionId,
        (uint8)(ProgConditions->TesterAddress >> 8u),
        (uint8)ProgConditions->TesterAddress,
        ProgConditions->Sid,
        ProgConditions->SubFncId,
        ProgConditions->ReprogrammingRequest,
        ProgConditions->ApplUpdated,
        ProgConditions->ResponseRequired,
        0u};
    data[10]                       = mailbox_check(data);
    char  temp[sizeof(store_path)] = {0};
    FILE *file                     = open_temp(temp, sizeof(temp));
    if (file != NULL_PTR)
    {
        const int written = (fwrite(data, 1u, sizeof(data), file) == sizeof(data)) &&
            (fflush(file) == 0) && sync_file(file);
        const int closed = fclose(file);
        if (written && (closed == 0) && publish(temp, path))
        {
            return E_OK;
        }
    }
    if (temp[0] != 0)
    {
        (void)remove(temp);
    }
    report("programming handoff commit failed");
    return E_NOT_OK;
}

Dcm_EcuStartModeType Dcm_GetProgConditions(Dcm_ProgConditionsType *ProgConditions)
{
    if (ProgConditions == NULL_PTR)
    {
        return DCM_COLD_START;
    }
    if (store_directory == NULL_PTR)
    {
        *ProgConditions = mailbox;
        return mailbox.Sid == 0u ? DCM_COLD_START : DCM_WARM_START;
    }
    char path[sizeof(store_path)];
    if (!mailbox_path(path, sizeof(path)))
    {
        return DCM_COLD_START;
    }
    FILE *file = fopen(path, "rb");
    if (file == NULL_PTR)
    {
        if (errno != ENOENT)
        {
            report("programming handoff open failed");
        }
        return DCM_COLD_START;
    }
    uint8     data[11];
    const int complete = (fread(data, 1u, sizeof(data), file) == sizeof(data)) &&
        (fgetc(file) == EOF) && !ferror(file);
    const int closed = fclose(file);
    if (!complete || (closed != 0) || (data[0] != 1u) || (data[7] > 1u) || (data[8] > 1u) ||
        (data[9] > 1u) || (mailbox_check(data) != data[10]))
    {
        report("invalid programming handoff");
        return DCM_COLD_START;
    }
    *ProgConditions = (Dcm_ProgConditionsType){
        (uint16)((data[1] * 256u) + data[2]),
        (uint16)((data[3] * 256u) + data[4]),
        data[5],
        data[6],
        data[7] != 0u,
        data[8] != 0u,
        data[9] != 0u};
    return DCM_WARM_START;
}
#endif
