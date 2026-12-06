/*
 * FreeRTOS Kernel V11.3.1
 * Copyright (C) 2021 Amazon.com, Inc. or its affiliates. All Rights Reserved.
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

/* Standard includes. */
#include <stddef.h>
#include <string.h>

/* Scheduler includes. */
#include "FreeRTOS.h"
#include "task.h"
#include "Os_Backend.h"

#ifdef WIN32_LEAN_AND_MEAN
    #include <winsock2.h>
#else
    #include <winsock.h>
#endif

#ifdef _MSC_VER
    #include <timeapi.h>
    #pragma comment(lib, "winmm.lib")
#else
    #include <mmsystem.h>
#endif

/* Native ownership and handoff failures stop the OS before protected state is used. */
static void prvWaitForObject( HANDLE xObject )
{
    configASSERT( WaitForSingleObject( xObject, INFINITE ) == 0U );
}

static void prvReleaseMutex( HANDLE xMutex )
{
    configASSERT( ReleaseMutex( xMutex ) != 0 );
}

static void prvSignalEvent( HANDLE xEvent )
{
    configASSERT( Os_HostSetEvent( xEvent ) != 0 );
}

static void prvResetEvent( HANDLE xEvent )
{
    configASSERT( ResetEvent( xEvent ) != 0 );
}

#define portMAX_INTERRUPTS                          ( ( uint32_t ) sizeof( uint32_t ) * 8UL ) /* The number of bits in an uint32_t. */
#define portNO_CRITICAL_NESTING                     ( ( uint32_t ) 0 )

/* The priorities at which the various components of the simulation execute. */
#define portDELETE_SELF_THREAD_PRIORITY             THREAD_PRIORITY_ABOVE_NORMAL /* Must be highest. */
#define portSIMULATED_INTERRUPTS_THREAD_PRIORITY    THREAD_PRIORITY_ABOVE_NORMAL
/* MR12 RULE 2.5 VIOLATION: Retain the fixed kernel/port selection interface; optional consumers vary by program. */
#define portSIMULATED_TIMER_THREAD_PRIORITY         THREAD_PRIORITY_NORMAL
#define portTASK_THREAD_PRIORITY                    THREAD_PRIORITY_NORMAL

/*
 * Created as a high priority thread, this function uses a timer to simulate
 * a tick interrupt being generated on an embedded target.  In this Windows
 * environment the timer does not achieve anything approaching real time
 * performance though.
 */


/*
 * Process all the simulated interrupts - each represented by a bit in
 * ulPendingInterrupts variable.
 */
static void prvProcessSimulatedInterrupts( void );

/*
 * Interrupt handlers used by the kernel itself.  These are executed from the
 * simulated interrupt handler thread.
 */
static uint32_t prvProcessYieldInterrupt( void );
static uint32_t prvProcessTickInterrupt( void );

/*
 * Exiting a critical section will cause the calling task to block on yield
 * event to wait for an interrupt to process if an interrupt was pended while
 * inside the critical section.  This variable protects against a recursive
 * attempt to obtain pvInterruptEventMutex if a critical section is used inside
 * an interrupt handler itself.
 */
volatile BaseType_t xInsideInterrupt = pdFALSE;

/*
 * Called when the process exits to let Windows know the high timer resolution
 * is no longer required.
 */


/*-----------------------------------------------------------*/

/* The WIN32 simulator runs each task in a thread.  The context switching is
 * managed by the threads, so the task stack does not have to be managed directly,
 * although the task stack is still used to hold an xThreadState structure this is
 * the only thing it will ever hold.  The structure indirectly maps the task handle
 * to a thread handle. */
typedef struct
{
    /* Handle of the thread that executes the task. */
    void * pvThread;

    /* Event used to make sure the thread does not execute past a yield point
     * between the call to SuspendThread() to suspend the thread and the
     * asynchronous SuspendThread() operation actually being performed. */
    void * pvYieldEvent;
} ThreadState_t;

/* Simulated interrupts waiting to be processed.  This is a bit mask where each
 * bit represents one interrupt, so a maximum of 32 interrupts can be simulated. */
static volatile uint32_t ulPendingInterrupts = 0UL;

/* An event used to inform the simulated interrupt processing thread (a high
 * priority thread that simulated interrupt processing) that an interrupt is
 * pending. */
static void * pvInterruptEvent = NULL;

/* Mutex used to protect all the simulated interrupt variables that are accessed
 * by multiple threads. */
static void * pvInterruptEventMutex = NULL;

/* The critical nesting count for the currently executing task.  This is
 * initialised to a non-zero value so interrupts do not become enabled during
 * the initialisation phase.  As each task has its own critical nesting value
 * ulCriticalNesting will get set to zero when the first task runs.  This
 * initialisation is probably not critical in this simulated environment as the
 * simulated interrupt handlers do not get created until the FreeRTOS scheduler is
 * started anyway. */
static volatile uint32_t ulCriticalNesting = 9999UL;

/* Handlers for all the simulated software interrupts.  The first two positions
 * are used for the Yield and Tick interrupts so are handled slightly differently,
 * all the other interrupts can be user defined. */
/* Use the generated, relocatable vector section for every port dispatch. */
#define ulIsrHandler Os_InterruptVectorTable
/* Category 2 source state; accesses use the existing native interrupt mutex. */
static uint32_t ulOsDisabledSources;
sint32 Os_PortInterruptSourceEnabled( uint32 interrupt )
{
    return ( ( interrupt < 32U ) &&
           ( ( ulOsDisabledSources & ( ( ( uint32_t ) 1U ) << interrupt ) ) == 0U ) ) ? 1 : 0;
}
sint32 Os_PortInterruptSourceControl( uint32 interrupt, uint32 operation, boolean clear )
{
    uint32_t bit;
    if( ( interrupt >= 32U ) || ( interrupt <= OS_CONTROLLED_TICK_INTERRUPT ) || ( ulIsrHandler[ interrupt ] == NULL ) )
    {
        return 0;
    }
    bit = ( ( uint32_t ) 1U ) << interrupt;
    /* Extended-status source pairs are not nested. Reject before any register
     * update, including pending clear on an already enabled source. */
    if( ( ( operation == 0U ) && ( ( ulOsDisabledSources & bit ) != 0U ) ) ||
        ( ( operation == 1U ) && ( ( ulOsDisabledSources & bit ) == 0U ) ) )
    {
        return 2;
    }
    if( operation == 0U )
    {
        ulOsDisabledSources |= bit;
    }
    else if( operation == 1U )
    {
        if( clear )
        {
            ulPendingInterrupts &= ~bit;
        }
        ulOsDisabledSources &= ~bit;
    }
    else if( operation == 2U )
    {
        ulPendingInterrupts &= ~bit;
    }
    else
    {
        return 0;
    }
    return 1;
}



/* These routines execute only on the existing native ISR actor while it owns
 * the interrupt mutex. Callback nesting is bounded by strictly increasing
 * configured priorities; no new task selector or automotive actor is used. */
static uint32_t prvRunOsInterrupt( uint32_t interrupt )
{
    uint32_t requested = 0U;
    ulPendingInterrupts &= ~( ( ( uint32_t ) 1U ) << interrupt );
    if( ulIsrHandler[ interrupt ] != NULL )
    {
        Os_StackCheck();
        Os_BackendInterruptEnter( interrupt );
        requested = ulIsrHandler[ interrupt ]();
        Os_StackCheck();
        Os_BackendInterruptLeave();
    }
    return requested;
}

static uint32_t prvNextOsInterrupt( uint32_t seen, unsigned minimum_priority, int nested )
{
    uint32_t chosen = portMAX_INTERRUPTS;
    unsigned highest = minimum_priority;
    uint32_t interrupt;
    for( interrupt = 0U; interrupt < portMAX_INTERRUPTS; ++interrupt )
    {
        const uint32_t bit = ( ( uint32_t ) 1U ) << interrupt;
        const unsigned priority = Os_BackendInterruptPriority( interrupt );
        if( ( ( ulPendingInterrupts & ~seen & bit ) != 0U ) &&
            Os_BackendInterruptEnabled( interrupt ) )
        {
            /* The kernel yield handshake precedes application dispatch only
             * at the outer boundary; it never interrupts an application ISR. */
            if( ( nested == 0 ) && ( interrupt == portINTERRUPT_YIELD ) )
            {
                return interrupt;
            }
            if( priority > highest )
            {
                chosen = interrupt;
                highest = priority;
            }
        }
    }
    return chosen;
}

void Os_PortDispatchNested( void )
{
    const Os_NativeStackType * stack = Os_StackCurrent();
    const unsigned current = Os_BackendCurrentInterrupt();
    if( ( stack != NULL ) && ( stack->role == 'S' ) &&
        ( current < portMAX_INTERRUPTS ) &&
        ( current != portINTERRUPT_YIELD ) &&
        ( ulCriticalNesting == portNO_CRITICAL_NESTING ) )
    {
        uint32_t seen = 0U;
        uint32_t interrupt = prvNextOsInterrupt( seen, Os_BackendInterruptPriority( current ), 1 );
        while( interrupt < portMAX_INTERRUPTS )
        {
            const uint32_t requested = prvRunOsInterrupt( interrupt );
            seen |= ( ( uint32_t ) 1U ) << interrupt;
            if( ( requested != 0U ) && ( Os_BackendInterruptMaySchedule( interrupt ) != 0 ) )
            {
                Os_BackendRequestIsrReschedule();
            }
            interrupt = prvNextOsInterrupt( seen, Os_BackendInterruptPriority( current ), 1 );
        }
    }
}

/* Pointer to the TCB of the currently executing task. */
static ThreadState_t prvTaskThreadState( TaskHandle_t xTask )
{
    ThreadState_t xState;
    unsigned char * pucState = ( unsigned char * ) &xState;
    const volatile unsigned char * pucStorage = ( const volatile unsigned char * ) pxTaskOsPortStack( xTask );
    size_t xByte;
    for( xByte = 0U; xByte < sizeof( xState ); ++xByte )
    {
        pucState[ xByte ] = pucStorage[ xByte ];
    }
    return xState;
}

/* Used to ensure nothing is processed during the startup sequence. */
static BaseType_t xPortRunning = pdFALSE;

/*-----------------------------------------------------------*/

StackType_t * pxPortInitialiseStack( StackType_t * pxTopOfStack,
                                     TaskFunction_t pxCode,
                                     void * pvParameters )
{
    ThreadState_t xThreadState;
    const ptrdiff_t xStateWords = ( ( ptrdiff_t ) sizeof( ThreadState_t ) +
        ( ptrdiff_t ) sizeof( StackType_t ) - 1 ) / ( ptrdiff_t ) sizeof( StackType_t );
    StackType_t * pxStateStorage = &pxTopOfStack[ -xStateWords ];


    /* In this simulated case a stack is not initialised, but instead a thread
     * is created that will execute the task being created.  The thread handles
     * the context switching itself.  The ThreadState_t object is placed onto
     * the stack that was created for the task - so the stack buffer is still
     * used, just not in the conventional way.  It will not be used for anything
     * other than holding this structure. */

    /* Create the event used to prevent the thread from executing past its yield
     * point if the SuspendThread() call that suspends the thread does not take
     * effect immediately (it is an asynchronous call). */
    xThreadState.pvYieldEvent = Os_PortEvent( NULL,   /* Default security attributes. */
                                               0,  /* Auto reset. */
                                               0,  /* Start not signalled. */
                                               NULL ); /* No name. */


#ifdef __GNUC__
    /* GCC reports the warning for the cast operation from TaskFunction_t to LPTHREAD_START_ROUTINE. */
    /* Disable this warning here by the #pragma option. */
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wcast-function-type"
#endif
    /* Create the thread itself. */
    xThreadState.pvThread = Os_PortTaskThread( pxCode, pvParameters, pxTopOfStack );
#ifdef __GNUC__
#pragma GCC diagnostic pop
#endif

    configASSERT( xThreadState.pvThread != NULL ); /* See comment where TerminateThread() is called. */
    configASSERT( SetThreadAffinityMask( xThreadState.pvThread, 0x01 ) != 0U );
    configASSERT( SetThreadPriorityBoost( xThreadState.pvThread, 1 ) != 0 );
    configASSERT( SetThreadPriority( xThreadState.pvThread, portTASK_THREAD_PRIORITY ) != 0 );

    ( void ) memcpy( ( unsigned char * ) pxStateStorage,
                     ( const unsigned char * ) &xThreadState, sizeof( xThreadState ) );
    return pxStateStorage;
}
/*-----------------------------------------------------------*/

BaseType_t xPortStartScheduler( void )
{
    void * pvHandle = NULL;
    BaseType_t lSuccess;
    SYSTEM_INFO xSystemInfo;

    /* This port runs windows threads with extremely high priority.  All the
     * threads execute on the same core - to prevent locking up the host only start
     * if the host has multiple cores. */
    GetSystemInfo( &xSystemInfo );

    if( xSystemInfo.dwNumberOfProcessors <= 1 )
    {
        lSuccess = pdFAIL;
    }
    else
    {
        lSuccess = pdPASS;

        /* The highest priority class is used to [try to] prevent other Windows
         * activity interfering with FreeRTOS timing too much. */
        if( SetPriorityClass( GetCurrentProcess(), NORMAL_PRIORITY_CLASS ) == 0 )
        {
            Os_BackendShutdown( E_OS_STATE );
        }

        /* Install the interrupt handlers used by the scheduler itself. */
        vPortSetInterruptHandler( portINTERRUPT_YIELD, &prvProcessYieldInterrupt );
        vPortSetInterruptHandler( portINTERRUPT_TICK, &prvProcessTickInterrupt );

        /* Create the events and mutexes that are used to synchronise all the
         * threads. */
        pvInterruptEventMutex = Os_PortMutex( NULL, 0, NULL );
        pvInterruptEvent = Os_PortEvent( NULL, 0, 0, NULL );

        if( ( pvInterruptEventMutex == NULL ) || ( pvInterruptEvent == NULL ) )
        {
            lSuccess = pdFAIL;
        }

        /* Set the priority of this thread such that it is above the priority of
         * the threads that run tasks.  This higher priority is required to ensure
         * simulated interrupts take priority over tasks. */
        pvHandle = GetCurrentThread();

        if( pvHandle == NULL )
        {
            lSuccess = pdFAIL;
        }
    }

    if( lSuccess == pdPASS )
    {
        if( SetThreadPriority( pvHandle, portSIMULATED_INTERRUPTS_THREAD_PRIORITY ) == 0 )
        {
            lSuccess = pdFAIL;
        }

        if( ( lSuccess == pdPASS ) &&
            ( ( SetThreadPriorityBoost( pvHandle, 1 ) == 0 ) ||
              ( SetThreadAffinityMask( pvHandle, 0x01 ) == 0U ) ) )
        {
            lSuccess = pdFAIL;
        }
    }

    if( lSuccess == pdPASS )
    {
        ThreadState_t xThreadState;
        /* Start the highest priority task by obtaining its associated thread
         * state structure, in which is stored the thread handle. */
        xThreadState = prvTaskThreadState( xTaskGetCurrentTaskHandle() );
        ulCriticalNesting = portNO_CRITICAL_NESTING;

        /* The scheduler is now running. */
        xPortRunning = pdTRUE;

        /* Start the first task. */
        if( InterlockedCompareExchange( &Os_Closing, 0, 0 ) == 0 )
        {
            Os_PortResumeThread( xThreadState.pvThread );
        }

        /* Handle all simulated interrupts - including yield requests and
         * simulated ticks. */
        prvProcessSimulatedInterrupts();
    }

    /* Would not expect to return from prvProcessSimulatedInterrupts(), so should
     * not get here. */
    return 0;
}
/*-----------------------------------------------------------*/

static uint32_t prvProcessYieldInterrupt( void )
{
    /* Always return true as this is a yield. */
    return pdTRUE;
}
/*-----------------------------------------------------------*/

static uint32_t prvProcessTickInterrupt( void )
{
    uint32_t ulSwitchRequired;

    /* Process the tick itself. */
    configASSERT( xPortRunning != pdFALSE );
    ulSwitchRequired = 0;
    if( Os_TimeBeginTick() != 0 )
    {
        ulSwitchRequired = ( uint32_t ) xTaskIncrementTick();
    }

    return ulSwitchRequired;
}
/*-----------------------------------------------------------*/

static void prvProcessSimulatedInterrupts( void )
{
    uint32_t ulSwitchRequired, i;
    ThreadState_t xThreadState;
    void * pvObjectList[ 2 ];
    CONTEXT xContext;
    DWORD xWinApiResult;
    const DWORD xTimeoutMilliseconds = 1000;

    /* Going to block on the mutex that ensured exclusive access to the simulated
     * interrupt objects, and the event that signals that a simulated interrupt
     * should be processed. */
    pvObjectList[ 0 ] = pvInterruptEventMutex;
    pvObjectList[ 1 ] = pvInterruptEvent;

    /* Create a pending tick to ensure the first task is started as soon as
     * this thread pends. */
    ulPendingInterrupts |= ( 1UL << portINTERRUPT_YIELD );
    prvSignalEvent( pvInterruptEvent );

    while( ( xPortRunning == pdTRUE ) && ( InterlockedCompareExchange( &Os_Closing, 0, 0 ) == 0 ) )
    {
        xInsideInterrupt = pdFALSE;

        /* Wait with timeout so that we can exit from this loop when
         * the scheduler is stopped by calling vPortEndScheduler. */
        xWinApiResult = WaitForMultipleObjects( sizeof( pvObjectList ) / sizeof( void * ), pvObjectList, 1, xTimeoutMilliseconds );

        if( xWinApiResult != ( DWORD ) WAIT_TIMEOUT )
        {
            configASSERT( xWinApiResult == 0U );
            /* Cannot be in a critical section to get here.  Tasks that exit a
             * critical section will block on a yield mutex to wait for an interrupt to
             * process if an interrupt was set pending while the task was inside the
             * critical section.  xInsideInterrupt prevents interrupts that contain
             * critical sections from doing the same. */
            xInsideInterrupt = pdTRUE;

            /* Stop application execution for the entire real ISR interval. */
            /* Suspend the old thread. */
            xThreadState = prvTaskThreadState( xTaskGetCurrentTaskHandle() );
            configASSERT( Os_PortSuspendThread( xThreadState.pvThread ) != ( DWORD ) -1 );

            /* Ensure the thread is actually suspended by performing a
             * synchronous operation that can only complete when the thread
             * is actually suspended. The below code asks for dummy register
             * data. Experimentation shows that these two lines don't appear
             * to do anything now, but according to
             * https://devblogs.microsoft.com/oldnewthing/20150205-00/?p=44743
             * they do - so as they do not harm (slight run-time hit). */
            xContext.ContextFlags = CONTEXT_CONTROL;
            configASSERT( Os_PortGetThreadContext( xThreadState.pvThread, &xContext ) != pdFALSE );
            Os_StackObserve( xThreadState.pvThread, &xContext );


            /* Used to indicate whether the simulated interrupt processing has
             * necessitated a context switch to another task/thread. */
            ulSwitchRequired = 0U;

            /* One dispatch per source per pass. Equal priorities use the
             * stable source ID order; re-pended edges survive for a later pass. */
            {
                uint32_t seen = 0U;
                i = prvNextOsInterrupt( seen, 0U, 0 );
                while( i < portMAX_INTERRUPTS )
                {
                    const uint32_t requested = prvRunOsInterrupt( i );
                    seen |= ( ( uint32_t ) 1U ) << i;
                    /* OSEK 14.2.3.1: a Cat2 nested inside an outer Cat1 does
                     * not schedule Tasks on that Cat1's return. Retain the
                     * request until a later Cat2 or explicit yield boundary. */
                    if( Os_BackendInterruptMaySchedule( i ) != 0 )
                    {
                        const int serviceRequested = Os_BackendTakeIsrReschedule();
                        if( ( requested != 0U ) || ( serviceRequested != 0 ) )
                        {
                            ulSwitchRequired |= ( ( uint32_t ) 1U ) << i;
                        }
                    }
                    i = prvNextOsInterrupt( seen, 0U, 0 );
                }
            }

            if( ulSwitchRequired != 0U )
            {
                /* Select the next task to run. */
                vTaskSwitchContext();

                /* Obtain the state of the task now selected to enter the
                 * Running state. */
                xThreadState = prvTaskThreadState( xTaskGetCurrentTaskHandle() );

                /* xThreadState.pvThread can be NULL if the task deleted
                 * itself - but a deleted task should never be resumed here. */
                configASSERT( xThreadState.pvThread != NULL );
            }
            if( InterlockedCompareExchange( &Os_Closing, 0, 0 ) == 0 )
            {
                Os_PortResumeThread( xThreadState.pvThread );
            }

            /* If the thread that is about to be resumed stopped running
             * because it yielded then it will wait on an event when it resumed
             * (to ensure it does not continue running after the call to
             * SuspendThread() above as SuspendThread() is asynchronous).
             * Signal the event to ensure the thread can proceed now it is
             * valid for it to do so.  Signaling the event is benign in the case that
             * the task was switched out asynchronously by an interrupt as the event
             * is reset before the task blocks on it. */
            xThreadState = prvTaskThreadState( xTaskGetCurrentTaskHandle() );
            prvSignalEvent( xThreadState.pvYieldEvent );
            #ifdef OS_TIME_TESTS
                Os_TimeTestDispatchFinishing();
            #endif
            /* Complete the ISR phase while still owning the mutex. A resumed
             * Task can acquire it immediately after release, before this actor
             * reaches the next loop iteration. */
            xInsideInterrupt = pdFALSE;
            prvReleaseMutex( pvInterruptEventMutex );
            #ifdef OS_TIME_TESTS
                Os_TimeTestDispatchUnlocked();
            #endif
        }
    }
}
/*-----------------------------------------------------------*/

void vPortDeleteThread( void * pvTaskToDelete )
{
    ThreadState_t xThreadState;
    uint32_t ulErrorCode;

    /* Remove compiler warnings if configASSERT() is not defined. */
    ( void ) ulErrorCode;

    /* Find the handle of the thread being deleted. */
    xThreadState = prvTaskThreadState( pvTaskToDelete );

    /* Check that the thread is still valid, it might have been closed by
     * vPortCloseRunningThread() - which will be the case if the task associated
     * with the thread originally deleted itself rather than being deleted by a
     * different task. */
    if( xThreadState.pvThread != NULL )
    {
        prvWaitForObject( pvInterruptEventMutex );

        /* !!! This is not a nice way to terminate a thread, and will eventually
         * result in resources being depleted if tasks frequently delete other
         * tasks (rather than deleting themselves) as the task stacks will not be
         * freed. */
        ulErrorCode = TerminateThread( xThreadState.pvThread, 0 );
        configASSERT( ulErrorCode != 0U );

        ulErrorCode = CloseHandle( xThreadState.pvThread );
        configASSERT( ulErrorCode != 0U );

        prvReleaseMutex( pvInterruptEventMutex );
    }
}
/*-----------------------------------------------------------*/

void vPortCloseRunningThread( void * pvTaskToDelete,
                              volatile BaseType_t * pxPendYield )
{
    ThreadState_t xThreadState;
    void * pvThread;
    uint32_t ulErrorCode;

    /* Remove compiler warnings if configASSERT() is not defined. */
    ( void ) ulErrorCode;

    /* Find the handle of the thread being deleted. */
    xThreadState = prvTaskThreadState( pvTaskToDelete );
    pvThread = xThreadState.pvThread;

    /* Raise the Windows priority of the thread to ensure the FreeRTOS scheduler
     * does not run and swap it out before it is closed.  If that were to happen
     * the thread would never run again and effectively be a thread handle and
     * memory leak. */
    configASSERT( SetThreadPriority( pvThread, portDELETE_SELF_THREAD_PRIORITY ) != 0 );

    /* This function will not return, therefore a yield is set as pending to
     * ensure a context switch occurs away from this thread on the next tick. */
    *pxPendYield = pdTRUE;

    /* Mark the thread associated with this task as invalid so
     * vPortDeleteThread() does not try to terminate it. */
    xThreadState.pvThread = NULL;
    {
        volatile unsigned char * pucStorage = ( volatile unsigned char * ) pxTaskOsPortStack( pvTaskToDelete );
        const unsigned char * pucState = ( const unsigned char * ) &xThreadState;
        size_t xByte;
        for( xByte = 0U; xByte < sizeof( xThreadState ); ++xByte )
        {
            pucStorage[ xByte ] = pucState[ xByte ];
        }
    }

    /* Close the thread. */
    ulErrorCode = CloseHandle( pvThread );
    configASSERT( ulErrorCode != 0U );

    /* This is called from a critical section, which must be exited before the
     * thread stops. */
    taskEXIT_CRITICAL();

    /* Record that a yield is pending so that the next tick interrupt switches
     * out this thread regardless of the value of configUSE_PREEMPTION. This is
     * needed when a task deletes itself - the taskYIELD_WITHIN_API within
     * vTaskDelete does not get called because this function never returns. If
     * we do not pend portINTERRUPT_YIELD here, the next task is not scheduled
     * when configUSE_PREEMPTION is set to 0. */
    if( pvInterruptEventMutex != NULL )
    {
        prvWaitForObject( pvInterruptEventMutex );
        ulPendingInterrupts |= ( 1UL << portINTERRUPT_YIELD );
        prvReleaseMutex( pvInterruptEventMutex );
    }

    configASSERT( CloseHandle( xThreadState.pvYieldEvent ) != 0 );
    ExitThread( 0 );
}
/*-----------------------------------------------------------*/

void vPortEndScheduler( void )
{
    xPortRunning = pdFALSE;
}
/*-----------------------------------------------------------*/

void vPortGenerateSimulatedInterrupt( uint32_t ulInterruptNumber )
{
    ThreadState_t xThreadState = prvTaskThreadState( xTaskGetCurrentTaskHandle() );

    configASSERT( xPortRunning != pdFALSE );

    if( ( ulInterruptNumber < portMAX_INTERRUPTS ) && ( pvInterruptEventMutex != NULL ) )
    {
        prvWaitForObject( pvInterruptEventMutex );
        ulPendingInterrupts |= ( 1UL << ulInterruptNumber );

        if( xInsideInterrupt != pdFALSE )
        {
            Os_PortDispatchNested();
            prvSignalEvent( pvInterruptEvent );
            prvReleaseMutex( pvInterruptEventMutex );
            return;
        }

        /* The simulated interrupt is now held pending, but don't actually
         * process it yet if this call is within a critical section.  It is
         * possible for this to be in a critical section as calls to wait for
         * mutexes are accumulative.  If in a critical section then the event
         * will get set when the critical section nesting count is wound back
         * down to zero. */
        if( ulCriticalNesting == portNO_CRITICAL_NESTING )
        {
            prvSignalEvent( pvInterruptEvent );

            /* Going to wait for an event - make sure the event is not already
             * signaled. */
            prvResetEvent( xThreadState.pvYieldEvent );
        }

        prvReleaseMutex( pvInterruptEventMutex );

        if( ulCriticalNesting == portNO_CRITICAL_NESTING )
        {
            /* An interrupt was pended so ensure to block to allow it to
             * execute.  In most cases the (simulated) interrupt will have
             * executed before the next line is reached - so this is just to make
             * sure. */
            prvWaitForObject( xThreadState.pvYieldEvent );
        }
    }
}
/*-----------------------------------------------------------*/

void vPortGenerateSimulatedInterruptFromWindowsThread( uint32_t ulInterruptNumber )
{
    if( ( xPortRunning == pdTRUE ) && ( ulInterruptNumber < portMAX_INTERRUPTS ) )
    {
        /* Can't proceed if in a critical section as pvInterruptEventMutex won't
         * be available. */
        prvWaitForObject( pvInterruptEventMutex );

        /* Pending a user defined interrupt to be handled in simulated interrupt
         * handler thread. */
        ulPendingInterrupts |= ( 1UL << ulInterruptNumber );

        /* The interrupt is now pending - notify the simulated interrupt
         * handler thread.  Must be outside of a critical section to get here so
         * the handler thread can execute immediately pvInterruptEventMutex is
         * released. */
        configASSERT( ( ulCriticalNesting == 0UL ) ||
                      ( ( Os_StackCurrent() != NULL ) &&
                        ( Os_StackCurrent()->role == 'S' ) ) );
        Os_PortDispatchNested();
        prvSignalEvent( pvInterruptEvent );

        /* Give back the mutex so the simulated interrupt handler unblocks
         * and can access the interrupt handler variables. */
        prvReleaseMutex( pvInterruptEventMutex );
    }
}
/*-----------------------------------------------------------*/

void vPortSetInterruptHandler( uint32_t ulInterruptNumber,
                               uint32_t ( * pvHandler )( void ) )
{
    if( ( ( ulInterruptNumber == portINTERRUPT_YIELD ) && ( pvHandler != &prvProcessYieldInterrupt ) ) ||
        ( ( ulInterruptNumber == portINTERRUPT_TICK ) && ( pvHandler != &prvProcessTickInterrupt ) ) )
    {
        Os_BackendShutdown( E_OS_ACCESS );
    }

    if( ( Os_Config != NULL ) && ( Os_Config->timing != NULL ) &&
        ( ulInterruptNumber == portINTERRUPT_TICK ) && ( pvHandler != &prvProcessTickInterrupt ) )
    {
        Os_BackendShutdown( E_OS_ACCESS );
    }

    if( ( ulInterruptNumber > portINTERRUPT_TICK ) &&
        ( ulInterruptNumber < portMAX_INTERRUPTS ) &&
        ( Os_BackendInterruptPriority( ulInterruptNumber ) == 0U ) )
    {
        Os_BackendShutdown( E_OS_ID );
    }

    if( Os_MailboxHandlerAllowed( ulInterruptNumber, pvHandler ) == 0 )
    {
        Os_BackendShutdown( E_OS_ACCESS );
    }

    if( ulInterruptNumber < portMAX_INTERRUPTS )
    {
        if( pvInterruptEventMutex != NULL )
        {
            prvWaitForObject( pvInterruptEventMutex );
            ulIsrHandler[ ulInterruptNumber ] = pvHandler;
            prvReleaseMutex( pvInterruptEventMutex );
        }
        else
        {
            ulIsrHandler[ ulInterruptNumber ] = pvHandler;
        }
    }
}
/*-----------------------------------------------------------*/

void vPortEnterCritical( void )
{
    if( xPortRunning == pdTRUE )
    {
        /* The interrupt event mutex is held for the entire critical section,
         * effectively disabling (simulated) interrupts. */
        prvWaitForObject( pvInterruptEventMutex );
    }

    ulCriticalNesting++;
}
/*-----------------------------------------------------------*/

void vPortExitCritical( void )
{
    BaseType_t lMutexNeedsReleasing;

    /* The interrupt event mutex should already be held by this thread as it was
     * obtained on entry to the critical section. */
    lMutexNeedsReleasing = pdTRUE;

    if( ulCriticalNesting > portNO_CRITICAL_NESTING )
    {
        ulCriticalNesting--;
        if( ( ulCriticalNesting == portNO_CRITICAL_NESTING ) &&
            ( xInsideInterrupt != pdFALSE ) )
        {
            Os_PortDispatchNested();
        }

        /* Don't need to wait for any pending interrupts to execute if the
         * critical section was exited from inside an interrupt. */
        if( ( ulCriticalNesting == portNO_CRITICAL_NESTING ) && ( xInsideInterrupt == pdFALSE ) )
        {
            /* Were any interrupts set to pending while interrupts were
             * (simulated) disabled? */
            if( ulPendingInterrupts != 0UL )
            {
                ThreadState_t xThreadState = prvTaskThreadState( xTaskGetCurrentTaskHandle() );

                configASSERT( xPortRunning != pdFALSE );

                /* The interrupt won't actually executed until
                 * pvInterruptEventMutex is released as it waits on both
                 * pvInterruptEventMutex and pvInterruptEvent.
                 * pvInterruptEvent is only set when the simulated
                 * interrupt is pended if the interrupt is pended
                 * from outside a critical section - hence it is set
                 * here. */
                prvSignalEvent( pvInterruptEvent );

                /* The calling task is going to wait for an event to ensure the
                 * interrupt that is pending executes immediately after the
                 * critical section is exited - so make sure the event is not
                 * already signaled. */
                prvResetEvent( xThreadState.pvYieldEvent );

                /* Mutex will be released now so the (simulated) interrupt can
                 * execute, so does not require releasing on function exit. */
                lMutexNeedsReleasing = pdFALSE;
                prvReleaseMutex( pvInterruptEventMutex );
                prvWaitForObject( xThreadState.pvYieldEvent );
            }
        }
    }

    if( pvInterruptEventMutex != NULL )
    {
        if( lMutexNeedsReleasing == pdTRUE )
        {
            configASSERT( xPortRunning != pdFALSE );
            prvReleaseMutex( pvInterruptEventMutex );
        }
    }
}
/*-----------------------------------------------------------*/
