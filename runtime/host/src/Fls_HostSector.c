/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fls_HostSector.c
 *  @module    Fls  (Host / Simulation Adapter)
 *  @brief     Raw file and RAM mirror for the controlled virtual NOR flash.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fls_HostSector.h"

#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <fcntl.h>
#include <sys/stat.h>
#ifdef _WIN32
#include <io.h>
#else
#include <unistd.h>
#endif
#include "SchM_Fls.h"

/* ============================================================================
 *  [02] PRIVATE MACROS
 * ============================================================================ */

#define FLS_HOST_ERASED_16                                                                                    \
    FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED,     \
        FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, \
        FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED, FLS_HOST_ERASED

/* ============================================================================
 *  [03] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    boolean armed;     /**< Active for the current mutation. */
    uint32  remaining; /**< Committed bytes left before the test cut. */
} Fls_HostCutType;

/* ============================================================================
 *  [04] PRIVATE DATA
 * ============================================================================ */

static boolean cut_armed;         /**< A test cut is armed; protected by FLS_STATE. */
static uint32  bytes_until_cut;   /**< Countdown protected by FLS_STATE. */
static uint8  *interrupted_image; /**< RAM-only mirror borrowed across a simulated power cycle. */
static uint32  image_size;        /**< Size of the last successful open, including across a test cut. */

/* ============================================================================
 *  [05] PRIVATE FUNCTIONS
 * ============================================================================ */

static FILE *
Fls_Prv_CreateImage(const char *path)
{
#ifdef _WIN32
    const int fd = _open(path, _O_WRONLY | _O_CREAT | _O_EXCL | _O_BINARY, _S_IREAD | _S_IWRITE);
#else
    const int fd = open(path, O_WRONLY | O_CREAT | O_EXCL, S_IRUSR | S_IWUSR);
#endif
    if (fd < 0)
    {
        return NULL;
    }
#ifdef _WIN32
    FILE *file = _fdopen(fd, "wb");
#else
    FILE *file = fdopen(fd, "wb");
#endif
    if (file == NULL)
    {
#ifdef _WIN32
        (void)_close(fd);
#else
        (void)close(fd);
#endif
    }
    return file;
}

static boolean
can_program(const uint8 *current, const uint8 *source, uint32 length)
{
    boolean valid = TRUE;
    for (uint32 i = 0u; (i < length) && valid; ++i)
    {
        valid = (current[i] & source[i]) == source[i];
    }
    return valid;
}

static int
seek_offset(FILE *file, uint32 offset)
{
#if defined(_WIN32)
    return _fseeki64(file, (sint64)offset, SEEK_SET);
#else
    return fseek(file, (long)offset, SEEK_SET);
#endif
}

static boolean
write_erased(FILE *file, uint32 length)
{
    static const uint8 erased[128] = {
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
        FLS_HOST_ERASED_16,
    };
    boolean written = TRUE;
    while ((length != 0u) && written)
    {
        const uint32 capacity  = (uint32)sizeof(erased);
        const uint32 chunk     = (length < capacity) ? length : capacity;
        written                = fwrite(erased, 1u, chunk, file) == chunk;
        length                -= chunk;
    }
    return written;
}

static boolean
persist(const char *path, const uint8 *bytes, uint32 offset, uint32 length)
{
    boolean written = TRUE;
    if ((path != NULL_PTR) && (length != 0u))
    {
        FILE *file = fopen(path, "r+b");
        written    = FALSE;
        if (file != NULL)
        {
            if (seek_offset(file, offset) == 0)
            {
                written =
                    (bytes == NULL_PTR) ? write_erased(file, length) : (fwrite(bytes, 1u, length, file) == length);
            }
            if (fclose(file) != 0)
            {
                written = FALSE;
            }
        }
    }
    return written;
}

static Fls_HostCutType
take_cut(void)
{
    SchM_Enter_Fls_FLS_STATE();
    const Fls_HostCutType cut = {cut_armed, bytes_until_cut};
    cut_armed                 = FALSE;
    SchM_Exit_Fls_FLS_STATE();
    return cut;
}

static void
retain_cut(uint32 remaining)
{
    SchM_Enter_Fls_FLS_STATE();
    /* An injection made during this step applies to the next mutation. */
    if (!cut_armed)
    {
        cut_armed       = TRUE;
        bytes_until_cut = remaining;
    }
    SchM_Exit_Fls_FLS_STATE();
}

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

void
Fls_HostInjectPowerLossAfterBytes(uint32 remaining_bytes)
{
    SchM_Enter_Fls_FLS_STATE();
    cut_armed       = TRUE;
    bytes_until_cut = remaining_bytes;
    SchM_Exit_Fls_FLS_STATE();
}

Std_ReturnType
Fls_HostSectorOpen(const Fls_StorageType *storage, uint32 size)
{
    const char    *path   = storage->backing_file;
    uint8         *image  = storage->image;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_Fls_FLS_STATE();
    cut_armed = FALSE;
    SchM_Exit_Fls_FLS_STATE();
    if (path == NULL_PTR)
    {
        if ((image != interrupted_image) || (size != image_size))
        {
            (void)memset(image, FLS_HOST_ERASED, size);
        }
        result = E_OK;
    }
    else
    {
        FILE *file = fopen(path, "rb");
        if (file != NULL)
        {
            if ((fread(image, 1u, size, file) == size) && (fgetc(file) == EOF) && (ferror(file) == 0))
            {
                result = E_OK;
            }
        }
        else if (errno == ENOENT)
        {
            file = Fls_Prv_CreateImage(path);
            if (file != NULL)
            {
                (void)memset(image, FLS_HOST_ERASED, size);
                if (fwrite(image, 1u, size, file) == size)
                {
                    result = E_OK;
                }
            }
        }
        else
        {
            /* Preserve existing data on access failure. */
        }
        if ((file != NULL) && (fclose(file) != 0))
        {
            result = E_NOT_OK;
        }
    }
    interrupted_image = NULL_PTR;
    if (result == E_OK)
    {
        image_size = size;
    }
    return result;
}

Fls_HostResultType
Fls_HostSectorCommit(const Fls_StorageType *storage, uint32 offset, const uint8 *source, uint32 length)
{
    const char           *path      = storage->backing_file;
    uint8                *image     = storage->image;
    uint8                *target    = &image[offset];
    const Fls_HostCutType injection = take_cut();
    const boolean         cut       = injection.armed && (injection.remaining <= length);
    const uint32          count     = cut ? injection.remaining : length;
    Fls_HostResultType    result;
    if ((source != NULL_PTR) && !can_program(target, source, count))
    {
        result = FLS_HOST_FAILED;
    }
    else if (!persist(path, source, offset, count))
    {
        result = FLS_HOST_MEDIA_FAILED;
    }
    else
    {
        if (source == NULL_PTR)
        {
            (void)memset(target, FLS_HOST_ERASED, count);
        }
        else
        {
            (void)memcpy(target, source, count);
        }
        result = FLS_HOST_COMMITTED;
        if (cut)
        {
            if (path == NULL_PTR)
            {
                interrupted_image = image;
            }
            result = FLS_HOST_POWER_LOSS;
        }
    }
    if (injection.armed && (result != FLS_HOST_POWER_LOSS))
    {
        const uint32 committed = (result == FLS_HOST_COMMITTED) ? count : 0u;
        retain_cut(injection.remaining - committed);
    }
    return result;
}
