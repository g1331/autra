/** @file File provider for host-emulated-nv-store. */
#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include "Fee_HostStorage.h"
#include "Fee_HostStoreControl.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
/* Exclude RPC headers that declare their own boolean type. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <io.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif

#define FEE_IMAGE_NAME   "host_fee_image.bin"
#define FEE_HEADER_BYTES 16u

static const char
    *store_directory;      /**< Borrowed process-lifetime directory or NULL for volatile storage. */
static uint8 *store_image; /**< Generated process image selected by the startup task. */
static uint32 store_size;  /**< Configured byte length of the process image. */
static uint8 store_header[FEE_HEADER_BYTES] =
    {'A', 'U', 'T', 'R', 'A', 'F', 'E', 'E', 1u}; /**< Magic, version and layout fingerprint
                                                     serialized in little-endian order. */
static char store_path[4096]; /**< Resolved image path, set before processing jobs. */

void Fee_HostStoreDirectory(const char *directory) { store_directory = directory; }

static void report(const char *status)
{
    (void)fprintf(stderr, "host-emulated-nv-store: %s\n", status);
}

void Fee_HostStoreLoad(uint8 *image, uint32 size, uint32 layout)
{
    store_image = image;
    store_size = size;
    memset(image, 0, size);
    if (store_directory != NULL) {
        uint8 header[FEE_HEADER_BYTES];
        const int length =
            snprintf(store_path, sizeof(store_path), "%s/" FEE_IMAGE_NAME, store_directory);
        if ((length < 0) || ((size_t)length >= sizeof(store_path))) {
            store_path[0] = '\0';
            report("directory path too long");
            return;
        }
        for (uint32 i = 0u; i < 4u; ++i) {
            store_header[12u + i] = (uint8)(layout >> (8u * i));
        }
        FILE *file = fopen(store_path, "rb");
        if (file == NULL) {
            report(
                (errno == ENOENT) ? "no image; using ROM defaults"
                                  : "image open failed; using ROM defaults");
            return;
        }
        const char *error = NULL;
        if (fread(header, 1u, sizeof(header), file) != sizeof(header)) {
            error = "truncated header";
        } else if (memcmp(header, store_header, 8u) != 0) {
            error = "invalid magic";
        } else if (memcmp(&header[8], &store_header[8], 4u) != 0) {
            error = "format version mismatch";
        } else if (memcmp(&header[12], &store_header[12], 4u) != 0) {
            error = "layout hash mismatch";
        } else if (
            (fread(image, 1u, size, file) != size) || (fgetc(file) != EOF) || (ferror(file) != 0)) {
            error = "invalid image size or read failure";
        }
        if ((fclose(file) != 0) && (error == NULL)) {
            error = "image close failed";
        }
        if (error != NULL) {
            memset(image, 0, size);
            report(error);
        }
    }
}

MemIf_JobResultType Fee_HostStorageRead(uint32 slot, uint16 offset, uint8 *data, uint16 length)
{
    if (store_image[slot] == 1u) {
        memcpy(data, &store_image[slot + 1u + offset], length);
        return MEMIF_JOB_OK;
    }
    return MEMIF_BLOCK_INVALID;
}

MemIf_JobResultType Fee_HostStorageStage(uint32 slot, const uint8 *data, uint16 length)
{
    if (data != NULL) {
        memcpy(&store_image[slot + 1u], data, length);
        store_image[slot] = 1u;
    } else {
        store_image[slot] = 0u;
    }
    return MEMIF_JOB_OK;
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

Std_ReturnType Fee_HostStoreCommit(void)
{
    char temp[sizeof(store_path)] = {0};
    if (store_directory == NULL) {
        return E_OK;
    }
#if defined(FEE_HOST_STORAGE_TESTS) && (FEE_HOST_STORAGE_TESTS == STD_ON)
    if (getenv("AUTRA_TEST_NV_STORE_WRITE_FAILURE") != NULL) {
        report("injected image write failure");
        return E_NOT_OK;
    }
#endif
    FILE *file = (store_path[0] != '\0') ? open_temp(temp, sizeof(temp)) : NULL;
    if (file != NULL) {
        const int written =
            (fwrite(store_header, 1u, sizeof(store_header), file) == sizeof(store_header)) &&
            (fwrite(store_image, 1u, store_size, file) == store_size) && (fflush(file) == 0) &&
            sync_file(file);
        const int closed = fclose(file);
        if (written && (closed == 0) && publish(temp)) {
            return E_OK;
        }
    }
    if (temp[0] != '\0') {
        (void)remove(temp);
    }
    report("image commit failed");
    return E_NOT_OK;
}
