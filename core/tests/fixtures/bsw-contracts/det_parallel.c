/** Real concurrent reporting with caller-owned, reentrant runtime callouts. */
#include "Det.h"
#include "Det_Platform.h"
#include "SchM_Det.h"
#include <assert.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#if defined(_WIN32)
/* Threads only; skip COM/RPC headers whose boolean clashes with Platform_Types.h. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <pthread.h>
#endif

static __thread unsigned notifications;
static boolean private_state;
static Std_ReturnType observe(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    assert(module == 60u && instance == 2u && api == 5u && error == 7u);
    /* A configured caller may enter Det's area: the report has released it. */
    SchM_Enter_Det_DET_STATE();
    ++notifications;
    SchM_Exit_Det_DET_STATE();
    return E_NOT_OK;
}
static const Det_ErrorHookType hooks[] = {observe};
static const Det_ConfigType configuration = {NULL_PTR, 0u, hooks, 1u};

#if defined(_WIN32)
static DWORD WINAPI report(LPVOID result)
{
#else
static void *report(void *result)
{
#endif
    unsigned index;
    unsigned *count = result;
    if (private_state == TRUE) {
        boolean first = Det_PlatformEnterDevelopmentReport();
        boolean repeated = Det_PlatformEnterDevelopmentReport();
        *count = (unsigned)first | ((unsigned)repeated << 1u);
    } else {
        for (index = 0u; index < 1000u; ++index) {
            assert(Det_ReportRuntimeError(60u, 2u, 5u, 7u) == E_OK);
        }
        *count = notifications;
    }
#if defined(_WIN32)
    return 0u;
#else
    return NULL_PTR;
#endif
}

/* Verifies: SWS_Det_00039 */
/* Verifies[Det]: SWS_BSW_00134 */
int main(int argc, char **argv)
{
    unsigned first = 0u;
    unsigned second = 0u;
#if defined(_WIN32)
    HANDLE threads[2];
#else
    pthread_t threads[2];
#endif
    Det_Init(&configuration);
    assert((argc == 1) || ((argc == 2) && (strcmp(argv[1], "private-state") == 0)));
    private_state = (argc == 2);
    if (private_state == TRUE) {
        if (Det_PlatformEnterDevelopmentReport() != TRUE) {
            (void)fputs("det_tls main first entry rejected\n", stderr);
            return 7;
        }
    }
#if defined(_WIN32)
    threads[0] = CreateThread(NULL, 0u, report, &first, 0u, NULL);
    threads[1] = CreateThread(NULL, 0u, report, &second, 0u, NULL);
    assert(threads[0] != NULL && threads[1] != NULL);
    assert(WaitForMultipleObjects(2u, threads, TRUE, INFINITE) == WAIT_OBJECT_0);
    assert(CloseHandle(threads[0]) != 0 && CloseHandle(threads[1]) != 0);
#else
    assert(pthread_create(&threads[0], NULL, report, &first) == 0);
    assert(pthread_create(&threads[1], NULL, report, &second) == 0);
    assert(pthread_join(threads[0], NULL) == 0);
    assert(pthread_join(threads[1], NULL) == 0);
#endif
    if (private_state == TRUE) {
        if ((first != 1u) || (second != 1u)) {
            (void)fprintf(stderr, "det_tls actor state first=%u second=%u\n", first, second);
            return 7;
        }
        if (Det_PlatformEnterDevelopmentReport() != FALSE) {
            (void)fputs("det_tls main repeated entry accepted\n", stderr);
            return 7;
        }
        (void)fputs("det_tls main=first/repeated actors=first/repeated\n", stdout);
    } else {
        assert(first == 1000u && second == 1000u);
    }
    assert(notifications == 0u);
    return 0;
}
