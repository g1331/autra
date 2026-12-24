/** @file Standalone BSW test fixture for Com_Cfg. */
#ifndef TEST_C_COM_CFG_H
#define TEST_C_COM_CFG_H

#define COM_PDU_CAPACITY     2u
#define COM_SIGNAL_CAPACITY  4u
#define COM_PAYLOAD_CAPACITY 64u

#define COM_ARRAY_CAPACITY          128u
#define COM_GROUP_CAPACITY          2u
#define COM_SNAPSHOT_CAPACITY       8u
#define COM_SNAPSHOT_VALUE_CAPACITY 4u
#define COM_DEFERRED_CAPACITY       4u

#define COM_RX_DM                          STD_ON
#define COM_FIRST_TIMEOUT                  STD_ON
#define COM_RETRY_FAILED_TRANSMIT_REQUESTS STD_ON
#define COM_EXTENDED                       STD_ON
#endif
