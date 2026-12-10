/** @file Atomic checkpoints of the host Fls RAM image.
 * The ECU owner serializes checkpoints of the process image.
 */

#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif

#ifdef _WIN32
/* Exclude RPC headers that declare their own boolean type. */
#define WIN32_LEAN_AND_MEAN
#endif

/* === Includes =========================================================== */
#include "Fls_HostStoreControl.h"
#include "Fls_HostSector.h"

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

/* === Private Macros ===================================================== */
#define FLS_IMAGE_NAME "host_fee_image.bin"

/* === Private Data ======================================================= */
static const char
    *store_directory;      /**< Borrowed process-lifetime directory or NULL for volatile storage. */
static uint8 *store_image; /**< Generated process image selected by the startup task. */
static uint32 store_size;  /**< Configured byte length of the process image. */
static char store_path[4096];               /**< Resolved image path, set before processing jobs. */
static char store_temp[sizeof(store_path)]; /**< Scratch path for the serialized checkpoint. */

/* === Private Functions ================================================== */
static void report(const char *status)
{
    (void)fprintf(stderr, "host-emulated-nv-store: %s\n", status);
}

static FILE *open_temp(char *path, size_t capacity)
{
#ifdef _WIN32
    if ((strlen(store_directory) >= (MAX_PATH - 14u)) || (capacity < MAX_PATH) ||
        (GetTempFileNameA(store_directory, "fee", 0u, path) == 0u)) {
        return NULL;
    }
    return fopen(path, "wb");
#else
    const int length = snprintf(path, capacity, "%s/.host_fee_image.XXXXXX", store_directory);
    if ((length < 0) || ((size_t)length >= capacity)) {
        path[0] = '\0';
        return NULL;
    }
    const int fd = mkstemp(path);
    if (fd < 0) {
        path[0] = '\0';
        return NULL;
    }
    FILE *file = fdopen(fd, "wb");
    if (file == NULL) {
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

static int publish(const char *temp)
{
#ifdef _WIN32
    return MoveFileExA(temp, store_path, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
#else
    const int dir = open(store_directory, O_RDONLY);
    if (dir < 0) {
        return 0;
    }
    const int saved = (rename(temp, store_path) == 0) && (fsync(dir) == 0);
    const int closed = close(dir);
    return saved && (closed == 0);
#endif
}

/* === Public Functions & Callbacks ======================================= */
void Fls_HostStoreDirectory(const char *directory) { store_directory = directory; }

void Fls_HostStoreLoad(uint8 *image, uint32 size)
{
    store_image = image;
    store_size = size;
    if (store_directory != NULL_PTR) {
        const int length =
            snprintf(store_path, sizeof(store_path), "%s/" FLS_IMAGE_NAME, store_directory);
        if ((length < 0) || ((size_t)length >= sizeof(store_path))) {
            store_path[0] = '\0';
            report("directory path too long");
        } else {
            FILE *file = fopen(store_path, "rb");
            if (file != NULL) {
                const boolean loaded = (fread(image, 1u, size, file) == size) &&
                    (fgetc(file) == EOF) && (ferror(file) == 0);
                const int closed = fclose(file);
                if (!loaded || (closed != 0)) {
                    (void)memset(image, FLS_HOST_ERASED, size);
                    report("invalid image size or read failure; using erased flash");
                }
            } else if (errno != ENOENT) {
                report("image open failed; using erased flash");
            } else {
                /* Fls_Init already initialized this image to the erased value. */
            }
        }
    }
}

Std_ReturnType Fls_HostStoreCommit(void)
{
    if (store_directory == NULL) {
        return E_OK;
    }
#if defined(FLS_HOST_STORE_TESTS) && (FLS_HOST_STORE_TESTS == STD_ON)
    if (getenv("AUTRA_TEST_NV_STORE_WRITE_FAILURE") != NULL) {
        report("injected image write failure");
        return E_NOT_OK;
    }
#endif
    store_temp[0] = '\0';
    FILE *file = (store_path[0] != '\0') ? open_temp(store_temp, sizeof(store_temp)) : NULL;
    if (file != NULL) {
        const int written = (fwrite(store_image, 1u, store_size, file) == store_size) &&
            (fflush(file) == 0) && sync_file(file);
        const int closed = fclose(file);
        if (written && (closed == 0) && publish(store_temp)) {
            store_temp[0] = '\0';
            return E_OK;
        }
    }
    if (store_temp[0] != '\0') {
        (void)remove(store_temp);
        store_temp[0] = '\0';
    }
    report("image commit failed");
    return E_NOT_OK;
}
