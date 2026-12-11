/** Independent R24-11 Rx group/DM consumer; no lower-module stubs.
 * Verifies: SWS_Com_00432、00130、00194、00198、00197、91001
 * Verifies: SWS_Com_91002、91004、91003、00123、00001、00124
 * Verifies: SWS_Com_00609、00819、00820、00822、00865、00664、00128
 * Verifies: SWS_Com_00444、00098、00114、00222、00684、00685、00129、00631
 * Verifies: SWS_Com_00772、00224、00716、00486、00225、00290、00500、00715、00889、00333
 * Verifies: SWS_Com_00574、00396、00883、00300
 * Verifies[Com]: SWS_BSW_00037、00071、00186
 */
#include "Com.h"
#include "Com_Cfg.h"
#include "Com_Internal.h"
#include <assert.h>
#include <stddef.h>

static unsigned acknowledgments[3];
static unsigned timeouts[3];
static unsigned handle_index(CbkHandleIdType handle)
{
    unsigned index = 3u;
    if (handle == 17u) {
        index = 0u;
    } else if (handle == 43u) {
        index = 1u;
    } else if (handle == 59u) {
        index = 2u;
    }
    assert(index < 3u);
    return index;
}
static void receive(CbkHandleIdType handle) { ++acknowledgments[handle_index(handle)]; }
static void timeout(CbkHandleIdType handle) { ++timeouts[handle_index(handle)]; }
static const Com_PduConfigType pdus[] = {
    {0u, TRUE, 4u, 0u, 0u, 1u, 0u},
    {1u, TRUE, 4u, 0u, 1u, 1u, 0u},
    {2u, TRUE, 4u, 0u, 2u, 1u, 0u}};
static const Com_SignalConfigType signals[] = {
    {10u, COM_UINT32, 0u, 32u, FALSE, 7u, 30u, 17u, NULL_PTR, 0u},
    {11u, COM_UINT32, 0u, 32u, FALSE, 9u, 50u, 43u, NULL_PTR, 0u},
    {12u, COM_UINT32, 0u, 32u, FALSE, 1u, 0u, 59u, NULL_PTR, 0u}};
static const Com_ConfigType configuration =
    {pdus, 3u, signals, 3u, 0u, receive, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u};

static Std_ReturnType unexpected_transmit(PduIdType id, const PduInfoType *info)
{
    (void)id;
    (void)info;
    assert(0);
    return E_NOT_OK;
}

static void unexpected_rejection(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
    assert(0);
}

static void reject_configuration(const Com_ConfigType *config)
{
    uint32 value = 99u;
    Com_Init(config);
    assert(Com_GetStatus() == COM_UNINIT);
    assert(Com_ReceiveSignal(10u, &value) == COM_SERVICE_NOT_AVAILABLE && value == 99u);
}

static void reject_configurations(void)
{
    const Com_PduConfigType duplicate_pdu[] = {pdus[0], {0u, TRUE, 4u, 0u, 1u, 1u, 0u}};
    const Com_SignalConfigType duplicate_signal[] = {
        signals[0],
        {10u, COM_UINT32, 0u, 32u, FALSE, 9u, 50u, 43u, NULL_PTR, 0u}};
    const Com_SignalConfigType duplicate_handle[] = {
        signals[0],
        {11u, COM_UINT32, 0u, 32u, FALSE, 9u, 50u, 17u, NULL_PTR, 0u}};
    const Com_PduConfigType tx_pdu[] = {{0u, FALSE, 4u, 0u, 0u, 1u, 0u}};
    const Com_ConfigType invalid[] = {
        {NULL_PTR, 3u, signals, 3u, 0u, receive, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {pdus, 0u, signals, 3u, 0u, receive, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {pdus, 3u, signals, 3u, 0u, NULL_PTR, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {pdus, 3u, signals, 3u, 0u, receive, NULL_PTR, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {duplicate_pdu, 2u, signals, 2u, 0u, receive, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {pdus, 2u, duplicate_signal, 2u, 0u, receive, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {pdus, 2u, duplicate_handle, 2u, 0u, receive, timeout, NULL_PTR, NULL_PTR, NULL_PTR, 0u},
        {tx_pdu,
         1u,
         signals,
         1u,
         0u,
         NULL_PTR,
         NULL_PTR,
         NULL_PTR,
         unexpected_rejection,
         NULL_PTR,
         0u},
        {tx_pdu,
         1u,
         signals,
         1u,
         0u,
         NULL_PTR,
         NULL_PTR,
         unexpected_transmit,
         NULL_PTR,
         NULL_PTR,
         0u},
    };
    Com_ConfigType over_capacity = configuration;
    over_capacity.pdu_count = COM_PDU_CAPACITY + 1u;
    reject_configuration(NULL_PTR);
    reject_configuration(&over_capacity);
    for (unsigned index = 0u; index < sizeof(invalid) / sizeof(invalid[0]); ++index) {
        reject_configuration(&invalid[index]);
    }
}

static void periods(unsigned count)
{
    unsigned index;
    for (index = 0u; index < count; ++index) {
        Ecu_ComMainFunctionRx();
    }
}
int main(void)
{
    /* R24-11 BSWGeneral Appendix A.2 and the module API tables, independent of runtime. */
    assert(COM_MODULE_ID == 50u);
    void (*initialize)(const Com_ConfigType *) = Com_Init;
    void (*deinitialize)(void) = Com_DeInit;
    Com_StatusType (*status)(void) = Com_GetStatus;
    uint8 (*read)(Com_SignalIdType, void *) = Com_ReceiveSignal;
    uint8 (*write)(Com_SignalIdType, const void *) = Com_SendSignal;
    void (*start)(Com_IpduGroupIdType, boolean) = Com_IpduGroupStart;
    void (*stop)(Com_IpduGroupIdType) = Com_IpduGroupStop;
    void (*enable)(Com_IpduGroupIdType) = Com_EnableReceptionDM;
    void (*disable)(Com_IpduGroupIdType) = Com_DisableReceptionDM;
    void (*rx)(PduIdType, const PduInfoType *) = Com_RxIndication;
    Std_ReturnType (*pull)(PduIdType, PduInfoType *) = Com_TriggerTransmit;
    void (*confirm)(PduIdType, Std_ReturnType) = Com_TxConfirmation;
    uint32 value = 99u;
    uint8 payload[] = {0x78u, 0x56u, 0x34u, 0x12u};
    PduInfoType info = {payload, NULL_PTR, 4u};
    PduInfoType short_info = {payload, NULL_PTR, 3u};
    unsigned acknowledged;
    assert(COM_UNINIT == 0 && COM_SERVICE_NOT_AVAILABLE == 0x80u && COM_BUSY == 0x81u);
    assert(sizeof(Com_SignalIdType) == 2u && sizeof(Com_IpduGroupIdType) == 2u);
    assert(sizeof(PduIdType) == 1u && sizeof(PduLengthType) == 2u);
    assert(sizeof(CbkHandleIdType) == 2u);
    assert(BUFREQ_OK == 0 && BUFREQ_E_NOT_OK == 1 && BUFREQ_E_BUSY == 2 && BUFREQ_E_OVFL == 3);
    assert(TP_DATACONF == 0 && TP_DATARETRY == 1 && TP_CONFPENDING == 2);
    assert(status() == COM_UNINIT);
    assert(read(10u, &value) == COM_SERVICE_NOT_AVAILABLE && value == 99u);
    assert(write(10u, &value) == COM_SERVICE_NOT_AVAILABLE);
    periods(5u);
    reject_configurations();
    initialize(&configuration);
    assert(status() == COM_INIT);
    assert(read(10u, &value) == COM_SERVICE_NOT_AVAILABLE && value == 7u);
    rx(0u, &info);
    assert(acknowledgments[0] == 0u);
    start(1u, TRUE);
    assert(read(10u, &value) == COM_SERVICE_NOT_AVAILABLE);
    start(0u, TRUE);
    assert(read(10u, &value) == E_OK && value == 7u);
    assert(read(11u, &value) == E_OK && value == 9u);
    periods(100u);
    assert(timeouts[0] == 0u && timeouts[1] == 0u);
    rx(0u, NULL_PTR);
    rx(0u, &short_info);
    rx(9u, &info);
    assert(acknowledgments[0] == 0u);
    Ecu_ComReceptionBeforeMain(FALSE); /* Epoch0 has no pending periodic execution. */
    rx(0u, &info);
    rx(2u, &info);
    assert(acknowledgments[0] == 1u && acknowledgments[2] == 1u);
    assert(read(10u, &value) == E_OK && value == 0x12345678u);
    assert(read(99u, &value) == E_NOT_OK && value == 0x12345678u);
    assert(read(10u, NULL_PTR) == E_NOT_OK);
    assert(write(10u, &value) == E_NOT_OK);
    assert(pull(0u, &info) == E_NOT_OK);
    confirm(0u, E_OK);
    /* Started without enabled DM: the group's I-PDUs are not monitored (SWS_Com_00772). */
    periods(100u);
    assert(timeouts[0] == 0u && timeouts[1] == 0u);
    enable(0u);
    rx(0u, &info);
    periods(29u);
    assert(timeouts[0] == 0u);
    enable(0u); /* Already enabled: do not reset the running timer. */
    periods(1u);
    assert(timeouts[0] == 1u && timeouts[1] == 0u && timeouts[2] == 0u);
    assert(read(10u, &value) == E_OK && value == 0x12345678u); /* NONE retains value. */
    periods(30u);
    assert(timeouts[0] == 2u);
    Ecu_ComReceptionBeforeMain(TRUE); /* Receive before this period's check. */
    rx(0u, &info);
    rx(1u, &info);
    periods(1u);
    periods(29u);
    assert(timeouts[0] == 2u && timeouts[1] == 0u);
    periods(1u);
    assert(timeouts[0] == 3u && timeouts[1] == 0u);
    periods(20u);
    assert(timeouts[1] == 1u && timeouts[2] == 0u);
    /* A short PDU resets I-PDU DM first but notifies no incomplete signal (00396, 00574). */
    acknowledged = acknowledgments[0];
    rx(0u, &short_info);
    periods(29u);
    assert(timeouts[0] == 3u && acknowledgments[0] == acknowledged);
    assert(read(10u, &value) == E_OK && value == 0x12345678u);
    periods(1u);
    assert(timeouts[0] == 4u && timeouts[1] == 1u);
    disable(0u);
    disable(0u); /* Already disabled: ignored. */
    periods(100u);
    assert(timeouts[0] == 4u && timeouts[1] == 1u);
    payload[0] = 42u;
    payload[1] = 0u;
    payload[2] = 0u;
    payload[3] = 0u;
    rx(0u, &info);
    assert(read(10u, &value) == E_OK && value == 42u);
    enable(0u);
    periods(100u); /* first timeout zero: enabling alone does not restart regular DM. */
    assert(timeouts[0] == 4u && timeouts[1] == 1u);
    rx(0u, &info);
    periods(30u);
    assert(timeouts[0] == 5u);
    stop(0u);
    payload[0] = 43u;
    rx(0u, &info);
    periods(100u);
    assert(timeouts[0] == 5u);
    assert(read(10u, &value) == COM_SERVICE_NOT_AVAILABLE && value == 42u);
    start(0u, FALSE);
    assert(read(10u, &value) == E_OK && value == 42u);
    start(0u, TRUE); /* Already started: initialization must not erase buffered data. */
    assert(read(10u, &value) == E_OK && value == 42u);
    stop(0u);
    start(0u, TRUE);
    assert(read(10u, &value) == E_OK && value == 7u);
    rx(0u, &info);
    assert(read(10u, &value) == E_OK && value == 43u);
    deinitialize();
    value = 55u;
    assert(status() == COM_UNINIT);
    assert(read(10u, &value) == COM_SERVICE_NOT_AVAILABLE && value == 55u);
    rx(0u, &info);
    periods(100u);
    initialize(&configuration);
    assert(read(10u, &value) == COM_SERVICE_NOT_AVAILABLE && value == 7u);
    return 0;
}
