/** @file Standalone NvM configuration declarations for one reference instance. */
#ifndef TEST_C_NVM_CFG_H
#define TEST_C_NVM_CFG_H

#include "Std_Types.h"
#include "NvM.h"
#define NVM_RESULT_CAPACITY 1u /**< Number of allocated per-block results. */
#define NVM_BLOCK_COUNT     1u /**< Number of configured block descriptors. */
/** Generated permanent RAM and physical slot association for one NvM block. */
typedef struct {
    NvM_BlockIdType id; /**< Application block identifier. */
    uint8 device_index; /**< Configured NvMNvramDeviceId routed via MemIf. */
    uint16 slot_a;      /**< First logical Fee block number. */
    uint16 slot_b;      /**< Second logical Fee block number, or zero for NATIVE. */
    uint16 length;      /**< Payload byte count. */
    uint8 crc_bytes;    /**< Serialized checksum width. */
    uint8 *ram;         /**< Permanent RAM for lifecycle reads and writes. */
    const uint8 *rom;   /**< Configured defaults for recovery. */
} NvM_BlockType;
#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED const NvM_BlockType NvM_Blocks[NVM_RESULT_CAPACITY];
/** Selected transfer workspace, generated to fit the largest Fee slot. */
extern NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint8 *const NvM_TransferBuffer;
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"

#endif
