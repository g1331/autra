/** Independent selected ECU widths: fewer than 256 PDUs, 256-byte N-SDU. */
#ifndef COMSTACK_CFG_H
#define COMSTACK_CFG_H
#include "Platform_Types.h"
#define COMSTACK_PDU_LENGTH_MAX 65535u
typedef uint8 PduIdType;
typedef uint16 PduLengthType;
#endif
