/** Independent fixed R24-11 mode/demand oracle with actual CAN/COM chain.
 * Observers/configured user callouts never replace standard module functions. The
 * Dcm notifications ComM is configured with are observers here; ComM reaches BswM
 * directly, so each actual mode reaches both exactly once.
 */
#include "ComM.h"
#include "ComM_BswM.h"
#include "ComM_Dcm.h"
#include "ComM_EcuM.h"
#include "ComM_Internal.h"
#include "BswM.h"
#include "BswM_ComM.h"
#include "SchM_BswM.h"
#include "Ecu_HostBusSM.h"
#include "Can.h"
#include "Can_Host.h"
#include "SchM_Can.h"
#include "Com.h"
#include "Com_Internal.h"
#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_CanIf.h"
#include "LSduR.h"
#include "LSduR_PduR.h"
#include "LSduR_CanIf.h"
#include "Det.h"
#include "Ecu_Config.h"
#include <assert.h>
static unsigned indications[3];
static unsigned actions;
static unsigned frames;
static unsigned errors;
static unsigned receptions;
static unsigned action_depth;
static boolean postpone;
static Std_ReturnType action_result;
const EcuPolicyConfig Ecu_Policy = {.tx_confirmation = ECU_TX_SYNCHRONOUS};
static EcuStatus sink(uint32 id, uint8 length, const uint8 data[8])
{
    assert(id == 0x456u && length == 4u && data[0] == 42u && data[1] == 0u);
    ++frames;
    return ECU_OK;
}
static void receive(CbkHandleIdType handle)
{
    assert(handle == 17u);
    ++receptions;
}
static void timeout(CbkHandleIdType handle) { assert(handle == 17u); }
static ComM_ModeType last_action = 99u;
/* Dcm_ComM_<Mode>ComModeEntered observers: BswM already arbitrated the same mode. */
static void indication(uint8 NetworkId, ComM_ModeType ComMode)
{
    ComM_ModeType actual = 99u;
    assert(NetworkId == 7u && last_action == ComMode && action_depth == 0u);
    assert(Ecu_HostBusSM_GetCurrentComMode(NetworkId, &actual) == E_OK && actual == ComMode);
    ++indications[ComMode];
}
static void no_entered(uint8 NetworkId) { indication(NetworkId, COMM_NO_COMMUNICATION); }
static void silent_entered(uint8 NetworkId) { indication(NetworkId, COMM_SILENT_COMMUNICATION); }
static void full_entered(uint8 NetworkId) { indication(NetworkId, COMM_FULL_COMMUNICATION); }
static Std_ReturnType action(NetworkHandleType Network, ComM_ModeType Mode)
{
    last_action = Mode;
    ++action_depth;
    assert(action_depth == 1u); /* IMMEDIATE reentrant input is postponed, not recursive. */
    ++actions;
    if (postpone == TRUE) {
        postpone = FALSE;
        BswM_ComM_CurrentMode(Network, COMM_NO_COMMUNICATION);
    }
    action_result = Ecu_HostBusSM_ApplyMode(Network, Mode);
    --action_depth;
    return action_result;
}
static Std_ReturnType error(uint16 module, uint8 instance, uint8 api, uint8 code)
{
    assert(module == 60u && instance == 0u && api == 0x49u && code == 70u);
    ++errors;
    return E_NOT_OK;
}
static const Det_ErrorHookType error_hooks[] = {error};
static const Det_ConfigType det = {NULL_PTR, 0u, error_hooks, 1u};
static const Com_PduConfigType pdus[] = {{1u, TRUE, 4u, 0u, 0u, 1u}, {2u, FALSE, 4u, 0u, 1u, 1u}};
static const Com_SignalConfigType signals[] = {{10u, COM_UINT32, 0u, 32u, FALSE, 7u, 30u, 17u},
                                               {11u, COM_UINT32, 0u, 32u, FALSE, 9u, 0u, 0u}};
static void rejection(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
}
static const Com_ConfigType com = {
    pdus, 2u, signals, 2u, 0u, receive, timeout, PduR_ComTransmit, rejection};
static const PduR_RxRouteType pdur_rx[] = {{31u, 1u, Com_RxIndication, NULL_PTR, 0u}};
static const PduR_TxRouteType pdur_tx[] = {{PDUR_UP_COM,
                                            2u,
                                            PDUR_LO_LSDUR,
                                            41u,
                                            LSduR_PduRTransmit,
                                            Com_TxConfirmation,
                                            Com_TriggerTransmit}};
static const PduR_PBConfigType pdur = {23u, pdur_rx, 1u, pdur_tx, 1u, NULL_PTR, 0u};
static const LSduR_RxRouteType ls_rx[] = {{21u, 31u, PduR_CanIfRxIndication}};
static const LSduR_TxRouteType ls_tx[] = {
    {LSDUR_UP_PDUR, 41u, 51u, PduR_CanIfTxConfirmation, PduR_CanIfTriggerTransmit}};
static const LSduR_PBConfigType ls = {29u, ls_rx, 1u, ls_tx, 1u};
static const CanIf_RxPduConfigType canif_rx[] = {
    {0x123u, 21u, 4u, FALSE, 9u, 11u, 0u, 0u, CANIF_UL_LSDUR}};
static const CanIf_TxPduConfigType canif_tx[] = {{0x456u, 51u, 4u, 9u, 17u, 0u, 0u}};
static const CanIf_ControllerConfigType canif_controllers[] = {{9u, 7u}};
static const CanIf_ConfigType canif = {canif_rx,
                                       1u,
                                       canif_tx,
                                       1u,
                                       Ecu_HostBusSM_ControllerModeIndication,
                                       Ecu_HostBusSM_ControllerBusOff,
                                       canif_controllers,
                                       1u};
static const Can_ConfigType can = {.sink = sink};
static const NetworkHandleType user_channels[] = {7u};
static const ComM_UserModeConfigType users[] = {{17u, user_channels, 1u, NULL_PTR},
                                                {43u, user_channels, 1u, NULL_PTR}};
static const ComM_ChannelConfigType channels[] = {
    {7u, 3u, no_entered, silent_entered, full_entered}};
static const ComM_ConfigType comm = {
    channels, 1u, users, 2u, Ecu_HostBusSM_RequestComMode, Ecu_HostBusSM_GetCurrentComMode};
static const Ecu_HostBusSM_ChannelConfigType bus_channels[] = {{7u, 9u}};
static const Ecu_HostBusSM_ConfigType cdd = {bus_channels, 1u};
static const BswM_ConfigType bswm = {user_channels, 1u, action, NULL_PTR};

static void reject_bswm_configurations(void)
{
    const BswM_ConfigType missing_action = {user_channels, 1u, NULL_PTR, NULL_PTR};
    BswM_Init(NULL_PTR);
    BswM_ComM_CurrentMode(7u, COMM_FULL_COMMUNICATION);
    assert(actions == 0u);
    BswM_Init(&missing_action);
    BswM_ComM_CurrentMode(7u, COMM_FULL_COMMUNICATION);
    assert(actions == 0u);
}

static void reject_comm_configuration(const ComM_ConfigType *configuration)
{
    ComM_InitStatusType status = COMM_INIT;
    ComM_ModeType mode = 99u;
    ComM_Init(configuration);
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_UNINIT);
    assert(ComM_GetCurrentComMode(17u, &mode) == E_NOT_OK && mode == 99u);
}

static void reject_comm_configurations(void)
{
    static const NetworkHandleType wrong_channel[] = {8u};
    const ComM_UserModeConfigType bad_users[] = {
        {COMM_NOT_USED_USER_ID, user_channels, 1u, NULL_PTR},
        {17u, NULL_PTR, 1u, NULL_PTR},
        {17u, user_channels, 0u, NULL_PTR},
        {17u, wrong_channel, 1u, NULL_PTR},
    };
    const ComM_UserModeConfigType duplicate[] = {users[0], users[0]};
    ComM_ConfigType invalid = comm;
    ComM_ChannelConfigType bad_channel = channels[0];
    reject_comm_configuration(NULL_PTR);
    invalid.channel_count = 257u;
    reject_comm_configuration(&invalid);
    invalid.channel_count = 0u;
    reject_comm_configuration(&invalid);
    invalid = comm;
    invalid.channels = NULL_PTR;
    reject_comm_configuration(&invalid);
    invalid = comm;
    invalid.user_count = 0u;
    reject_comm_configuration(&invalid);
    invalid.user_count = 33u;
    reject_comm_configuration(&invalid);
    invalid = comm;
    invalid.users = NULL_PTR;
    reject_comm_configuration(&invalid);
    invalid.users = duplicate;
    reject_comm_configuration(&invalid);
    invalid.user_count = 1u;
    for (unsigned index = 0u; index < sizeof(bad_users) / sizeof(bad_users[0]); ++index) {
        invalid.users = &bad_users[index];
        reject_comm_configuration(&invalid);
    }
    invalid = comm;
    invalid.request = NULL_PTR;
    reject_comm_configuration(&invalid);
    invalid = comm;
    invalid.current = NULL_PTR;
    reject_comm_configuration(&invalid);
    invalid = comm;
    invalid.channels = &bad_channel;
    bad_channel.dcm_silent = NULL_PTR;
    reject_comm_configuration(&invalid);
    bad_channel = channels[0];
    bad_channel.dcm_full = NULL_PTR;
    reject_comm_configuration(&invalid);
}

static void current(ComM_ModeType expected)
{
    ComM_ModeType value = 99u;
    assert(ComM_GetCurrentComMode(17u, &value) == E_OK && value == expected);
}
static void buffer(void)
{
    uint32 value = 0u;
    uint32 sent = 42u;
    assert(Com_ReceiveSignal(10u, &value) == E_OK && value == 42u);
    assert(Com_SendSignal(11u, &sent) == E_OK);
}
int main(void)
{
    void (*init)(const ComM_ConfigType *) = ComM_Init;
    Std_ReturnType (*request)(ComM_UserHandleType, ComM_ModeType) = ComM_RequestComMode;
    void (*allowed)(NetworkHandleType, boolean) = ComM_CommunicationAllowed;
    Std_ReturnType (*inhibition_status)(NetworkHandleType, ComM_InhibitionStatusType *) =
        ComM_GetInhibitionStatus;
    Std_ReturnType (*classification)(ComM_InhibitionStatusType) = ComM_SetECUGroupClassification;
    Std_ReturnType (*pnc_current)(ComM_UserHandleType, ComM_ModeType *) = ComM_GetCurrentPNCComMode;
    void (*wake_up)(NetworkHandleType) = ComM_EcuM_WakeUpIndication;
    void (*bswm_main)(void) = BswM_MainFunction;
    void (*active)(NetworkHandleType) = ComM_DCM_ActiveDiagnostic;
    void (*inactive)(NetworkHandleType) = ComM_DCM_InactiveDiagnostic;
    void (*bus_indication)(NetworkHandleType, ComM_ModeType) = ComM_BusSM_ModeIndication;
    void (*bswm_init)(const BswM_ConfigType *) = BswM_Init;
    void (*bswm_mode)(NetworkHandleType, ComM_ModeType) = BswM_ComM_CurrentMode;
    Std_ReturnType (*bus_request)(NetworkHandleType, ComM_ModeType) = Ecu_HostBusSM_RequestComMode;
    Std_ReturnType (*bus_get)(NetworkHandleType, ComM_ModeType *) = Ecu_HostBusSM_GetCurrentComMode;
    ComM_ModeType value = 99u;
    ComM_InhibitionStatusType inhibition = 0xa5u;
    ComM_InitStatusType status = COMM_INIT;
    Std_ReturnType (*canif_error)(uint8, Can_ErrorStateType *) = CanIf_GetControllerErrorState;
    Std_ReturnType (*rx_counter)(uint8, uint8 *) = CanIf_GetControllerRxErrorCounter;
    Std_ReturnType (*tx_counter)(uint8, uint8 *) = CanIf_GetControllerTxErrorCounter;
    uint8 counter = 0xa5u;
    Can_ErrorStateType error_state = CAN_ERRORSTATE_PASSIVE;
    Can_ControllerStateType controller_state = CAN_CS_SLEEP;
    CanIf_PduModeType pdu_mode = CANIF_ONLINE;
    uint8 bytes[8] = {42u, 0u, 0u, 0u, 0u, 0u, 0u, 0u};
    const PduInfoType info = {bytes, NULL_PTR, 4u};
    unsigned saved;
    unsigned i;
    assert(sizeof(ComM_ModeType) == 1u && sizeof(ComM_UserHandleType) == 2u);
    assert(sizeof(BswM_ModeType) == 2u && sizeof(BswM_UserType) == 2u);
    assert(sizeof(ComM_InhibitionStatusType) == 1u);
    assert(COMM_E_MODE_LIMITATION == 2u && COMM_E_MULTIPLE_PNC_ASSIGNED == 3u &&
           COMM_E_NO_PNC_ASSIGNED == 4u && COMM_E_LEARNING_ACTIVE == 5u);
    assert(WakeupInhibitionActive_BflMask == 1u && WakeupInhibitionActive_BflPn == 0u &&
           WakeupInhibitionActive_BflLn == 1u && LimitedToNoCom_BflMask == 2u &&
           LimitedToNoCom_BflPn == 1u && LimitedToNoCom_BflLn == 1u);
    assert(inhibition_status(7u, &inhibition) == E_NOT_OK && inhibition == 0xa5u);
    assert(classification(3u) == E_NOT_OK);
    assert(pnc_current(17u, &value) == E_NOT_OK && value == 99u);
    wake_up(7u);
    bswm_main();
    assert(actions == 0u);
    assert(COMM_NO_COMMUNICATION == 0u && COMM_SILENT_COMMUNICATION == 1u &&
           COMM_FULL_COMMUNICATION == 2u && COMM_FULL_COMMUNICATION_WITH_WAKEUP_REQUEST == 3u &&
           COMM_SILENT_COM == 4u && COMM_NOT_USED_USER_ID == 65535u);
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_UNINIT);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_NOT_OK);
    assert(ComM_GetCurrentComMode(17u, &value) == E_NOT_OK && value == 99u);
    assert(bus_get(7u, &value) == E_NOT_OK && value == 99u);
    bswm_mode(7u, COMM_FULL_COMMUNICATION);
    assert(actions == 0u);
    assert(canif_error(9u, &error_state) == E_NOT_OK && error_state == CAN_ERRORSTATE_PASSIVE);
    assert(rx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(tx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    Det_Init(&det);
    reject_bswm_configurations();
    reject_comm_configurations();
    assert(errors == 0u);
    Com_Init(&com);
    Com_IpduGroupStart(0u, TRUE);
    Com_EnableReceptionDM(0u);
    PduR_Init(&pdur);
    LSduR_Init(&ls);
    CanIf_Init(&canif);
    Can_Init(&can);
    assert(rx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(tx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(rx_counter(7u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(tx_counter(7u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(rx_counter(9u, NULL_PTR) == E_NOT_OK);
    assert(tx_counter(9u, NULL_PTR) == E_NOT_OK);
    assert(Can_GetControllerMode(0u, &controller_state) == E_NOT_OK &&
           controller_state == CAN_CS_SLEEP);
    assert(Can_GetControllerMode(7u, &controller_state) == E_OK &&
           controller_state == CAN_CS_STOPPED);
    assert(CanIf_GetControllerMode(7u, &controller_state) == E_NOT_OK);
    assert(CanIf_GetControllerMode(9u, &controller_state) == E_OK &&
           controller_state == CAN_CS_STOPPED);
    assert(CanIf_GetPduMode(7u, &pdu_mode) == E_NOT_OK && pdu_mode == CANIF_ONLINE);
    assert(CanIf_GetPduMode(9u, &pdu_mode) == E_OK && pdu_mode == CANIF_OFFLINE);
    assert(canif_error(9u, &error_state) == E_OK && error_state == CAN_ERRORSTATE_ACTIVE);
    error_state = CAN_ERRORSTATE_PASSIVE;
    assert(canif_error(7u, &error_state) == E_NOT_OK && error_state == CAN_ERRORSTATE_PASSIVE);
    assert(canif_error(9u, NULL_PTR) == E_NOT_OK);
    assert(CanIf_SetControllerMode(7u, CAN_CS_STARTED) == E_NOT_OK);
    assert(Can_SetControllerMode(0u, CAN_CS_STARTED) == E_NOT_OK);
    {
        const Ecu_HostBusSM_ChannelConfigType invalid_mapping = {7u, 7u};
        const Ecu_HostBusSM_ConfigType invalid_provider = {&invalid_mapping, 1u};
        Ecu_HostBusSM_Init(&invalid_provider);
        assert(bus_get(7u, &value) == E_NOT_OK && value == 99u);
    }
    Ecu_HostBusSM_Init(&cdd);
    bswm_init(&bswm);
    init(&comm);
    assert(actions == 0u && indications[0] == 0u); /* No init mode notification. */
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    assert(ComM_GetStatus(NULL_PTR) == E_NOT_OK);
    assert(inhibition_status(7u, &inhibition) == E_OK && inhibition == 0u);
    inhibition = 0xa5u;
    assert(inhibition_status(99u, &inhibition) == E_NOT_OK && inhibition == 0xa5u);
    assert(inhibition_status(7u, NULL_PTR) == E_NOT_OK);
    assert(classification(0u) == E_OK && classification(3u) == E_OK);
    assert(inhibition_status(7u, &inhibition) == E_OK && inhibition == 0u);
    assert(pnc_current(17u, &value) == 4u && value == 4u);
    value = 99u;
    assert(pnc_current(43u, &value) == COMM_E_NO_PNC_ASSIGNED && value == COMM_E_NO_PNC_ASSIGNED);
    value = 99u;
    assert(pnc_current(99u, &value) == E_NOT_OK && value == 99u);
    assert(pnc_current(17u, NULL_PTR) == E_NOT_OK);
    assert(request(65535u, COMM_FULL_COMMUNICATION) == E_NOT_OK);
    assert(request(17u, COMM_SILENT_COMMUNICATION) == E_NOT_OK);
    assert(request(17u, 3u) == E_NOT_OK);
    assert(ComM_GetRequestedComMode(99u, &value) == E_NOT_OK && value == 99u);
    assert(ComM_GetRequestedComMode(17u, NULL_PTR) == E_NOT_OK);
    assert(ComM_GetMaxComMode(17u, &value) == E_OK && value == COMM_FULL_COMMUNICATION);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_REQUEST_PENDING);
    current(COMM_NO_COMMUNICATION);
    assert(indications[2] == 0u);
    assert(request(17u, COMM_NO_COMMUNICATION) == E_OK);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_NO_PENDING_REQUEST);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK);
    allowed(99u, TRUE);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_REQUEST_PENDING);
    allowed(7u, TRUE);
    current(COMM_NO_COMMUNICATION); /* Real driver STARTED, but no PDU ONLINE indication yet. */
    assert(indications[2] == 0u && actions == 0u);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED); /* minimum tick 1 of 3 */
    assert(indications[2] == 0u);
    Can_MainFunction_Wakeup();
    current(COMM_FULL_COMMUNICATION);
    assert(indications[2] == 1u && actions == 1u);
    assert(classification(1u) == E_OK); /* Runtime mask does not activate disabled features. */
    assert(inhibition_status(7u, &inhibition) == E_OK && inhibition == 0u);
    current(COMM_FULL_COMMUNICATION);
    {
        const Can_HwType wrong_controller = {0x123u, 11u, 7u};
        const Can_HwType wrong_hoh = {0x123u, 0u, 9u};
        CanIf_RxIndication(&wrong_controller, &info);
        CanIf_RxIndication(&wrong_hoh, &info);
        assert(receptions == 0u);
    }
    assert(Can_Inject(0x123u, 4u, bytes, 0u) == ECU_OK && receptions == 1u);
    buffer();
    Ecu_ComMainFunctionTx();
    assert(Can_HostFlush() == ECU_OK && frames == 1u);
    {
        const Can_PduType wrong_hth = {51u, 4u, 0x456u, bytes};
        assert(Can_Write(0u, &wrong_hth) == E_NOT_OK);
        assert(Can_TransmitPdu(51u, 0x456u, 4u, bytes) == ECU_OK);
        assert(frames == 2u); /* Host adapter must also use the configured HTH17. */
    }
    assert(request(43u, COMM_FULL_COMMUNICATION) == E_OK);
    assert(request(17u, COMM_NO_COMMUNICATION) == E_OK);
    assert(ComM_GetRequestedComMode(17u, &value) == E_OK && value == COMM_NO_COMMUNICATION);
    active(7u);
    assert(request(43u, COMM_NO_COMMUNICATION) == E_OK);
    allowed(7u, FALSE); /* In FULL this cannot act as a stop command. */
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED); /* tick 2 */
    assert(ComM_RunChannel(7u) ==
           COMM_FULL_COM_NETWORK_REQUESTED); /* tick 3, diagnosis still active */
    inactive(99u);                           /* Unknown channel cannot release mapped diagnosis. */
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    inactive(7u);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
    for (i = 0u; i < 10u; ++i) {
        assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
        current(COMM_FULL_COMMUNICATION); /* NM NONE/CDD must not invent automatic shutdown. */
    }
    active(7u); /* Re-entering NETWORK_REQUESTED starts a fresh minimum timer. */
    inactive(7u);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK); /* repeated FULL does not reset timer */
    assert(request(17u, COMM_NO_COMMUNICATION) == E_OK);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
    current(COMM_FULL_COMMUNICATION);
    ComM_DeInit();
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    /* Actual bus-off with persistent FULL: every subsequent main remains factual. */
    allowed(7u, TRUE);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK);
    assert(canif_error(9u, &error_state) == E_OK && error_state == CAN_ERRORSTATE_ACTIVE);
    Can_SetMode(CAN_BUS_OFF);
    assert(canif_error(9u, &error_state) == E_OK && error_state == CAN_ERRORSTATE_BUSOFF);
    assert(rx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(tx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    current(COMM_NO_COMMUNICATION);
    saved = indications[2];
    for (i = 0u; i < 10u; ++i) {
        assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
        current(COMM_NO_COMMUNICATION);
        assert(Can_GetControllerErrorState(7u, &error_state) == E_OK &&
               error_state == CAN_ERRORSTATE_BUSOFF);
        assert(indications[2] == saved);
        buffer(); /* lower loss never stops COM groups or buffered access */
    }
    /* BusOff leaves TX_OFFLINE: refused without CANIF_E_STOPPED
     * (Verifies: SWS_CANIF_00866, 00382). */
    assert(CanIf_Transmit(51u, &info) == E_NOT_OK && errors == 0u);
    Can_SetMode(CAN_STARTED); /* Explicit existing controlled-host recovery. */
    assert(rx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(tx_counter(9u, &counter) == E_NOT_OK && counter == 0xa5u);
    assert(canif_error(9u, &error_state) == E_OK && error_state == CAN_ERRORSTATE_ACTIVE);
    current(COMM_FULL_COMMUNICATION);
    assert(indications[2] == saved + 1u);
    /* Normal owner STOP precursor: release persistent user, then actual provider stop. */
    assert(request(17u, COMM_NO_COMMUNICATION) == E_OK);
    saved = indications[0];
    assert(bus_request(7u, COMM_NO_COMMUNICATION) == E_OK);
    current(COMM_NO_COMMUNICATION);
    assert(indications[0] == saved); /* No completion before real polling. */
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
    Can_MainFunction_Wakeup();
    assert(indications[0] == saved + 1u && last_action == COMM_NO_COMMUNICATION);
    /* The actual NO reaches BswM and Dcm, but NM NONE has no bus-driven channel
     * transition (Figure 7.7): READY_SLEEP stays, and no FULL is re-requested. */
    for (i = 0u; i < 10u; ++i) {
        assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
        current(COMM_NO_COMMUNICATION);
        buffer();
    }
    ComM_DeInit(); /* Not in NO mode (SWS_ComM_00794). */
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    /* Failed FULL direction action cannot start stopped driver or fabricate FULL. */
    bswm_mode(7u, COMM_FULL_COMMUNICATION);
    assert(action_result == E_NOT_OK);
    current(COMM_NO_COMMUNICATION);
    assert(bus_request(7u, COMM_SILENT_COMMUNICATION) == E_OK);
    Can_MainFunction_Wakeup();
    current(COMM_SILENT_COMMUNICATION);
    assert(Can_Inject(0x123u, 4u, bytes, 0u) == ECU_OK && receptions == 2u);
    /* SILENT keeps the channel TX_OFFLINE: no CANIF_E_STOPPED (Verifies: SWS_CANIF_00382). */
    assert(CanIf_Transmit(51u, &info) == E_NOT_OK && errors == 0u);
    assert(indications[1] == 1u && last_action == COMM_SILENT_COMMUNICATION);
    /* READY_SLEEP -> NETWORK_REQUESTED stays in FULL: no new bus request. */
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    current(COMM_SILENT_COMMUNICATION);
    saved = actions;
    bswm_mode(99u, COMM_NO_COMMUNICATION);
    bswm_mode(7u, 3u);
    bus_indication(99u, COMM_NO_COMMUNICATION);
    bus_indication(7u, 99u);
    assert(actions == saved);
    bswm_mode(7u, COMM_NO_COMMUNICATION); /* Real IMMEDIATE rule changes lower directions. */
    current(COMM_NO_COMMUNICATION);
    (void)Can_Inject(0x123u, 4u, bytes, 0u); /* Dropped by the driver or the OFFLINE channel. */
    assert(receptions == 2u);
    buffer();
    bswm_mode(7u, COMM_FULL_COMMUNICATION);
    current(COMM_FULL_COMMUNICATION);
    postpone = TRUE;
    saved = actions;
    bswm_mode(7u, COMM_FULL_COMMUNICATION);
    assert(actions == saved + 2u && action_depth == 0u);
    current(COMM_NO_COMMUNICATION); /* Postponed NO runs after current FULL action. */
    bswm_mode(7u, COMM_FULL_COMMUNICATION);
    BswM_Deinit();
    saved = actions;
    bswm_mode(7u, COMM_NO_COMMUNICATION);
    assert(actions == saved);
    current(COMM_FULL_COMMUNICATION);
    bswm_init(&bswm);
    /* ComM restart resets demand/Allowed; it must obtain actual mode via provider. */
    saved = indications[0];
    init(&comm);
    assert(inhibition_status(7u, &inhibition) == E_OK && inhibition == 0u);
    current(COMM_NO_COMMUNICATION);  /* Re-init requests actual NO, not inherited FULL. */
    assert(indications[0] == saved); /* Default NO is not a mode change notification. */
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_REQUEST_PENDING);
    allowed(7u, TRUE);
    current(COMM_NO_COMMUNICATION); /* Old STOP pending rejects the new START request. */
    Can_MainFunction_Wakeup();
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    current(COMM_NO_COMMUNICATION);
    {
        const unsigned before = receptions;
        (void)Can_Inject(0x123u, 4u, bytes, 0u); /* Not delivered before PDU ONLINE. */
        assert(receptions == before);
    }
    Can_MainFunction_Wakeup();
    current(COMM_FULL_COMMUNICATION);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    assert(request(17u, COMM_NO_COMMUNICATION) == E_OK);
    assert(bus_request(7u, COMM_NO_COMMUNICATION) == E_OK);
    Can_MainFunction_Wakeup();
    current(COMM_NO_COMMUNICATION);
    ComM_DeInit(); /* Actual NO, but the channel is still in FULL. */
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    init(&comm); /* Only a restart returns NM NONE to NO. */
    /* NO_COM_NO_PENDING_REQUEST alone does not end ComM: the actual mode must be NO. */
    assert(bus_request(7u, COMM_FULL_COMMUNICATION) == E_OK);
    Can_MainFunction_Wakeup();
    current(COMM_FULL_COMMUNICATION);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_NO_PENDING_REQUEST);
    ComM_DeInit();
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    assert(bus_request(7u, COMM_NO_COMMUNICATION) == E_OK);
    Can_MainFunction_Wakeup();
    current(COMM_NO_COMMUNICATION);
    Ecu_HostBusSM_DeInit();
    ComM_DeInit(); /* An unreadable actual mode is not NO. */
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    Ecu_HostBusSM_Init(&cdd);
    ComM_DeInit();
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_UNINIT);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_NOT_OK);
    /* A mapped EcuM wake-up is an independent pending request, even with no
     * ordinary user or diagnostic activity. Only actual CAN completion opens it.
     */
    saved = actions;
    wake_up(7u); /* UNINIT: no state effect. */
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_UNINIT);
    bswm_main();
    assert(actions == saved);
    init(&comm);
    assert(request(17u, COMM_FULL_COMMUNICATION) == E_OK);
    init(&comm); /* A restart enters NO and clears every user request (SWS_ComM_00582). */
    assert(ComM_GetRequestedComMode(17u, &value) == E_OK && value == COMM_NO_COMMUNICATION);
    wake_up(99u);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_NO_PENDING_REQUEST);
    current(COMM_NO_COMMUNICATION);
    wake_up(7u);
    for (i = 0u; i < 3u; ++i) {
        assert(ComM_RunChannel(7u) == COMM_NO_COM_REQUEST_PENDING);
        current(COMM_NO_COMMUNICATION);
    }
    assert(ComM_GetRequestedComMode(17u, &value) == E_OK && value == COMM_NO_COMMUNICATION);
    assert(request(17u, COMM_NO_COMMUNICATION) == E_OK);
    inactive(7u);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_REQUEST_PENDING);
    ComM_DeInit();
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_INIT);
    init(&comm); /* Re-init discards the previous lifetime's wake-up request. */
    assert(ComM_RunChannel(7u) == COMM_NO_COM_NO_PENDING_REQUEST);
    wake_up(7u);
    allowed(99u, TRUE);
    assert(ComM_RunChannel(7u) == COMM_NO_COM_REQUEST_PENDING);
    bswm_main();
    assert(actions == saved); /* All-IMMEDIATE main does not rerun any action. */
    saved = indications[2];
    allowed(7u, TRUE);
    current(COMM_NO_COMMUNICATION);
    assert(indications[2] == saved);
    Can_MainFunction_Mode();
    current(COMM_FULL_COMMUNICATION);
    assert(indications[2] == saved + 1u);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED); /* minimum tick 1 */
    wake_up(7u); /* A wake-up in FULL does not restart the selected timer. */
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED); /* minimum tick 2 */
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);       /* minimum tick 3 */
    for (i = 0u; i < 5u; ++i) {
        assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
        current(COMM_FULL_COMMUNICATION);
    }
    assert(bus_request(7u, COMM_NO_COMMUNICATION) == E_OK);
    Can_MainFunction_Mode();
    current(COMM_NO_COMMUNICATION);
    ComM_DeInit();
    init(&comm);
    allowed(7u, TRUE); /* Permission alone does not request FULL. */
    assert(ComM_RunChannel(7u) == COMM_NO_COM_NO_PENDING_REQUEST);
    saved = indications[2];
    wake_up(7u);
    current(COMM_NO_COMMUNICATION);
    Can_MainFunction_Mode();
    current(COMM_FULL_COMMUNICATION);
    assert(indications[2] == saved + 1u);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_NETWORK_REQUESTED);
    assert(ComM_RunChannel(7u) == COMM_FULL_COM_READY_SLEEP);
    assert(bus_request(7u, COMM_NO_COMMUNICATION) == E_OK);
    Can_MainFunction_Mode();
    init(&comm);
    ComM_DeInit();
    assert(ComM_GetStatus(&status) == E_OK && status == COMM_UNINIT);
    Ecu_HostBusSM_DeInit();
    value = 99u;
    assert(bus_get(7u, &value) == E_NOT_OK && value == 99u);
    BswM_Deinit();
    Com_DeInit();
    CanIf_DeInit();
    Can_DeInit();
    return 0;
}
