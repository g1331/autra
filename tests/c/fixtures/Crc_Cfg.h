/** @file Select the CRC backend for the Unity build. */
#ifndef CRC_CFG_H
#define CRC_CFG_H
#define CRC_TABLE   1u
#define CRC_RUNTIME 2u
#ifndef CRC_TEST_MODE
#define CRC_TEST_MODE CRC_TABLE
#endif
#define CRC_8_MODE      CRC_TEST_MODE
#define CRC_8H2F_MODE   CRC_TEST_MODE
#define CRC_16_MODE     CRC_TEST_MODE
#define CRC_32_MODE     CRC_TEST_MODE
#define CRC_16_ARC_MODE CRC_TEST_MODE
#define CRC_32P4_MODE   CRC_TEST_MODE
#define CRC_32P76_MODE  CRC_TEST_MODE
#define CRC_64_MODE     CRC_TEST_MODE
#endif
