export type ArchPathSpec = {
  labelKey: string;
  nodes: string[];
  edges: [string, string][];
};

export type ArchPathInput = {
  demPresent: boolean;
  nvmPresent: boolean;
  crcPresent: boolean;
  memIfPresent?: boolean;
  feePresent: boolean;
  memAccPresent?: boolean;
  flsPresent: boolean;
  lsdurPresent: boolean;
  commPresent: boolean;
  canSmPresent?: boolean;
  canNmPresent: boolean;
  osekNmPresent?: boolean;
  nmPresent: boolean;
  canTrcvPresent: boolean;
  canPresent?: boolean;
  // Watchdog (M4)
  wdgMPresent?: boolean;
  wdgIfPresent?: boolean;
  wdgPresent?: boolean;
  wdgMToWdgIf?: boolean;
  wdgIfToWdg?: boolean;
  // Hardware Timer (M4)
  gptPresent?: boolean;
  osGptLinked?: boolean;
  // I/O Abstraction & MCAL (M4)
  ioHwAbPresent?: boolean;
  dioPresent?: boolean;
  adcPresent?: boolean;
  pwmPresent?: boolean;
  ioHwAbToDio?: boolean;
  ioHwAbToAdc?: boolean;
  ioHwAbToPwm?: boolean;
  ioSwcIds?: readonly string[];
  dioSwcIds?: readonly string[];
  adcSwcIds?: readonly string[];
  pwmSwcIds?: readonly string[];
  // LIN Communication & Management (M4)
  linPresent?: boolean;
  linIfPresent?: boolean;
  linTrcvPresent?: boolean;
  linSmPresent?: boolean;
  comToPduRForLin?: boolean;
  pduRToLinIf?: boolean;
  linIfToLin?: boolean;
  linIfToLinTrcv?: boolean;
  commToLinSm?: boolean;
  linSmToLinIf?: boolean;
  linSmToBswM?: boolean;
  linWakeupToEcuM?: boolean;
  linTrcvWakeupToEcuM?: boolean;
};

function uniq(items: readonly string[]): string[] {
  return Array.from(new Set(items));
}

function uniqEdges(edges: readonly [string, string][]): [string, string][] {
  const seen = new Set<string>();
  const result: [string, string][] = [];
  for (const edge of edges) {
    const key = `${edge[0]}->${edge[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(edge);
  }
  return result;
}

export function buildArchitecturePaths(
  swcIds: string[],
  input: ArchPathInput,
): Record<string, ArchPathSpec> {
  const {
    demPresent,
    nvmPresent,
    crcPresent,
    feePresent,
    flsPresent,
    lsdurPresent,
    commPresent,
    canNmPresent,
    nmPresent,
    canTrcvPresent,
  } = input;
  const memIfPresent = Boolean(input.memIfPresent);
  const memAccPresent = Boolean(input.memAccPresent);
  const osekNmPresent = Boolean(input.osekNmPresent);

  const hasLin = Boolean(
    input.linPresent || input.linIfPresent || input.linTrcvPresent || input.linSmPresent,
  );
  // Default canPresent=true when omitted (legacy callers with CAN defaults),
  // but explicit false (e.g., pure LIN projects) keeps CanIf/Can completely unlit.
  const canPresent = input.canPresent ?? !hasLin;
  const canSmPresent = input.canSmPresent ?? canPresent;

  const wdgMPresent = Boolean(input.wdgMPresent);
  const wdgIfPresent = Boolean(input.wdgIfPresent);
  const wdgPresent = Boolean(input.wdgPresent);
  const wdgMToWdgIf = Boolean(input.wdgMToWdgIf && wdgMPresent && wdgIfPresent);
  const wdgIfToWdg = Boolean(input.wdgIfToWdg && wdgIfPresent && wdgPresent);

  const gptPresent = Boolean(input.gptPresent);
  const osGptLinked = Boolean(input.osGptLinked && gptPresent);

  const ioHwAbPresent = Boolean(input.ioHwAbPresent);
  const dioPresent = Boolean(input.dioPresent);
  const adcPresent = Boolean(input.adcPresent);
  const pwmPresent = Boolean(input.pwmPresent);
  const ioHwAbToDio = Boolean(input.ioHwAbToDio && ioHwAbPresent && dioPresent);
  const ioHwAbToAdc = Boolean(input.ioHwAbToAdc && ioHwAbPresent && adcPresent);
  const ioHwAbToPwm = Boolean(input.ioHwAbToPwm && ioHwAbPresent && pwmPresent);

  const swcIdSet = new Set(swcIds);
  const filterSwcs = (ids?: readonly string[]) =>
    uniq((ids ?? []).filter((id) => swcIdSet.has(id)));
  const dioSwcIds = filterSwcs(input.dioSwcIds);
  const adcSwcIds = filterSwcs(input.adcSwcIds);
  const pwmSwcIds = filterSwcs(input.pwmSwcIds);
  const allIoSwcIds = uniq([
    ...filterSwcs(input.ioSwcIds),
    ...dioSwcIds,
    ...adcSwcIds,
    ...pwmSwcIds,
  ]);

  const linPresent = Boolean(input.linPresent);
  const linIfPresent = Boolean(input.linIfPresent);
  const linTrcvPresent = Boolean(input.linTrcvPresent);
  const linSmPresent = Boolean(input.linSmPresent);
  const pduRToLinIf = Boolean(input.pduRToLinIf && linIfPresent);
  const comToPduRForLin = Boolean(input.comToPduRForLin && pduRToLinIf);
  const linIfToLin = Boolean(input.linIfToLin && linIfPresent && linPresent);
  const linIfToLinTrcv = Boolean(input.linIfToLinTrcv && linIfPresent && linTrcvPresent);
  const commToLinSm = Boolean(input.commToLinSm && commPresent && linSmPresent);
  const linSmToLinIf = Boolean(input.linSmToLinIf && linSmPresent && linIfPresent);
  const linSmToBswM = Boolean(input.linSmToBswM && linSmPresent);
  const linWakeupToEcuM = Boolean(input.linWakeupToEcuM && linPresent);
  const linTrcvWakeupToEcuM = Boolean(input.linTrcvWakeupToEcuM && linTrcvPresent);

  const crcNodes = nvmPresent && crcPresent ? ['Crc'] : [];
  const crcEdges: ArchPathSpec['edges'] = nvmPresent && crcPresent ? [['NvM', 'Crc']] : [];

  // R24-11 five-layer persistence chain: NvM -> MemIf -> Fee -> MemAcc -> Fls -> VHOST.
  const nvmToFeeNodes = [
    ...(nvmPresent && memIfPresent ? ['MemIf'] : []),
    ...(feePresent ? ['Fee'] : []),
  ];
  const nvmToFeeEdges: ArchPathSpec['edges'] =
    nvmPresent && memIfPresent && feePresent
      ? [
          ['NvM', 'MemIf'],
          ['MemIf', 'Fee'],
        ]
      : nvmPresent && memIfPresent
        ? [['NvM', 'MemIf']]
        : nvmPresent && feePresent
          ? [['NvM', 'Fee']]
          : [];
  const feeDownstreamNodes = feePresent
    ? [...(memAccPresent ? ['MemAcc'] : []), ...(flsPresent ? ['Fls'] : []), 'VHOST']
    : [];
  const feeDownstreamEdges: ArchPathSpec['edges'] = !feePresent
    ? []
    : memAccPresent && flsPresent
      ? [
          ['Fee', 'MemAcc'],
          ['MemAcc', 'Fls'],
          ['Fls', 'VHOST'],
        ]
      : memAccPresent
        ? [
            ['Fee', 'MemAcc'],
            ['MemAcc', 'VHOST'],
          ]
        : flsPresent
          ? [
              ['Fee', 'Fls'],
              ['Fls', 'VHOST'],
            ]
          : [['Fee', 'VHOST']];
  const memUpstreamNodes = [
    ...(demPresent && nvmPresent ? ['Dem'] : []),
    ...(nvmPresent ? ['NvM'] : []),
    ...crcNodes,
    ...(memIfPresent ? ['MemIf'] : []),
  ];
  const memUpstreamEdges: ArchPathSpec['edges'] = [
    ...(demPresent && nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
    ...crcEdges,
    ...nvmToFeeEdges,
    ...(!nvmPresent && memIfPresent && feePresent ? [['MemIf', 'Fee'] as [string, string]] : []),
  ];
  const nmBusNodes = canNmPresent && canPresent ? ['CanNm', 'CanIf', 'Can', 'VHOST'] : [];
  const nmBusEdges: ArchPathSpec['edges'] =
    canNmPresent && canPresent
      ? [
          ['CanNm', 'CanIf'],
          ['CanIf', 'Can'],
          ['Can', 'VHOST'],
        ]
      : [];
  const osekNmBusNodes =
    osekNmPresent && canPresent
      ? ['OsekNm', ...(lsdurPresent ? ['LSduR'] : []), 'CanIf', 'Can', 'VHOST']
      : [];
  const osekNmBusEdges: ArchPathSpec['edges'] =
    osekNmPresent && canPresent
      ? [
          ...(lsdurPresent
            ? [['OsekNm', 'LSduR'] as [string, string], ['LSduR', 'CanIf'] as [string, string]]
            : [['OsekNm', 'CanIf'] as [string, string]]),
          ['CanIf', 'Can'],
          ['Can', 'VHOST'],
        ]
      : [];
  const nmEdges: ArchPathSpec['edges'] = [
    ...(nmPresent && commPresent ? [['ComM', 'Nm'] as [string, string]] : []),
    ...(nmPresent && canNmPresent ? [['Nm', 'CanNm'] as [string, string]] : []),
  ];
  const osekNmEdges: ArchPathSpec['edges'] = [
    ...(nmPresent && commPresent ? [['ComM', 'Nm'] as [string, string]] : []),
    ...(nmPresent && osekNmPresent ? [['Nm', 'OsekNm'] as [string, string]] : []),
  ];

  // LIN downstream data segments (never chains LinTrcv after Lin)
  const linUpstreamNodes = [...(comToPduRForLin ? ['Com'] : []), ...(pduRToLinIf ? ['PduR'] : [])];
  const linUpstreamEdges: ArchPathSpec['edges'] = [
    ...(comToPduRForLin ? [['Com', 'PduR'] as [string, string]] : []),
    ...(pduRToLinIf ? [['PduR', 'LinIf'] as [string, string]] : []),
  ];

  const paths: Record<string, ArchPathSpec> = {
    RTE: {
      labelKey: 'editor.arch.flow.RTE',
      nodes: uniq([
        ...swcIds,
        'RTE',
        'Os',
        'Com',
        'Dcm',
        ...(ioHwAbPresent && allIoSwcIds.length > 0 ? ['IoHwAb'] : []),
      ]),
      edges: uniqEdges([
        ...swcIds.map((id): [string, string] => [id, 'RTE']),
        ['RTE', 'Os'],
        ['RTE', 'Com'],
        ['RTE', 'Dcm'],
        ...(ioHwAbPresent && allIoSwcIds.length > 0 ? [['RTE', 'IoHwAb'] as [string, string]] : []),
      ]),
    },
    Os: {
      labelKey: osGptLinked ? 'editor.arch.flow.OsWithGpt' : 'editor.arch.flow.Os',
      nodes: uniq([
        ...swcIds,
        'RTE',
        'Os',
        'EcuM',
        'BswM',
        ...(osGptLinked ? ['Gpt'] : []),
        'VHOST',
      ]),
      edges: uniqEdges([
        ['Os', 'RTE'],
        ['Os', 'EcuM'],
        ['Os', 'BswM'],
        ...(osGptLinked ? [['Os', 'Gpt'] as [string, string]] : []),
        ['Os', 'VHOST'],
        ...swcIds.slice(0, 2).map((id): [string, string] => ['RTE', id]),
      ]),
    },
    BswM: {
      labelKey:
        linSmToBswM && !canSmPresent
          ? 'editor.arch.flow.BswMLin'
          : linSmToBswM
            ? 'editor.arch.flow.BswMMixed'
            : 'editor.arch.flow.BswM',
      nodes: uniq([
        'EcuM',
        'BswM',
        ...(canSmPresent ? ['CanSM', 'Com', ...(canPresent ? ['CanIf'] : [])] : []),
        ...(linSmToBswM ? ['LinSM', ...(linSmToLinIf ? ['LinIf'] : [])] : []),
      ]),
      edges: uniqEdges([
        ['EcuM', 'BswM'],
        ...(canSmPresent
          ? [
              ['BswM', 'CanSM'] as [string, string],
              ...(canPresent ? [['CanSM', 'CanIf'] as [string, string]] : []),
            ]
          : []),
        ...(linSmToBswM
          ? [
              ['LinSM', 'BswM'] as [string, string],
              ...(linSmToLinIf ? [['LinSM', 'LinIf'] as [string, string]] : []),
            ]
          : []),
      ]),
    },
    EcuM: {
      labelKey:
        linWakeupToEcuM || linTrcvWakeupToEcuM
          ? 'editor.arch.flow.EcuMWakeup'
          : 'editor.arch.flow.EcuM',
      nodes: uniq([
        'VHOST',
        'EcuM',
        'Os',
        'BswM',
        ...(linWakeupToEcuM ? ['Lin'] : []),
        ...(linTrcvWakeupToEcuM ? ['LinTrcv'] : []),
      ]),
      edges: uniqEdges([
        ['VHOST', 'EcuM'],
        ['EcuM', 'Os'],
        ['EcuM', 'BswM'],
        ...(linWakeupToEcuM ? [['Lin', 'EcuM'] as [string, string]] : []),
        ...(linTrcvWakeupToEcuM ? [['LinTrcv', 'EcuM'] as [string, string]] : []),
      ]),
    },
    Det: {
      labelKey: 'editor.arch.flow.Det',
      nodes: ['Det', 'Com', 'Dcm', 'Os', 'VHOST'],
      edges: [['Det', 'VHOST']],
    },
    Com: {
      labelKey:
        comToPduRForLin && !canPresent
          ? 'editor.arch.flow.ComLin'
          : comToPduRForLin
            ? 'editor.arch.flow.ComMixed'
            : 'editor.arch.flow.Com',
      nodes: uniq([
        ...swcIds,
        'RTE',
        'Com',
        ...(canPresent || comToPduRForLin ? ['PduR'] : []),
        ...(canPresent ? ['CanIf', 'Can', 'VHOST'] : []),
        ...(comToPduRForLin ? ['LinIf', ...(linIfToLin ? ['Lin'] : [])] : []),
      ]),
      edges: uniqEdges([
        ...swcIds.map((id): [string, string] => [id, 'RTE']),
        ['RTE', 'Com'],
        ...(canPresent || comToPduRForLin ? [['Com', 'PduR'] as [string, string]] : []),
        ...(canPresent
          ? [
              ['PduR', 'CanIf'] as [string, string],
              ['CanIf', 'Can'] as [string, string],
              ['Can', 'VHOST'] as [string, string],
            ]
          : []),
        ...(comToPduRForLin
          ? [
              ['PduR', 'LinIf'] as [string, string],
              ...(linIfToLin ? [['LinIf', 'Lin'] as [string, string]] : []),
            ]
          : []),
      ]),
    },
    Dcm: {
      labelKey: 'editor.arch.flow.Dcm',
      nodes: uniq([
        ...swcIds.slice(0, 1),
        'RTE',
        'Dcm',
        ...(demPresent ? ['Dem'] : []),
        ...(canPresent ? ['PduR', 'CanTp', 'CanIf', 'Can', 'VHOST'] : []),
      ]),
      edges: uniqEdges([
        ...(swcIds[0] ? [[swcIds[0], 'RTE'] as [string, string]] : []),
        ['RTE', 'Dcm'],
        ...(demPresent ? [['Dem', 'Dcm'] as [string, string]] : []),
        ...(canPresent
          ? [
              ['Dcm', 'PduR'] as [string, string],
              ['PduR', 'CanTp'] as [string, string],
              ['CanTp', 'CanIf'] as [string, string],
              ['CanIf', 'Can'] as [string, string],
              ['Can', 'VHOST'] as [string, string],
            ]
          : []),
      ]),
    },
    ...(demPresent
      ? {
          Dem: {
            labelKey: 'editor.arch.flow.Dem',
            nodes: uniq([
              ...swcIds.slice(0, 1),
              'RTE',
              'Dem',
              'Dcm',
              ...(nvmPresent ? ['NvM', ...crcNodes, ...nvmToFeeNodes, ...feeDownstreamNodes] : []),
              'VHOST',
            ]),
            edges: uniqEdges([
              ...(swcIds[0] ? [[swcIds[0], 'RTE'] as [string, string]] : []),
              ['RTE', 'Dem'],
              ['Dem', 'Dcm'],
              ...(nvmPresent
                ? [
                    ['Dem', 'NvM'] as [string, string],
                    ...crcEdges,
                    ...nvmToFeeEdges,
                    ...feeDownstreamEdges,
                  ]
                : []),
            ]),
          },
        }
      : {}),
    ...(nvmPresent
      ? {
          NvM: {
            labelKey: 'editor.arch.flow.NvM',
            nodes: uniq([
              ...(demPresent ? ['Dem'] : []),
              'NvM',
              ...crcNodes,
              ...nvmToFeeNodes,
              ...feeDownstreamNodes,
              'VHOST',
            ]),
            edges: uniqEdges([
              ...(demPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...crcEdges,
              ...nvmToFeeEdges,
              ...(feePresent
                ? feeDownstreamEdges
                : memIfPresent
                  ? [['MemIf', 'VHOST'] as [string, string]]
                  : [['NvM', 'VHOST'] as [string, string]]),
            ]),
          },
        }
      : {}),
    ...(memIfPresent
      ? {
          MemIf: {
            labelKey: 'editor.arch.flow.MemIf',
            nodes: uniq([
              ...(demPresent && nvmPresent ? ['Dem'] : []),
              ...(nvmPresent ? ['NvM'] : []),
              ...crcNodes,
              'MemIf',
              ...(feePresent ? ['Fee', ...feeDownstreamNodes] : []),
            ]),
            edges: uniqEdges([
              ...(demPresent && nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...crcEdges,
              ...(nvmPresent ? [['NvM', 'MemIf'] as [string, string]] : []),
              ...(feePresent ? [['MemIf', 'Fee'] as [string, string], ...feeDownstreamEdges] : []),
            ]),
          },
        }
      : {}),
    ...(feePresent
      ? {
          Fee: {
            labelKey: 'editor.arch.flow.Fee',
            nodes: uniq([...memUpstreamNodes, 'Fee', ...feeDownstreamNodes]),
            edges: uniqEdges([...memUpstreamEdges, ...feeDownstreamEdges]),
          },
        }
      : {}),
    ...(memAccPresent
      ? {
          MemAcc:
            !feePresent && !flsPresent
              ? {
                  labelKey: 'editor.arch.flow.MemAccStandalone',
                  nodes: ['MemAcc'],
                  edges: [],
                }
              : {
                  labelKey: 'editor.arch.flow.MemAcc',
                  nodes: uniq([
                    ...(feePresent ? [...memUpstreamNodes, 'Fee'] : []),
                    'MemAcc',
                    ...(flsPresent ? ['Fls', 'VHOST'] : []),
                  ]),
                  edges: uniqEdges([
                    ...(feePresent
                      ? [...memUpstreamEdges, ['Fee', 'MemAcc'] as [string, string]]
                      : []),
                    ...(flsPresent
                      ? [
                          ['MemAcc', 'Fls'] as [string, string],
                          ['Fls', 'VHOST'] as [string, string],
                        ]
                      : []),
                  ]),
                },
        }
      : {}),
    ...(flsPresent
      ? {
          Fls: {
            labelKey: 'editor.arch.flow.Fls',
            nodes: uniq([
              ...(feePresent ? [...memUpstreamNodes, 'Fee'] : []),
              ...(memAccPresent ? ['MemAcc'] : []),
              'Fls',
              'VHOST',
            ]),
            edges: uniqEdges([
              ...(feePresent ? memUpstreamEdges : []),
              ...(feePresent && memAccPresent
                ? [['Fee', 'MemAcc'] as [string, string], ['MemAcc', 'Fls'] as [string, string]]
                : memAccPresent
                  ? [['MemAcc', 'Fls'] as [string, string]]
                  : feePresent
                    ? [['Fee', 'Fls'] as [string, string]]
                    : []),
              ['Fls', 'VHOST'],
            ]),
          },
        }
      : {}),
    PduR: {
      labelKey:
        pduRToLinIf && !canPresent
          ? 'editor.arch.flow.PduRLin'
          : pduRToLinIf
            ? 'editor.arch.flow.PduRMixed'
            : 'editor.arch.flow.PduR',
      nodes: uniq([
        ...(canPresent || comToPduRForLin ? ['Com'] : []),
        ...(canPresent ? ['Dcm'] : []),
        'PduR',
        ...(canPresent ? ['CanTp', ...(lsdurPresent ? ['LSduR'] : []), 'CanIf', 'Can'] : []),
        ...(pduRToLinIf ? ['LinIf', ...(linIfToLin ? ['Lin'] : [])] : []),
      ]),
      edges: uniqEdges([
        ...(canPresent || comToPduRForLin ? [['Com', 'PduR'] as [string, string]] : []),
        ...(canPresent
          ? [
              ['Dcm', 'PduR'] as [string, string],
              ['PduR', 'CanTp'] as [string, string],
              ...(lsdurPresent
                ? [
                    ['PduR', 'LSduR'] as [string, string],
                    ['CanTp', 'LSduR'] as [string, string],
                    ['LSduR', 'CanIf'] as [string, string],
                  ]
                : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
              ['CanIf', 'Can'] as [string, string],
            ]
          : []),
        ...(pduRToLinIf
          ? [
              ['PduR', 'LinIf'] as [string, string],
              ...(linIfToLin ? [['LinIf', 'Lin'] as [string, string]] : []),
            ]
          : []),
      ]),
    },
    ...(canPresent
      ? {
          CanTp: {
            labelKey: 'editor.arch.flow.CanTp',
            nodes: uniq([
              'Dcm',
              'PduR',
              'CanTp',
              ...(lsdurPresent ? ['LSduR'] : []),
              'CanIf',
              'Can',
              'VHOST',
            ]),
            edges: uniqEdges([
              ['Dcm', 'PduR'],
              ['PduR', 'CanTp'],
              ...(lsdurPresent
                ? [['CanTp', 'LSduR'] as [string, string], ['LSduR', 'CanIf'] as [string, string]]
                : [['CanTp', 'CanIf'] as [string, string]]),
              ['CanIf', 'Can'],
              ['Can', 'VHOST'],
            ]),
          },
        }
      : {}),
    ...(lsdurPresent && canPresent
      ? {
          LSduR: {
            labelKey: 'editor.arch.flow.LSduR',
            nodes: uniq([
              'PduR',
              'CanTp',
              ...(osekNmPresent ? ['OsekNm'] : []),
              'LSduR',
              'CanIf',
              'Can',
            ]),
            edges: uniqEdges([
              ['PduR', 'LSduR'],
              ['CanTp', 'LSduR'],
              ...(osekNmPresent ? [['OsekNm', 'LSduR'] as [string, string]] : []),
              ['LSduR', 'CanIf'],
              ['CanIf', 'Can'],
            ]),
          },
        }
      : {}),
    ...(canSmPresent
      ? {
          CanSM: {
            labelKey: 'editor.arch.flow.CanSM',
            nodes: uniq([
              ...(commPresent ? ['ComM'] : []),
              'BswM',
              'CanSM',
              ...(canPresent ? ['CanIf', ...(canTrcvPresent ? ['CanTrcv'] : []), 'Can'] : []),
              ...(demPresent ? ['Dem'] : []),
            ]),
            edges: uniqEdges([
              ...(commPresent ? [['ComM', 'CanSM'] as [string, string]] : []),
              ['BswM', 'CanSM'],
              ...(canPresent
                ? [
                    ['CanSM', 'CanIf'] as [string, string],
                    ...(canTrcvPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
                    ['CanIf', 'Can'] as [string, string],
                  ]
                : []),
              ...(demPresent ? [['CanSM', 'Dem'] as [string, string]] : []),
            ]),
          },
        }
      : {}),
    ...(commPresent
      ? {
          ComM: {
            labelKey:
              commToLinSm && !canSmPresent
                ? 'editor.arch.flow.ComMLin'
                : commToLinSm
                  ? 'editor.arch.flow.ComMMixed'
                  : 'editor.arch.flow.ComM',
            nodes: uniq([
              'RTE',
              'ComM',
              ...(canSmPresent ? ['CanSM'] : []),
              ...(nmPresent && canPresent ? ['Nm', ...nmBusNodes, ...osekNmBusNodes] : []),
              ...(commToLinSm ? ['LinSM', ...(linSmToLinIf ? ['LinIf'] : [])] : []),
              'BswM',
              'EcuM',
            ]),
            edges: uniqEdges([
              ['RTE', 'ComM'],
              ...(canSmPresent ? [['ComM', 'CanSM'] as [string, string]] : []),
              ...(canPresent
                ? [
                    ...nmEdges,
                    ...osekNmEdges,
                    ...(nmPresent ? [...nmBusEdges, ...osekNmBusEdges] : []),
                  ]
                : []),
              ...(commToLinSm
                ? [
                    ['ComM', 'LinSM'] as [string, string],
                    ...(linSmToLinIf ? [['LinSM', 'LinIf'] as [string, string]] : []),
                  ]
                : []),
              ['ComM', 'BswM'],
              ['BswM', 'EcuM'],
            ]),
          },
        }
      : {}),
    ...(canNmPresent && canPresent
      ? {
          CanNm: {
            labelKey: 'editor.arch.flow.CanNm',
            nodes: uniq([
              ...nmBusNodes,
              ...(nmPresent ? ['Nm'] : []),
              ...(commPresent ? ['ComM', 'BswM', 'EcuM'] : []),
            ]),
            edges: uniqEdges([
              ...nmBusEdges,
              ...nmEdges,
              ...(commPresent
                ? [['ComM', 'BswM'] as [string, string], ['BswM', 'EcuM'] as [string, string]]
                : []),
            ]),
          },
        }
      : {}),
    ...(osekNmPresent && canPresent
      ? {
          OsekNm: {
            labelKey: 'editor.arch.flow.OsekNm',
            nodes: uniq([
              ...osekNmBusNodes,
              ...(nmPresent ? ['Nm'] : []),
              ...(commPresent ? ['ComM', 'BswM', 'EcuM'] : []),
            ]),
            edges: uniqEdges([
              ...osekNmBusEdges,
              ...osekNmEdges,
              ...(commPresent
                ? [['ComM', 'BswM'] as [string, string], ['BswM', 'EcuM'] as [string, string]]
                : []),
            ]),
          },
        }
      : {}),
    ...(canPresent
      ? {
          CanIf: {
            labelKey: 'editor.arch.flow.CanIf',
            nodes: uniq([
              'PduR',
              'CanTp',
              ...(lsdurPresent ? ['LSduR'] : []),
              ...(canSmPresent ? ['CanSM'] : []),
              ...(canNmPresent ? ['CanNm'] : []),
              ...(osekNmPresent ? ['OsekNm'] : []),
              'CanIf',
              ...(canTrcvPresent ? ['CanTrcv'] : []),
              'Can',
              'VHOST',
            ]),
            edges: uniqEdges([
              ...(lsdurPresent
                ? [
                    ['PduR', 'LSduR'] as [string, string],
                    ['CanTp', 'LSduR'] as [string, string],
                    ['LSduR', 'CanIf'] as [string, string],
                  ]
                : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
              ...(canNmPresent ? [['CanNm', 'CanIf'] as [string, string]] : []),
              ...(canSmPresent ? [['CanSM', 'CanIf'] as [string, string]] : []),
              ...osekNmBusEdges,
              ...(canTrcvPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
              ['CanIf', 'Can'],
              ['Can', 'VHOST'],
            ]),
          },
          Can: {
            labelKey: 'editor.arch.flow.Can',
            nodes: uniq([
              'Com',
              'Dcm',
              'PduR',
              'CanTp',
              ...(lsdurPresent ? ['LSduR'] : []),
              'CanIf',
              'Can',
              'VHOST',
            ]),
            edges: uniqEdges([
              ['Com', 'PduR'],
              ['Dcm', 'PduR'],
              ['PduR', 'CanTp'],
              ...(lsdurPresent
                ? [
                    ['PduR', 'LSduR'] as [string, string],
                    ['CanTp', 'LSduR'] as [string, string],
                    ['LSduR', 'CanIf'] as [string, string],
                  ]
                : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
              ['CanIf', 'Can'],
              ['Can', 'VHOST'],
            ]),
          },
        }
      : {}),
    ...(canTrcvPresent
      ? {
          CanTrcv: {
            labelKey: 'editor.arch.flow.CanTrcv',
            nodes: uniq([...(canPresent ? ['CanIf'] : []), 'CanTrcv', 'VHOST']),
            edges: uniqEdges([
              ...(canPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
              ['CanTrcv', 'VHOST'],
            ]),
          },
        }
      : {}),
    VHOST: {
      labelKey: 'editor.arch.flow.VHOST',
      nodes: uniq([
        'Os',
        'EcuM',
        ...(canPresent ? ['Can'] : []),
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        ...(flsPresent ? ['Fls'] : []),
        ...(linPresent ? ['Lin'] : []),
        'VHOST',
      ]),
      edges: uniqEdges([
        ...(canPresent ? [['Can', 'VHOST'] as [string, string]] : []),
        ...(flsPresent ? [['Fls', 'VHOST'] as [string, string]] : []),
        ...(linPresent ? [['Lin', 'VHOST'] as [string, string]] : []),
        ['Os', 'VHOST'],
        ['EcuM', 'VHOST'],
      ]),
    },
  };

  // Watchdog supervision paths (WdgM -> WdgIf -> Wdg; broken if WdgIf missing; never connects to Gpt).
  if (wdgMPresent) {
    const nodes = ['WdgM'];
    const edges: [string, string][] = [];
    if (wdgMToWdgIf) {
      nodes.push('WdgIf');
      edges.push(['WdgM', 'WdgIf']);
      if (wdgIfToWdg) {
        nodes.push('Wdg');
        edges.push(['WdgIf', 'Wdg']);
      }
    }
    paths.WdgM = {
      labelKey: 'editor.arch.flow.Watchdog',
      nodes: uniq(nodes),
      edges: uniqEdges(edges),
    };
  }
  if (wdgIfPresent) {
    const nodes = ['WdgIf'];
    const edges: [string, string][] = [];
    if (wdgMToWdgIf) {
      nodes.unshift('WdgM');
      edges.push(['WdgM', 'WdgIf']);
    }
    if (wdgIfToWdg) {
      nodes.push('Wdg');
      edges.push(['WdgIf', 'Wdg']);
    }
    paths.WdgIf = {
      labelKey: 'editor.arch.flow.Watchdog',
      nodes: uniq(nodes),
      edges: uniqEdges(edges),
    };
  }
  if (wdgPresent) {
    const nodes = ['Wdg'];
    const edges: [string, string][] = [];
    if (wdgIfToWdg) {
      if (wdgMToWdgIf) {
        nodes.unshift('WdgM', 'WdgIf');
        edges.push(['WdgM', 'WdgIf'], ['WdgIf', 'Wdg']);
      } else {
        nodes.unshift('WdgIf');
        edges.push(['WdgIf', 'Wdg']);
      }
    }
    paths.Wdg = {
      labelKey: 'editor.arch.flow.Watchdog',
      nodes: uniq(nodes),
      edges: uniqEdges(edges),
    };
  }

  // Hardware timer path (Os -> Gpt only when OsGptChannelRef exists; standalone Gpt never infers OS timebase).
  if (gptPresent) {
    paths.Gpt = osGptLinked
      ? {
          labelKey: 'editor.arch.flow.Gpt',
          nodes: ['Os', 'Gpt'],
          edges: [['Os', 'Gpt']],
        }
      : {
          labelKey: 'editor.arch.flow.GptStandalone',
          nodes: ['Gpt'],
          edges: [],
        };
  }

  // I/O Abstraction & per-driver branches (SWC -> RTE -> IoHwAb -> Dio/Adc/Pwm).
  if (ioHwAbPresent) {
    const linkedDrivers = [
      ...(ioHwAbToDio ? ['Dio'] : []),
      ...(ioHwAbToAdc ? ['Adc'] : []),
      ...(ioHwAbToPwm ? ['Pwm'] : []),
    ];
    paths.IoHwAb = {
      labelKey: 'editor.arch.flow.IoHwAb',
      nodes: uniq([
        ...allIoSwcIds,
        ...(allIoSwcIds.length > 0 ? ['RTE'] : []),
        'IoHwAb',
        ...linkedDrivers,
      ]),
      edges: uniqEdges([
        ...allIoSwcIds.map((id): [string, string] => [id, 'RTE']),
        ...(allIoSwcIds.length > 0 ? [['RTE', 'IoHwAb'] as [string, string]] : []),
        ...linkedDrivers.map((drv): [string, string] => ['IoHwAb', drv]),
      ]),
    };
  }
  const registerIoDriverPath = (
    driverId: 'Dio' | 'Adc' | 'Pwm',
    present: boolean,
    linkedToIoHwAb: boolean,
    branchSwcs: readonly string[],
    labelKey: string,
  ) => {
    if (!present) return;
    if (!linkedToIoHwAb) {
      paths[driverId] = {
        labelKey,
        nodes: [driverId],
        edges: [],
      };
      return;
    }
    paths[driverId] = {
      labelKey,
      nodes: uniq([...branchSwcs, ...(branchSwcs.length > 0 ? ['RTE'] : []), 'IoHwAb', driverId]),
      edges: uniqEdges([
        ...branchSwcs.map((id): [string, string] => [id, 'RTE']),
        ...(branchSwcs.length > 0 ? [['RTE', 'IoHwAb'] as [string, string]] : []),
        ['IoHwAb', driverId],
      ]),
    };
  };
  registerIoDriverPath('Dio', dioPresent, ioHwAbToDio, dioSwcIds, 'editor.arch.flow.Dio');
  registerIoDriverPath('Adc', adcPresent, ioHwAbToAdc, adcSwcIds, 'editor.arch.flow.Adc');
  registerIoDriverPath('Pwm', pwmPresent, ioHwAbToPwm, pwmSwcIds, 'editor.arch.flow.Pwm');

  // LIN communication & transceiver control paths.
  if (linIfPresent) {
    paths.LinIf = {
      labelKey: linIfToLinTrcv ? 'editor.arch.flow.LinIfTrcv' : 'editor.arch.flow.LinIf',
      nodes: uniq([
        ...linUpstreamNodes,
        'LinIf',
        ...(linIfToLin ? ['Lin'] : []),
        ...(linIfToLinTrcv ? ['LinTrcv'] : []),
      ]),
      edges: uniqEdges([
        ...linUpstreamEdges,
        ...(linIfToLin ? [['LinIf', 'Lin'] as [string, string]] : []),
        ...(linIfToLinTrcv ? [['LinIf', 'LinTrcv'] as [string, string]] : []),
      ]),
    };
  }
  if (linPresent) {
    paths.Lin = linIfToLin
      ? {
          labelKey: 'editor.arch.flow.Lin',
          nodes: uniq([...linUpstreamNodes, 'LinIf', 'Lin']),
          edges: uniqEdges([...linUpstreamEdges, ['LinIf', 'Lin']]),
        }
      : {
          labelKey: 'editor.arch.flow.Lin',
          nodes: ['Lin'],
          edges: [],
        };
  }
  if (linTrcvPresent) {
    paths.LinTrcv = {
      labelKey: 'editor.arch.flow.LinTrcv',
      nodes: uniq([
        ...(linIfToLinTrcv ? ['LinIf'] : []),
        'LinTrcv',
        ...(linTrcvWakeupToEcuM ? ['EcuM'] : []),
      ]),
      edges: uniqEdges([
        ...(linIfToLinTrcv ? [['LinIf', 'LinTrcv'] as [string, string]] : []),
        ...(linTrcvWakeupToEcuM ? [['LinTrcv', 'EcuM'] as [string, string]] : []),
      ]),
    };
  }
  if (linSmPresent) {
    paths.LinSM = {
      labelKey: 'editor.arch.flow.LinSM',
      nodes: uniq([
        ...(commToLinSm ? ['ComM'] : []),
        'LinSM',
        ...(linSmToLinIf ? ['LinIf'] : []),
        ...(linSmToBswM ? ['BswM'] : []),
      ]),
      edges: uniqEdges([
        ...(commToLinSm ? [['ComM', 'LinSM'] as [string, string]] : []),
        ...(linSmToLinIf ? [['LinSM', 'LinIf'] as [string, string]] : []),
        ...(linSmToBswM ? [['LinSM', 'BswM'] as [string, string]] : []),
      ]),
    };
  }

  if (crcPresent) {
    paths.Crc = {
      ...(paths.NvM ?? { nodes: ['Crc'], edges: [] }),
      labelKey: 'editor.arch.flow.Crc',
    };
  }
  if (nmPresent && canPresent) {
    paths.Nm = {
      nodes: uniq([...(commPresent ? ['ComM'] : []), 'Nm', ...nmBusNodes, ...osekNmBusNodes]),
      edges: uniqEdges([...nmEdges, ...osekNmEdges, ...nmBusEdges, ...osekNmBusEdges]),
      labelKey: 'editor.arch.flow.Nm',
    };
  }

  for (const swcId of swcIds) {
    const swcIoDrivers = [
      ...(dioSwcIds.includes(swcId) && ioHwAbToDio ? ['Dio'] : []),
      ...(adcSwcIds.includes(swcId) && ioHwAbToAdc ? ['Adc'] : []),
      ...(pwmSwcIds.includes(swcId) && ioHwAbToPwm ? ['Pwm'] : []),
    ];
    const hasSwcIo = allIoSwcIds.includes(swcId) && ioHwAbPresent;
    const swcNodes: string[] = [swcId, 'RTE'];
    const swcEdges: [string, string][] = [[swcId, 'RTE']];

    if (canPresent) {
      swcNodes.push('Com', 'PduR', 'CanIf', 'Can', 'VHOST');
      swcEdges.push(
        ['RTE', 'Com'],
        ['Com', 'PduR'],
        ['PduR', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      );
    } else if (comToPduRForLin) {
      swcNodes.push('Com', 'PduR', 'LinIf', ...(linIfToLin ? ['Lin'] : []));
      swcEdges.push(
        ['RTE', 'Com'],
        ['Com', 'PduR'],
        ['PduR', 'LinIf'],
        ...(linIfToLin ? [['LinIf', 'Lin'] as [string, string]] : []),
      );
    }

    if (hasSwcIo) {
      swcNodes.push('IoHwAb', ...swcIoDrivers);
      swcEdges.push(
        ['RTE', 'IoHwAb'],
        ...swcIoDrivers.map((drv): [string, string] => ['IoHwAb', drv]),
      );
    }

    paths[swcId] = {
      labelKey: 'editor.arch.flow.SWC',
      nodes: uniq(swcNodes),
      edges: uniqEdges(swcEdges),
    };
  }

  return paths;
}
