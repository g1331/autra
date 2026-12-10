/** @file Verify Fls ownership while a real file operation is paused outside FLS_STATE. */
#include "Det.h"
#include "Fls_HostSector.h"

#include <assert.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>

static pthread_mutex_t handshake = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t changed = PTHREAD_COND_INITIALIZER;
static boolean paused;
static boolean released;
static unsigned cancellations;
static unsigned busy_reports;
static uint8 image[16];
static const uint8 data[8] = {0u};
static const Fls_StorageType storage = {image, "fls-window.bin"};

static void job_error(void)
{
    assert(Fls_GetStatus() == MEMIF_IDLE);
    assert(Fls_GetJobResult() == MEMIF_JOB_CANCELED);
    ++cancellations;
}

static const Fls_ConfigType config = {
    .total_size = sizeof(image),
    .sector_size = sizeof(image),
    .page_size = 4u,
    .slow = {4u, 4u},
    .fast = {4u, 4u},
    .default_mode = MEMIF_MODE_SLOW,
    .job_error = job_error,
    .storage = &storage};

Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    (void)ModuleId;
    (void)InstanceId;
    (void)ApiId;
    (void)ErrorId;
    assert(0);
    return E_NOT_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    assert(ModuleId == FLS_MODULE_ID);
    assert(InstanceId == 0u);
    assert((ApiId == 0x00u) || (ApiId == 0x02u));
    assert(ErrorId == 0x06u);
    ++busy_reports;
    return E_OK;
}

FILE *__real_fopen(const char *path, const char *mode);
FILE *__wrap_fopen(const char *path, const char *mode)
{
    /* With the old implementation this reentry trips the production SchM owner check. */
    assert(Fls_GetStatus() == ((strcmp(mode, "r+b") == 0) ? MEMIF_BUSY : MEMIF_UNINIT));
    assert(pthread_mutex_lock(&handshake) == 0);
    if (!released) {
        paused = TRUE;
        assert(pthread_cond_signal(&changed) == 0);
        while (!released) {
            assert(pthread_cond_wait(&changed, &handshake) == 0);
        }
    }
    assert(pthread_mutex_unlock(&handshake) == 0);
    return __real_fopen(path, mode);
}

static void wait_for_file(void)
{
    assert(pthread_mutex_lock(&handshake) == 0);
    while (!paused) {
        assert(pthread_cond_wait(&changed, &handshake) == 0);
    }
    assert(pthread_mutex_unlock(&handshake) == 0);
}

static void release_file(pthread_t thread)
{
    assert(pthread_mutex_lock(&handshake) == 0);
    released = TRUE;
    assert(pthread_cond_signal(&changed) == 0);
    assert(pthread_mutex_unlock(&handshake) == 0);
    assert(pthread_join(thread, NULL) == 0);
    paused = FALSE;
    released = FALSE;
}

static void *initialize(void *ignored)
{
    (void)ignored;
    Fls_Init(&config);
    return NULL;
}

static void *step(void *ignored)
{
    (void)ignored;
    Fls_MainFunction();
    return NULL;
}

int main(void)
{
    pthread_t worker;
    assert(pthread_create(&worker, NULL, initialize, NULL) == 0);
    wait_for_file();
    assert(Fls_GetStatus() == MEMIF_UNINIT);
    Fls_Init(&config);
    assert(busy_reports == 1u);
    release_file(worker);
    assert(Fls_GetStatus() == MEMIF_IDLE);

    Fls_HostInjectPowerLossAfterBytes(7u);
    assert(Fls_Write(0u, data, sizeof(data)) == E_OK);
    assert(pthread_create(&worker, NULL, step, NULL) == 0);
    wait_for_file();
    Fls_Cancel();
    Fls_Cancel();
    assert(Fls_GetJobResult() == MEMIF_JOB_PENDING);
    assert(cancellations == 0u);
    assert(Fls_Write(4u, data, 4u) == E_NOT_OK);
    assert(busy_reports == 2u);
    Fls_MainFunction();
    Fls_HostInjectPowerLossAfterBytes(0u);
    release_file(worker);

    assert(Fls_GetJobResult() == MEMIF_JOB_CANCELED);
    assert(cancellations == 1u);
    assert((image[3] == 0u) && (image[4] == FLS_HOST_ERASED));
    assert(Fls_Write(4u, data, 4u) == E_OK);
    Fls_MainFunction();
    assert(Fls_GetStatus() == MEMIF_UNINIT);
    assert(image[4] == FLS_HOST_ERASED);
    assert(cancellations == 1u);
    return 0;
}
