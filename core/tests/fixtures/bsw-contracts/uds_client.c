/** @file Test CDD driven by the application's incoming command signal. */
#include "PduR_Cfg.h"

typedef struct {
    uint8 request[16];
    uint8 response[16];
    PduLengthType request_length;
    PduLengthType sent;
    PduLengthType length;
    PduLengthType received;
    uint8 successes;
    uint8 failures;
    uint8 responses;
} Client_StateType;

static Client_StateType client_state[2];

BufReq_ReturnType Cdd_StartOfReception(
    PduIdType id,
    const PduInfoType *info,
    PduLengthType length,
    PduLengthType *available)
{
    BufReq_ReturnType result = BUFREQ_E_NOT_OK;
    if ((id >= 12u) && (id <= 13u) && (info->MetaDataPtr == NULL_PTR)) {
        Client_StateType *state = &client_state[id - 12u];
        if (length > sizeof(state->response)) {
            result = BUFREQ_E_OVFL;
        } else {
            state->received = 0u;
            state->length = length;
            *available = sizeof(state->response);
            result = BUFREQ_OK;
        }
    }
    return result;
}

BufReq_ReturnType Cdd_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *available)
{
    Client_StateType *state = &client_state[id - 12u];
    BufReq_ReturnType result = BUFREQ_E_NOT_OK;
    if (info->SduLength <= (state->length - state->received)) {
        for (PduLengthType i = 0u; i < info->SduLength; ++i) {
            state->response[state->received] = info->SduDataPtr[i];
            ++state->received;
        }
        *available = sizeof(state->response) - state->received;
        result = BUFREQ_OK;
    }
    return result;
}

void Cdd_TpRxIndication(PduIdType id, Std_ReturnType result)
{
    Client_StateType *state = &client_state[id - 12u];
    if ((result == E_OK) && (state->received == state->length)) {
        ++state->responses;
    } else {
        ++state->failures;
    }
}

BufReq_ReturnType Cdd_CopyTxData(
    PduIdType id,
    const PduInfoType *info,
    const RetryInfoType *retry,
    PduLengthType *available)
{
    Client_StateType *state = &client_state[id - 22u];
    BufReq_ReturnType result = BUFREQ_E_NOT_OK;
    if ((retry == NULL_PTR) && (info->SduLength <= (state->request_length - state->sent))) {
        for (PduLengthType i = 0u; i < info->SduLength; ++i) {
            info->SduDataPtr[i] = state->request[state->sent];
            ++state->sent;
        }
        *available = state->request_length - state->sent;
        result = BUFREQ_OK;
    }
    return result;
}

void Cdd_TpTxConfirmation(PduIdType id, Std_ReturnType result)
{
    Client_StateType *state = &client_state[id - 22u];
    if (result == E_OK) {
        ++state->successes;
    } else {
        ++state->failures;
    }
}

/* Report completion counts and response bytes in the next segmented request. */
static void Client_Request(uint32 value, uint8 target)
{
    Client_StateType *state = &client_state[target];
    const PduIdType id = (target == 0u) ? 22u : 23u;
    const PduInfoType info = {.SduLength = (value <= 2u) ? 3u : ((value == 9u) ? 16u : 10u)};
    state->request_length = info.SduLength;
    state->sent = 0u;
    state->request[0] = (value <= 2u) ? 0x22u : 0x2eu;
    state->request[1] = 0xf1u;
    state->request[2] = (uint8)(0x90u + target);
    state->request[3] = state->successes;
    state->request[4] = state->responses;
    state->request[5] = state->failures;
    state->request[6] = state->response[0];
    state->request[7] = state->response[1];
    state->request[8] = state->response[2];
    state->request[9] = (state->received == 0u) ? 0u : state->response[state->received - 1u];
    const Std_ReturnType status = PduR_CddTransmit(id, &info);
    if (status != E_OK) {
        state->failures = 0xffu;
    } else if (value == 5u) {
        if (PduR_CddCancelTransmit(id) != E_OK) {
            state->failures = 0xffu;
        }
    } else {
        /* Continue asynchronously. */
    }
}

static void Client_Command(uint32 value)
{
    static uint32 previous;
    if ((value != 0u) && (value != previous)) {
        previous = value;
        if (value == 6u) {
            const Std_ReturnType unknown = PduR_CddCancelReceive(99u);
            const Std_ReturnType active = PduR_CddCancelReceive(13u);
            if ((unknown != E_NOT_OK) || (active != E_OK)) {
                client_state[1].failures = 0xffu;
            }
        } else {
            Client_Request(value, (uint8)((value - 1u) % 2u));
        }
    }
}
