/** @file Generated single-channel OSEK Direct NM probe with a synchronous CAN test driver. */
#include "cortex_m_port.h"
#include "Can.h"
#include "Can_Cfg.h"
#include "CanIf.h"
#include "CanSM.h"
#include "ComM.h"
#include "Det.h"
#include "LSduR.h"
#include "Nm.h"
#include "OsekNm.h"
#include <string.h>
#include "CanIf_Cfg.h"
#include "LSduR_Cfg.h"
#include "CanSM_Cfg.h"
#include "ComM_Cfg.h"
#include "OsekNm_Cfg.h"
#include "SchM_ComM.h"
#include "SchM_OsekNm.h"
#include "ComM_Internal.h"
#include "Dcm_ComM.h"
#include "ComM_Probe.inc"

#define LOCAL_NODE 1u
#define PEER_NODE  2u
#define BASE_ID    0x400u
#define ALIVE      0x01u
#define RING       0x02u
#define RING_IND   0x12u
#define RING_ACK   0x32u
#define FRAME_SIZE 8u

void Probe_Main(void);
void Probe_NetworkMode(NetworkHandleType network);
void Probe_PrepareBusSleepMode(NetworkHandleType network);
void Probe_BusSleepMode(NetworkHandleType network);

static uint32 notices;
static uint32 writes;
static uint8  frame[FRAME_SIZE];

static void
Require(boolean ok)
{
    if (!ok)
    {
        CortexM_UartPuts("PROBE_FAULT OSEKNM\n");
        CortexM_SemihostingExit(1u);
    }
}

/* Observe the actual callback order without replacing Nm or ComM dispatch. */
void
Probe_NetworkMode(NetworkHandleType network)
{
    Require((network == 0u) && (notices == 0u));
    ++notices;
    Nm_NetworkMode(network);
}

void
Probe_PrepareBusSleepMode(NetworkHandleType network)
{
    Require((network == 0u) && (notices == 1u));
    ++notices;
    Nm_PrepareBusSleepMode(network);
}

void
Probe_BusSleepMode(NetworkHandleType network)
{
    Require((network == 0u) && (notices == 2u));
    ++notices;
    Nm_BusSleepMode(network);
}

Std_ReturnType
Can_Write(Can_HwHandleType Hth, const Can_PduType *PduInfo)
{
    Require(Hth == CanConf_CanHardwareObject_Transmit);
    Require((PduInfo->id == (BASE_ID + LOCAL_NODE)) && (PduInfo->length == FRAME_SIZE));
    (void)memcpy(frame, PduInfo->sdu, sizeof(frame));
    ++writes;
    CanIf_TxConfirmation(PduInfo->swPduHandle);
    return E_OK;
}

static void
ExpectFrame(uint32 count, uint8 dest, uint8 opcode)
{
    const uint8 expected[FRAME_SIZE] = {dest, opcode, 0xffu, 0xffu, 0xffu, 0xffu, 0xffu, 0xffu};
    Require((writes == count) && (memcmp(frame, expected, sizeof(frame)) == 0));
}

static void
ExpectMode(Nm_ModeType expected, uint32 callbacks)
{
    Nm_StateType state;
    Nm_ModeType  mode;
    Require(Nm_GetState(0u, &state, &mode) == E_OK);
    Require((mode == expected) && (notices == callbacks));
}

static void
Peer(uint8 opcode)
{
    uint8            payload[FRAME_SIZE] = {(opcode == ALIVE) ? PEER_NODE : LOCAL_NODE, opcode, 0u, 0u, 0u, 0u, 0u, 0u};
    const Can_HwType mailbox             = {
        .CanId        = BASE_ID + PEER_NODE,
        .Hoh          = CanConf_CanHardwareObject_Receive,
        .ControllerId = 0u};
    const PduInfoType info = {.SduDataPtr = payload, .SduLength = FRAME_SIZE};
    uint8             received[FRAME_SIZE];
    uint8             source;
    CanIf_RxIndication(&mailbox, &info);
    /* Ring carries the destination in byte zero. The source comes from CAN_ID_32. */
    Require(OsekNm_GetNodeIdentifier(0u, &source) == E_OK);
    Require(source == PEER_NODE);
    Require(Nm_GetPduData(0u, received) == E_OK);
    Require(memcmp(received, payload, sizeof(received)) == 0);
}

static void
Tick(uint32 ticks)
{
    for (uint32 i = 0u; i < ticks; ++i)
    {
        OsekNm_MainFunction();
    }
}

static Std_ReturnType
RuntimeError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    (void)module;
    (void)instance;
    (void)api;
    (void)error;
    CortexM_UartPuts("PROBE_FAULT DET_RUNTIME\n");
    CortexM_SemihostingExit(1u);
    return E_NOT_OK;
}

static void
BringUp(void)
{
    static const Det_ErrorHookType hook = RuntimeError;
    static const Det_ConfigType    det  = {.runtime_callouts = &hook, .runtime_callout_count = 1u};
    ComM_InitStatusType            status;
    ComM_ModeType                  bus;
    Det_Init(&det);
    CanIf_Init(&CanIf_Config);
    LSduR_Init(&LSduR_Config);
    CanSM_Init(&CanSM_Config);
    Nm_Init(NULL_PTR);
    OsekNm_Init(&OsekNm_Config);
    ComM_Init(&comm_config);
    Require(ComM_GetStatus(&status) == E_OK);
    Require(status == COMM_INIT);
    Require(CanSM_GetCurrentComMode(0u, &bus) == E_OK);
    Require(bus == COMM_NO_COMMUNICATION);
    Require(CanIf_SetControllerMode(0u, CAN_CS_STARTED) == E_OK);
    Require(CanIf_SetPduMode(0u, CANIF_ONLINE) == E_OK);
    ExpectMode(NM_MODE_BUS_SLEEP, 0u);
}

void
Probe_Main(void)
{
    CortexM_UartPuts("PROBE_BEGIN target=oseknm\n");
    BringUp();
    CortexM_UartPuts("CHECK OSEKNM_INIT PASS\n");

    const OsekNm_ChannelConfigType *channel = &OsekNm_Config.channels[0];
    Require((channel->t_typ == 5u) && (channel->t_wait_bus_sleep == 15u));
    Require((channel->base_id == BASE_ID) && (channel->node_id == LOCAL_NODE));
    Require(
        (comm_config.nm != NULL_PTR) && (comm_config.nm->request == Nm_NetworkRequest) &&
        (comm_config.nm->release == Nm_NetworkRelease));
    Require(comm_config.nm->request(0u) == E_OK);
    ExpectFrame(1u, LOCAL_NODE, ALIVE);
    ExpectMode(NM_MODE_NETWORK, 1u);
    CortexM_UartPuts("CHECK OSEKNM_ALIVE PASS\n");

    Peer(ALIVE);
    Peer(RING);
    Tick(channel->t_typ - 1u);
    Require(writes == 1u);
    Tick(1u);
    ExpectFrame(2u, PEER_NODE, RING);
    CortexM_UartPuts("CHECK OSEKNM_RING PASS\n");

    Require(comm_config.nm->release(0u) == E_OK);
    Peer(RING_IND);
    Tick(channel->t_typ);
    ExpectFrame(3u, PEER_NODE, RING_IND);
    Peer(RING_ACK);
    ExpectMode(NM_MODE_PREPARE_BUS_SLEEP, 2u);
    CortexM_UartPuts("CHECK OSEKNM_PREPARE PASS\n");
    Tick(channel->t_wait_bus_sleep - 1u);
    ExpectMode(NM_MODE_PREPARE_BUS_SLEEP, 2u);
    Tick(1u);
    ExpectMode(NM_MODE_BUS_SLEEP, 3u);
    Require(writes == 3u);
    CortexM_UartPuts("CHECK OSEKNM_SLEEP PASS\nPROBE_SUMMARY PASS passed=5 failed=0\n");
    CortexM_SemihostingExit(0u);
}
