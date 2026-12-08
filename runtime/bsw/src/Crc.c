/** @file Stateless CRC calculations with R24-11 initial and final values. */
#include "Crc.h"
#define RTE_Crc_START_SEC_CODE
#include "Rte_MemMap.h"

static RTE_Crc_CODE uint32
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

RTE_Crc_CODE uint8 Crc_CalculateCRC8(const uint8 *Crc_DataPtr,
                                     uint32 Crc_Length,
                                     uint8 Crc_StartValue8,
                                     boolean Crc_IsFirstCall)
{
    const uint32 start = Crc_IsFirstCall ? 0xFFu : ((uint32)Crc_StartValue8 ^ 0xFFu);
    const uint32 crc = Crc_Forward(Crc_DataPtr, Crc_Length, start, 0x1Du, 8u);
    return (uint8)(crc ^ 0xFFu);
}

RTE_Crc_CODE uint8 Crc_CalculateCRC8H2F(const uint8 *Crc_DataPtr,
                                        uint32 Crc_Length,
                                        uint8 Crc_StartValue8H2F,
                                        boolean Crc_IsFirstCall)
{
    const uint32 start = Crc_IsFirstCall ? 0xFFu : ((uint32)Crc_StartValue8H2F ^ 0xFFu);
    const uint32 crc = Crc_Forward(Crc_DataPtr, Crc_Length, start, 0x2Fu, 8u);
    return (uint8)(crc ^ 0xFFu);
}

RTE_Crc_CODE uint16 Crc_CalculateCRC16(const uint8 *Crc_DataPtr,
                                       uint32 Crc_Length,
                                       uint16 Crc_StartValue16,
                                       boolean Crc_IsFirstCall)
{
    const uint32 start = Crc_IsFirstCall ? 0xFFFFu : (uint32)Crc_StartValue16;
    const uint32 crc = Crc_Forward(Crc_DataPtr, Crc_Length, start, 0x1021u, 16u);
    return (uint16)crc;
}

RTE_Crc_CODE uint32 Crc_CalculateCRC32(const uint8 *Crc_DataPtr,
                                       uint32 Crc_Length,
                                       uint32 Crc_StartValue32,
                                       boolean Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0xFFFFFFFFu : (Crc_StartValue32 ^ 0xFFFFFFFFu);
    for (uint32 index = 0u; index < Crc_Length; ++index) {
        crc ^= (uint32)Crc_DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit) {
            const uint32 feedback = ((crc & 1u) != 0u) ? 0xEDB88320u : 0u;
            crc = (crc >> 1u) ^ feedback;
        }
    }
    return crc ^ 0xFFFFFFFFu;
}

#define RTE_Crc_STOP_SEC_CODE
#include "Rte_MemMap.h"
