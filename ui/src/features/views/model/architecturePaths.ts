export type ArchPathSpec = {
  labelKey: string;
  nodes: string[];
  edges: [string, string][];
};

export function buildArchitecturePaths(
  swcIds: string[],
  {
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
  }: {
    demPresent: boolean;
    nvmPresent: boolean;
    crcPresent: boolean;
    feePresent: boolean;
    flsPresent: boolean;
    lsdurPresent: boolean;
    commPresent: boolean;
    canNmPresent: boolean;
    nmPresent: boolean;
    canTrcvPresent: boolean;
  },
): Record<string, ArchPathSpec> {
  const crcNodes = nvmPresent && crcPresent ? ['Crc'] : [];
  const crcEdges: ArchPathSpec['edges'] = nvmPresent && crcPresent ? [['NvM', 'Crc']] : [];
  const nmBusNodes = canNmPresent ? ['CanNm', 'CanIf', 'Can', 'VHOST'] : [];
  const nmBusEdges: ArchPathSpec['edges'] = canNmPresent
    ? [
        ['CanNm', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ]
    : [];
  const nmEdges: ArchPathSpec['edges'] = [
    ...(nmPresent && commPresent ? [['ComM', 'Nm'] as [string, string]] : []),
    ...(nmPresent && canNmPresent ? [['Nm', 'CanNm'] as [string, string]] : []),
  ];
  const paths: Record<string, ArchPathSpec> = {
    RTE: {
      labelKey: 'editor.arch.flow.RTE',
      nodes: [...swcIds, 'RTE', 'Os', 'Com', 'Dcm'],
      edges: [
        ...swcIds.map((id): [string, string] => [id, 'RTE']),
        ['RTE', 'Os'],
        ['RTE', 'Com'],
        ['RTE', 'Dcm'],
      ],
    },
    Os: {
      labelKey: 'editor.arch.flow.Os',
      nodes: [...swcIds, 'RTE', 'Os', 'EcuM', 'BswM', 'VHOST'],
      edges: [
        ['Os', 'RTE'],
        ['Os', 'EcuM'],
        ['Os', 'BswM'],
        ['Os', 'VHOST'],
        ...swcIds.slice(0, 2).map((id): [string, string] => ['RTE', id]),
      ],
    },
    BswM: {
      labelKey: 'editor.arch.flow.BswM',
      nodes: ['EcuM', 'BswM', 'CanSM', 'Com', 'CanIf'],
      edges: [
        ['EcuM', 'BswM'],
        ['BswM', 'CanSM'],
        ['CanSM', 'CanIf'],
      ],
    },
    EcuM: {
      labelKey: 'editor.arch.flow.EcuM',
      nodes: ['VHOST', 'EcuM', 'Os', 'BswM'],
      edges: [
        ['VHOST', 'EcuM'],
        ['EcuM', 'Os'],
        ['EcuM', 'BswM'],
      ],
    },
    Det: {
      labelKey: 'editor.arch.flow.Det',
      nodes: ['Det', 'Com', 'Dcm', 'Os', 'VHOST'],
      edges: [['Det', 'VHOST']],
    },
    Com: {
      labelKey: 'editor.arch.flow.Com',
      nodes: [...swcIds, 'RTE', 'Com', 'PduR', 'CanIf', 'Can', 'VHOST'],
      edges: [
        ...swcIds.map((id): [string, string] => [id, 'RTE']),
        ['RTE', 'Com'],
        ['Com', 'PduR'],
        ['PduR', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    Dcm: {
      labelKey: 'editor.arch.flow.Dcm',
      nodes: [
        ...swcIds.slice(0, 1),
        'RTE',
        'Dcm',
        ...(demPresent ? ['Dem'] : []),
        'PduR',
        'CanTp',
        'CanIf',
        'Can',
        'VHOST',
      ],
      edges: [
        ...(swcIds[0] ? [[swcIds[0], 'RTE'] as [string, string]] : []),
        ['RTE', 'Dcm'],
        ...(demPresent ? [['Dem', 'Dcm'] as [string, string]] : []),
        ['Dcm', 'PduR'],
        ['PduR', 'CanTp'],
        ['CanTp', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    ...(demPresent
      ? {
          Dem: {
            labelKey: 'editor.arch.flow.Dem',
            nodes: [
              ...swcIds.slice(0, 1),
              'RTE',
              'Dem',
              'Dcm',
              ...(nvmPresent ? ['NvM'] : []),
              ...crcNodes,
              ...(feePresent ? ['Fee'] : []),
              ...(flsPresent ? ['Fls'] : []),
              'VHOST',
            ],
            edges: [
              ...(swcIds[0] ? [[swcIds[0], 'RTE'] as [string, string]] : []),
              ['RTE', 'Dem'],
              ['Dem', 'Dcm'],
              ...(nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...crcEdges,
              ...(nvmPresent && feePresent ? [['NvM', 'Fee'] as [string, string]] : []),
              ...(feePresent && flsPresent
                ? [['Fee', 'Fls'] as [string, string], ['Fls', 'VHOST'] as [string, string]]
                : feePresent
                  ? [['Fee', 'VHOST'] as [string, string]]
                  : []),
            ],
          },
        }
      : {}),
    ...(nvmPresent
      ? {
          NvM: {
            labelKey: 'editor.arch.flow.NvM',
            nodes: [
              ...(demPresent ? ['Dem'] : []),
              'NvM',
              ...crcNodes,
              ...(feePresent ? ['Fee'] : []),
              ...(flsPresent ? ['Fls'] : []),
              'VHOST',
            ],
            edges: [
              ...(demPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...crcEdges,
              ...(feePresent
                ? [
                    ['NvM', 'Fee'] as [string, string],
                    ...(flsPresent
                      ? [['Fee', 'Fls'] as [string, string], ['Fls', 'VHOST'] as [string, string]]
                      : [['Fee', 'VHOST'] as [string, string]]),
                  ]
                : [['NvM', 'VHOST'] as [string, string]]),
            ],
          },
        }
      : {}),
    ...(feePresent
      ? {
          Fee: {
            labelKey: 'editor.arch.flow.Fee',
            nodes: [
              ...(demPresent ? ['Dem'] : []),
              ...(nvmPresent ? ['NvM'] : []),
              ...crcNodes,
              'Fee',
              ...(flsPresent ? ['Fls'] : []),
              'VHOST',
            ],
            edges: [
              ...(demPresent && nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...(nvmPresent ? [['NvM', 'Fee'] as [string, string]] : []),
              ...crcEdges,
              ...(flsPresent
                ? [['Fee', 'Fls'] as [string, string], ['Fls', 'VHOST'] as [string, string]]
                : [['Fee', 'VHOST'] as [string, string]]),
            ],
          },
        }
      : {}),
    ...(flsPresent
      ? {
          Fls: {
            labelKey: 'editor.arch.flow.Fls',
            nodes: [
              ...(demPresent ? ['Dem'] : []),
              ...(nvmPresent ? ['NvM'] : []),
              ...crcNodes,
              ...(feePresent ? ['Fee'] : []),
              'Fls',
              'VHOST',
            ],
            edges: [
              ...(demPresent && nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...(nvmPresent && feePresent ? [['NvM', 'Fee'] as [string, string]] : []),
              ...crcEdges,
              ...(feePresent ? [['Fee', 'Fls'] as [string, string]] : []),
              ['Fls', 'VHOST'],
            ],
          },
        }
      : {}),
    PduR: {
      labelKey: 'editor.arch.flow.PduR',
      nodes: ['Com', 'Dcm', 'PduR', 'CanTp', ...(lsdurPresent ? ['LSduR'] : []), 'CanIf', 'Can'],
      edges: [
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
      ],
    },
    CanTp: {
      labelKey: 'editor.arch.flow.CanTp',
      nodes: ['Dcm', 'PduR', 'CanTp', ...(lsdurPresent ? ['LSduR'] : []), 'CanIf', 'Can', 'VHOST'],
      edges: [
        ['Dcm', 'PduR'],
        ['PduR', 'CanTp'],
        ...(lsdurPresent
          ? [['CanTp', 'LSduR'] as [string, string], ['LSduR', 'CanIf'] as [string, string]]
          : [['CanTp', 'CanIf'] as [string, string]]),
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    ...(lsdurPresent
      ? {
          LSduR: {
            labelKey: 'editor.arch.flow.LSduR',
            nodes: ['PduR', 'CanTp', 'LSduR', 'CanIf', 'Can'],
            edges: [
              ['PduR', 'LSduR'],
              ['CanTp', 'LSduR'],
              ['LSduR', 'CanIf'],
              ['CanIf', 'Can'],
            ],
          },
        }
      : {}),
    CanSM: {
      labelKey: 'editor.arch.flow.CanSM',
      nodes: [
        ...(commPresent ? ['ComM'] : []),
        'BswM',
        'CanSM',
        'CanIf',
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        'Can',
        ...(demPresent ? ['Dem'] : []),
      ],
      edges: [
        ...(commPresent ? [['ComM', 'CanSM'] as [string, string]] : []),
        ['BswM', 'CanSM'],
        ['CanSM', 'CanIf'],
        ...(canTrcvPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
        ['CanIf', 'Can'],
        ...(demPresent ? [['CanSM', 'Dem'] as [string, string]] : []),
      ],
    },
    ...(commPresent
      ? {
          ComM: {
            labelKey: 'editor.arch.flow.ComM',
            nodes: [
              'RTE',
              'ComM',
              'CanSM',
              ...(nmPresent ? ['Nm', ...nmBusNodes] : []),
              'BswM',
              'EcuM',
            ],
            edges: [
              ['RTE', 'ComM'],
              ['ComM', 'CanSM'],
              ...nmEdges,
              ...(nmPresent ? nmBusEdges : []),
              ['ComM', 'BswM'],
              ['BswM', 'EcuM'],
            ],
          },
        }
      : {}),
    ...(canNmPresent
      ? {
          CanNm: {
            labelKey: 'editor.arch.flow.CanNm',
            nodes: [
              ...nmBusNodes,
              ...(nmPresent ? ['Nm'] : []),
              ...(commPresent ? ['ComM', 'BswM', 'EcuM'] : []),
            ],
            edges: [
              ...nmBusEdges,
              ...nmEdges,
              ...(commPresent
                ? [['ComM', 'BswM'] as [string, string], ['BswM', 'EcuM'] as [string, string]]
                : []),
            ],
          },
        }
      : {}),
    CanIf: {
      labelKey: 'editor.arch.flow.CanIf',
      nodes: [
        'PduR',
        'CanTp',
        ...(lsdurPresent ? ['LSduR'] : []),
        'CanSM',
        ...(canNmPresent ? ['CanNm'] : []),
        'CanIf',
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        'Can',
        'VHOST',
      ],
      edges: [
        ...(lsdurPresent
          ? [
              ['PduR', 'LSduR'] as [string, string],
              ['CanTp', 'LSduR'] as [string, string],
              ['LSduR', 'CanIf'] as [string, string],
            ]
          : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
        ...(canNmPresent ? [['CanNm', 'CanIf'] as [string, string]] : []),
        ...(canTrcvPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    ...(canTrcvPresent
      ? {
          CanTrcv: {
            labelKey: 'editor.arch.flow.CanTrcv',
            nodes: ['CanIf', 'CanTrcv', 'VHOST'],
            edges: [
              ['CanIf', 'CanTrcv'],
              ['CanTrcv', 'VHOST'],
            ],
          },
        }
      : {}),
    Can: {
      labelKey: 'editor.arch.flow.Can',
      nodes: [
        'Com',
        'Dcm',
        'PduR',
        'CanTp',
        ...(lsdurPresent ? ['LSduR'] : []),
        'CanIf',
        'Can',
        'VHOST',
      ],
      edges: [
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
      ],
    },
    VHOST: {
      labelKey: 'editor.arch.flow.VHOST',
      nodes: [
        'Os',
        'EcuM',
        'Can',
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        ...(flsPresent ? ['Fls'] : []),
        'VHOST',
      ],
      edges: [
        ['Can', 'VHOST'],
        ...(flsPresent ? [['Fls', 'VHOST'] as [string, string]] : []),
        ['Os', 'VHOST'],
        ['EcuM', 'VHOST'],
      ],
    },
  };

  if (crcPresent) {
    paths.Crc = {
      ...(paths.NvM ?? { nodes: ['Crc'], edges: [] }),
      labelKey: 'editor.arch.flow.Crc',
    };
  }
  if (nmPresent) {
    paths.Nm = {
      nodes: [...(commPresent ? ['ComM'] : []), 'Nm', ...nmBusNodes],
      edges: [...nmEdges, ...nmBusEdges],
      labelKey: 'editor.arch.flow.Nm',
    };
  }

  for (const swcId of swcIds) {
    paths[swcId] = {
      labelKey: 'editor.arch.flow.SWC',
      nodes: [swcId, 'RTE', 'Com', 'PduR', 'CanIf', 'Can', 'VHOST'],
      edges: [
        [swcId, 'RTE'],
        ['RTE', 'Com'],
        ['Com', 'PduR'],
        ['PduR', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    };
  }

  return paths;
}
