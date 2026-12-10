/** @file Stateless CRC calculations with R24-11 initial and final values. */

/* === Includes =========================================================== */
#include "Crc.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "Crc.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
static CRC_CODE uint32
Crc_Forward(const uint8 *data, uint32 length, uint32 initial, uint32 polynomial, uint32 width)
{
    uint32 crc = initial;
    const uint32 one = 1u;
    const uint32 top = one << (width - 1u);
    const uint32 mask = (top << 1u) - 1u;
    for (uint32 index = 0u; index < length; ++index) {
        crc ^= (uint32)data[index] << (width - 8u);
        for (uint32 bit = 0u; bit < 8u; ++bit) {
            const uint32 feedback = ((crc & top) != 0u) ? polynomial : 0u;
            crc = ((crc << 1u) ^ feedback) & mask;
        }
    }
    return crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint8
Crc_CalculateCRC8(const uint8 *DataPtr, uint32 Length, uint8 StartValue8, boolean IsFirstCall)
{
    const uint32 start = IsFirstCall ? 0xFFu : ((uint32)StartValue8 ^ 0xFFu);
    const uint32 crc = Crc_Forward(DataPtr, Length, start, 0x1Du, 8u);
    return (uint8)(crc ^ 0xFFu);
}

CRC_CODE uint8
Crc_CalculateCRC8H2F(const uint8 *DataPtr, uint32 Length, uint8 StartValue8H2F, boolean IsFirstCall)
{
    const uint32 start = IsFirstCall ? 0xFFu : ((uint32)StartValue8H2F ^ 0xFFu);
    const uint32 crc = Crc_Forward(DataPtr, Length, start, 0x2Fu, 8u);
    return (uint8)(crc ^ 0xFFu);
}

CRC_CODE uint16
Crc_CalculateCRC16(const uint8 *DataPtr, uint32 Length, uint16 StartValue16, boolean IsFirstCall)
{
    const uint32 start = IsFirstCall ? 0xFFFFu : (uint32)StartValue16;
    const uint32 crc = Crc_Forward(DataPtr, Length, start, 0x1021u, 16u);
    return (uint16)crc;
}

CRC_CODE uint32
Crc_CalculateCRC32(const uint8 *DataPtr, uint32 Length, uint32 StartValue32, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFFFFFFFu : (StartValue32 ^ 0xFFFFFFFFu);
    for (uint32 index = 0u; index < Length; ++index) {
        crc ^= (uint32)DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit) {
            const uint32 feedback = ((crc & 1u) != 0u) ? 0xEDB88320u : 0u;
            crc = (crc >> 1u) ^ feedback;
        }
    }
    return crc ^ 0xFFFFFFFFu;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
