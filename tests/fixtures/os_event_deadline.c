/** @file Pause past a finite wait deadline immediately before its native blocking call. */
/* === Includes =========================================================== */
#include "Os.h"
#include "Os_Host.h"
#include "Os_LinuxNative.h"
#include "Os_Stack.h"
#include <errno.h>
#include <poll.h>
#include <sched.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

/* === Private Types ====================================================== */
enum { BUDGET_MS = 200, PAUSE_MS = 300 };
typedef enum {
    OUTSIDE_TARGET_WAIT,
    BEFORE_TARGET_WAIT,
    IN_TARGET_WAIT,
    AFTER_TARGET_WAIT
} WaitPhase;

/* === Private Data ======================================================= */
static HANDLE events[2];
static HANDLE gate;
static HANDLE mutex;
static unsigned armed;
static unsigned proceed;
static unsigned mode;
/* Written by the actor and reported by main after joining it. */
static int deadline_error;
static DWORD wait_result;
static uint64_t finished_at;
/* The suspend signal handler can also reach the wrapped futex on this thread. */
static OS_HOST_THREAD_LOCAL WaitPhase wait_phase;

/* === Private Functions ================================================== */
static void require(int accepted, int stage)
{
    if (accepted == 0) {
        fprintf(stderr, "deadline_rejected stage=%d\n", stage);
        _exit(stage);
    }
}

static WaitPhase before_native_wait(void)
{
    const WaitPhase phase = __atomic_load_n(&wait_phase, __ATOMIC_RELAXED);
    if (phase == BEFORE_TARGET_WAIT) {
        __atomic_store_n(&wait_phase, IN_TARGET_WAIT, __ATOMIC_RELAXED);
        __atomic_store_n(&armed, 1u, __ATOMIC_RELEASE);
        while (__atomic_load_n(&proceed, __ATOMIC_ACQUIRE) == 0u) {
            (void)sched_yield();
        }
    }
    return phase;
}

static int reject_poll(int stage)
{
    deadline_error = stage;
    errno = EINVAL;
    return -1;
}

static DWORD actor(void *argument)
{
    (void)argument;
    require(WaitForSingleObject(gate, INFINITE) == WAIT_OBJECT_0, 21);
    __atomic_store_n(&wait_phase, BEFORE_TARGET_WAIT, __ATOMIC_RELAXED);
    wait_result = mode == 2u ? WaitForSingleObject(mutex, BUDGET_MS)
        : mode == 1u         ? WaitForMultipleObjects(2u, events, FALSE, BUDGET_MS)
                             : WaitForSingleObject(events[0], BUDGET_MS);
    finished_at = GetTickCount64();
    __atomic_store_n(&wait_phase, OUTSIDE_TARGET_WAIT, __ATOMIC_RELAXED);
    return 0u;
}

/* === Public Functions & Callbacks ======================================= */
void StartupHook(void) {}
void ShutdownHook(StatusType reason) { (void)reason; }
int __real_poll(struct pollfd *fds, nfds_t count, int timeout);
int __real_Os_LinuxFutexWait(
    const volatile int32_t *address,
    int32_t expected,
    const struct timespec *interval);

int __wrap_poll(struct pollfd *fds, nfds_t count, int timeout)
{
    const WaitPhase phase = before_native_wait();
    if (phase == AFTER_TARGET_WAIT) {
        /* After expiry the actor should return without entering another native wait. */
        return reject_poll(57);
    }
    if (phase == BEFORE_TARGET_WAIT) {
        if ((timeout != -1) || (count != ((mode == 1u) ? 3u : 2u))) {
            return reject_poll(54);
        }
        /* The original absolute timer must already be readable when poll starts. */
        struct pollfd expiry = fds[count - 1u];
        const int ready = __real_poll(&expiry, 1u, 0);
        if ((ready != 1) || (expiry.revents != POLLIN)) {
            return reject_poll(55);
        }
    }
    const int result = __real_poll(fds, count, timeout);
    if (phase == BEFORE_TARGET_WAIT) {
        __atomic_store_n(&wait_phase, AFTER_TARGET_WAIT, __ATOMIC_RELAXED);
    }
    return result;
}

int __wrap_Os_LinuxFutexWait(
    const volatile int32_t *address,
    int32_t expected,
    const struct timespec *interval)
{
    const WaitPhase phase = before_native_wait();
    if (phase == AFTER_TARGET_WAIT) {
        deadline_error = 57;
        return -EINVAL;
    }
    if (phase == BEFORE_TARGET_WAIT) {
        /* Refuse a matching generation before the mutant can enter a relative wait. */
        if (__atomic_load_n(address, __ATOMIC_SEQ_CST) == expected) {
            deadline_error = 56;
            return -EINVAL;
        }
    }
    const int result = __real_Os_LinuxFutexWait(address, expected, interval);
    if (phase == BEFORE_TARGET_WAIT) {
        /* Suspend must invalidate the saved generation before the futex can sleep. */
        if (result != -EAGAIN) {
            deadline_error = 56;
            return -EINVAL;
        }
        __atomic_store_n(&wait_phase, AFTER_TARGET_WAIT, __ATOMIC_RELAXED);
    }
    return result;
}

int main(int argc, char **argv)
{
    require(argc == 2, 22);
    mode = strcmp(argv[1], "single") == 0 ? 0u : strcmp(argv[1], "any") == 0 ? 1u : 2u;
    Os_StackPrepare();
    events[0] = CreateEventA(NULL, TRUE, FALSE, NULL);
    events[1] = CreateEventA(NULL, TRUE, FALSE, NULL);
    gate = CreateEventA(NULL, TRUE, FALSE, NULL);
    mutex = CreateMutexA(NULL, FALSE, NULL);
    require(events[0] != NULL && events[1] != NULL && gate != NULL && mutex != NULL, 23);
    HANDLE thread = Os_HostCreateActor(262144u, actor, NULL, 0u, NULL, 0);
    require(thread != NULL, 24);
    if (mode == 2u) {
        require(WaitForSingleObject(mutex, 0u) == WAIT_OBJECT_0, 25);
    }
    require(Os_HostSetEvent(gate) != 0, 26);
    const uint64_t started = GetTickCount64();
    while (__atomic_load_n(&armed, __ATOMIC_ACQUIRE) == 0u) {
        require(GetTickCount64() - started < 5000u, 27);
        (void)sched_yield();
    }
    require(SuspendThread(thread) == 0u, 28);
    const uint64_t paused_at = GetTickCount64();
    const struct timespec pause = {.tv_sec = 0, .tv_nsec = PAUSE_MS * 1000000L};
    require(nanosleep(&pause, NULL) == 0, 29);
    const uint64_t resumed_at = GetTickCount64();
    __atomic_store_n(&proceed, 1u, __ATOMIC_RELEASE);
    require(ResumeThread(thread) == 1u, 30);
    require(WaitForSingleObject(thread, 2000u) == WAIT_OBJECT_0, 31);
    require(deadline_error == 0, deadline_error);
    const uint64_t after = finished_at - resumed_at;
    printf(
        "deadline mode=%s result=%lu after_resume_ms=%llu paused_ms=%llu budget_ms=%u\n",
        argv[1],
        (unsigned long)wait_result,
        (unsigned long long)after,
        (unsigned long long)(resumed_at - paused_at),
        (unsigned)BUDGET_MS);
    require(fflush(stdout) == 0, 34);
    require(wait_result == WAIT_TIMEOUT, 53);
    if (mode == 2u) {
        require(ReleaseMutex(mutex) != 0, 32);
    }
    require(
        CloseHandle(thread) != 0 && CloseHandle(mutex) != 0 && CloseHandle(gate) != 0 &&
            CloseHandle(events[0]) != 0 && CloseHandle(events[1]) != 0,
        33);
    return 0;
}
