/**
 * Parses AUTOSAR CanIfRxPduCanIdType / CanIfTxPduCanIdType without mistaking
 * `*_NO_FD_CAN` for CAN FD or conflating RX dual-accept policy with wire format.
 */
export function parseCanIfIdType(
  rawLexeme: string | null | undefined,
  isRx: boolean,
  planSig?: { fd?: boolean; extended?: boolean; acceptsFd?: boolean },
): { isFd: boolean; isExtended: boolean; acceptsFd: boolean } {
  const lex = (rawLexeme ?? '').trim().toUpperCase();
  if (lex) {
    const isExtended = lex.includes('EXTENDED');
    if (lex === 'STANDARD_FD_CAN' || lex === 'EXTENDED_FD_CAN') {
      return { isFd: true, isExtended, acceptsFd: false };
    }
    if (lex === 'STANDARD_NO_FD_CAN' || lex === 'EXTENDED_NO_FD_CAN') {
      return { isFd: false, isExtended, acceptsFd: false };
    }
    if (lex === 'STANDARD_CAN' || lex === 'EXTENDED_CAN') {
      return { isFd: false, isExtended, acceptsFd: isRx };
    }
    const isFd = !lex.includes('NO_FD') && /(?:^|_)FD(?:_|$)/.test(lex);
    return { isFd, isExtended, acceptsFd: false };
  }
  return {
    isFd: Boolean(planSig?.fd),
    isExtended: Boolean(planSig?.extended),
    acceptsFd: Boolean(isRx && !planSig?.fd && planSig?.acceptsFd),
  };
}
