// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import {
  parseDbcExtractMetadataFromArxml,
  parseDbcExtractMetadataFromArxmlAsync,
} from '../src/features/views/model/signalScaling';

/**
 * Independent reference extractor built directly on browser/jsdom `DOMParser` (`application/xml`),
 * sharing ZERO tokenizer or entity-decoding code with `signalScaling.ts`.
 */
function referenceDomParseDbcExtract(xml) {
  const signals = new Map();
  const frames = new Map();
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return { valid: false, signals, frames };
  }

  const directShortName = (el) => {
    for (const child of Array.from(el.children)) {
      if (child.localName === 'SHORT-NAME') return (child.textContent ?? '').trim();
    }
    return '';
  };
  const collectPath = (el, shortName) => {
    const parts = [];
    let p = el.parentElement;
    while (p) {
      if (p.localName === 'AR-PACKAGE') {
        const name = directShortName(p);
        if (name) parts.unshift(name);
      }
      p = p.parentElement;
    }
    return parts.length ? `/${parts.join('/')}/${shortName}` : null;
  };
  const extractValues = (el) => {
    const sdgs = Array.from(el.getElementsByTagNameNS('*', 'SDG'));
    const dbcSdg = sdgs.find((node) => node.getAttribute('GID') === 'DbcSource');
    if (!dbcSdg) return null;
    const values = new Map();
    for (const sd of Array.from(dbcSdg.getElementsByTagNameNS('*', 'SD'))) {
      const gid = sd.getAttribute('GID');
      if (gid) values.set(gid, (sd.textContent ?? '').trim());
    }
    return values;
  };

  for (const sigEl of Array.from(doc.getElementsByTagNameNS('*', 'I-SIGNAL'))) {
    const shortName = directShortName(sigEl);
    if (!shortName) continue;
    const values = extractValues(sigEl);
    if (!values) continue;
    const comment = values.get('comment') || undefined;
    let valueDescriptions;
    const rawVt = values.get('valueTable');
    if (rawVt) {
      try {
        const parsed = JSON.parse(rawVt);
        if (Array.isArray(parsed)) {
          const clean = parsed
            .filter(
              (item) =>
                item &&
                typeof item === 'object' &&
                typeof item.value === 'number' &&
                Number.isFinite(item.value) &&
                typeof item.description === 'string',
            )
            .map((item) => ({ value: item.value, description: item.description }))
            .sort((a, b) => a.value - b.value);
          if (clean.length > 0) valueDescriptions = clean;
        }
      } catch {
        // Ignore invalid JSON.
      }
    }
    const hasScaling = values.has('factor') || values.has('offset') || values.has('unit');
    if (!hasScaling && !comment && !valueDescriptions) continue;
    const meta = {
      factor: values.get('factor') || '1',
      offset: values.get('offset') || '0',
      unit: values.get('unit') ?? '',
      min: values.get('min'),
      max: values.get('max'),
      signalName: values.get('signalName'),
      comment,
      valueDescriptions,
    };
    const fullPath = collectPath(sigEl, shortName);
    if (fullPath) signals.set(fullPath, meta);
    signals.set(shortName, meta);
    if (shortName.endsWith('Signal') && shortName.length > 6) {
      signals.set(shortName.slice(0, -6), meta);
    }
    if (meta.signalName && !signals.has(meta.signalName)) {
      signals.set(meta.signalName, meta);
    }
  }

  for (const frameEl of Array.from(doc.getElementsByTagNameNS('*', 'CAN-FRAME'))) {
    const shortName = directShortName(frameEl);
    if (!shortName) continue;
    const values = extractValues(frameEl);
    if (!values) continue;
    const comment = values.get('comment') || undefined;
    const messageName = values.get('messageName') || undefined;
    const sourceId = values.get('sourceId') || undefined;
    if (!comment && !messageName) continue;
    const meta = { comment, messageName, sourceId };
    const fullPath = collectPath(frameEl, shortName);
    if (fullPath) frames.set(fullPath, meta);
    frames.set(shortName, meta);
    if (shortName.endsWith('Frame') && shortName.length > 5) {
      const base = shortName.slice(0, -5);
      frames.set(base, meta);
      frames.set(`${base}Pdu`, meta);
    }
    if (messageName && !frames.has(messageName)) {
      frames.set(messageName, meta);
    }
  }

  return { valid: true, signals, frames };
}

describe('F4: signalScaling XML scanner standard XML 1.0 + Namespaces parity', () => {
  test('matches independent expected results and DOMParser across UTF-8, namespaces, reordered attrs, comments, CDATA, > inside quotes, and entities', async () => {
    const complexXml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Prolog comment with <fake> &amp; tags -->
<ar:AUTOSAR xmlns:ar="http://autosar.org/schema/r4.0" xmlns:ext="urn:autra:ext">
  <ar:AR-PACKAGES>
    <ar:AR-PACKAGE>
      <ar:SHORT-NAME>电池Pkg</ar:SHORT-NAME>
      <ar:ELEMENTS>
        <ar:I-SIGNAL>
          <ar:SHORT-NAME>PackVoltSignal</ar:SHORT-NAME>
          <ar:ADMIN-DATA>
            <ar:SDGS>
              <ar:SDG ext:note="x > 0 and y > 1" T="2026-01-01" GID="&#68;bcSource">
                <ar:SD ext:expr='a > b' GID='factor'>0.01</ar:SD>
                <ar:SD GID="offset">-50</ar:SD>
                <ar:SD GID="unit">℃ / &#x26A1;</ar:SD>
                <ar:SD GID="comment" ext:guard="v > 400"><![CDATA[Literal &amp; &lt;raw&gt; &#65;]]> &amp; <!-- split -->decoded &lt;Überspannung&gt; &#x4E2D;&#25991; &#x1F50B;</ar:SD>
                <ar:SD GID="valueTable"><![CDATA[[{"value":2,"description":"Fault &amp; Cut"},{"value":0,"description":"OK > 0"}]]]></ar:SD>
              </ar:SDG>
            </ar:SDGS>
          </ar:ADMIN-DATA>
        </ar:I-SIGNAL>
      </ar:ELEMENTS>
    </ar:AR-PACKAGE>
    <ar:AR-PACKAGE>
      <ar:SHORT-NAME>Frames</ar:SHORT-NAME>
      <ar:ELEMENTS>
        <ar:CAN-FRAME>
          <ar:SHORT-NAME>BmsMainFrame</ar:SHORT-NAME>
          <ar:ADMIN-DATA>
            <ar:SDGS>
              <ar:SDG DESC="id > 0x100" GID="DbcSource">
                <ar:SD GID="messageName">BmsMain</ar:SD>
                <ar:SD GID="sourceId">0x18FF50E5</ar:SD>
                <ar:SD GID="comment">Main &quot;BMS&quot; &apos;status&apos; <![CDATA[a > b &amp; c]]></ar:SD>
              </ar:SDG>
            </ar:SDGS>
          </ar:ADMIN-DATA>
        </ar:CAN-FRAME>
      </ar:ELEMENTS>
    </ar:AR-PACKAGE>
  </ar:AR-PACKAGES>
</ar:AUTOSAR>
<!-- Epilog comment -->
`;

    const expectedSignalMeta = {
      factor: '0.01',
      offset: '-50',
      unit: '℃ / ⚡',
      min: undefined,
      max: undefined,
      signalName: undefined,
      // CDATA kept `&amp;`, `&lt;`, `&#65;` LITERAL while normal text decoded `&amp;`, `&lt;`, `&#x4E2D;`, `&#25991;`, `&#x1F50B;`.
      comment: 'Literal &amp; &lt;raw&gt; &#65; & decoded <Überspannung> 中文 🔋',
      valueDescriptions: [
        { value: 0, description: 'OK > 0' },
        { value: 2, description: 'Fault &amp; Cut' },
      ],
    };
    const expectedFrameMeta = {
      comment: `Main "BMS" 'status' a > b &amp; c`,
      messageName: 'BmsMain',
      sourceId: '0x18FF50E5',
    };

    const domRef = referenceDomParseDbcExtract(complexXml);
    expect(domRef.valid).toBe(true);

    const syncRes = parseDbcExtractMetadataFromArxml(complexXml);
    const asyncRes = await parseDbcExtractMetadataFromArxmlAsync(complexXml, { budgetMs: 1 });

    // Independent expected values check
    expect(syncRes.signals.get('/电池Pkg/PackVoltSignal')).toEqual(expectedSignalMeta);
    expect(syncRes.signals.get('PackVolt')).toEqual(expectedSignalMeta);
    expect(syncRes.frames.get('/Frames/BmsMainFrame')).toEqual(expectedFrameMeta);
    expect(syncRes.frames.get('BmsMainPdu')).toEqual(expectedFrameMeta);

    // Exact parity with DOMParser reference on both sync & async paths
    expect(syncRes.signals).toEqual(domRef.signals);
    expect(syncRes.frames).toEqual(domRef.frames);
    expect(asyncRes.signals).toEqual(domRef.signals);
    expect(asyncRes.frames).toEqual(domRef.frames);
  });

  test('supports valid DOCTYPE prolog (minimal, SYSTEM, PUBLIC, intSubset) and BOM while preserving DbcSource extraction', async () => {
    const validDoctypeFixtures = [
      `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE AUTOSAR [
  <!ELEMENT AUTOSAR ANY>
  <!-- doctype comment with > inside -->
]>
<AUTOSAR>
  <I-SIGNAL>
    <SHORT-NAME>SpeedSignal</SHORT-NAME>
    <SDG GID="DbcSource"><SD GID="factor">0.125</SD><SD GID="unit"/></SDG>
  </I-SIGNAL>
</AUTOSAR>`,
      `<!DOCTYPE AUTOSAR>
<AUTOSAR><I-SIGNAL><SHORT-NAME>SpeedSignal</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">0.125</SD><SD GID="unit"/></SDG></I-SIGNAL></AUTOSAR>`,
      `<!DOCTYPE AUTOSAR SYSTEM "autosar.dtd">
<AUTOSAR><I-SIGNAL><SHORT-NAME>SpeedSignal</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">0.125</SD><SD GID="unit"/></SDG></I-SIGNAL></AUTOSAR>`,
      `<!DOCTYPE AUTOSAR PUBLIC "-//AUTOSAR//DTD AUTOSAR 4.0//EN" "autosar.dtd" [
  <!ELEMENT AUTOSAR ANY>
  <!ATTLIST AUTOSAR id CDATA #IMPLIED>
  <!ENTITY note "a > b">
  <!NOTATION n SYSTEM "n.bin">
  <!-- comment with > -->
  <?custom-pi data?>
  %pe;
]>
<AUTOSAR><I-SIGNAL><SHORT-NAME>SpeedSignal</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">0.125</SD><SD GID="unit"/></SDG></I-SIGNAL></AUTOSAR>`,
      `<!DOCTYPE AUTOSAR[<!ELEMENT AUTOSAR ANY>]>
<AUTOSAR><I-SIGNAL><SHORT-NAME>SpeedSignal</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">0.125</SD><SD GID="unit"/></SDG></I-SIGNAL></AUTOSAR>`,
    ];

    for (const xml of validDoctypeFixtures) {
      const domRef = referenceDomParseDbcExtract(xml);
      expect(domRef.valid).toBe(true);

      const syncRes = parseDbcExtractMetadataFromArxml(xml);
      const asyncRes = await parseDbcExtractMetadataFromArxmlAsync(xml, {
        budgetMs: 1,
      });
      expect(syncRes.signals).toEqual(domRef.signals);
      expect(asyncRes.signals).toEqual(domRef.signals);
      expect(syncRes.signals.get('Speed')).toEqual({
        factor: '0.125',
        offset: '0',
        unit: '',
        min: undefined,
        max: undefined,
        signalName: undefined,
        comment: undefined,
        valueDescriptions: undefined,
      });
    }
  });

  test('treats first self-closing <SDG GID="DbcSource"/> identically to explicit empty <SDG></SDG> and DOMParser', async () => {
    const buildFixture = (selfClosing) => {
      const emptyDbcSdg = selfClosing
        ? '<ar:SDG ext:note="x > 0" GID="&#68;bcSource"/>'
        : '<ar:SDG ext:note="x > 0" GID="&#68;bcSource"></ar:SDG>';
      const emptyOtherSdg = selfClosing ? '<ar:SDG GID="Other"/>' : '<ar:SDG GID="Other"></ar:SDG>';
      return `<?xml version="1.0" encoding="UTF-8"?>
<ar:AUTOSAR xmlns:ar="http://autosar.org/schema/r4.0" xmlns:ext="urn:autra:ext">
  <ar:AR-PACKAGES>
    <ar:AR-PACKAGE>
      <ar:SHORT-NAME>Pkg</ar:SHORT-NAME>
      <ar:ELEMENTS>
        <ar:I-SIGNAL>
          <ar:SHORT-NAME>FirstEmptySignal</ar:SHORT-NAME>
          <ar:ADMIN-DATA>
            <ar:SDGS>
              ${emptyDbcSdg}
              <ar:SD GID="factor">9.9</ar:SD>
              <ar:SDG GID="DbcSource">
                <ar:SD GID="factor">0.5</ar:SD>
                <ar:SD GID="unit">V</ar:SD>
              </ar:SDG>
            </ar:SDGS>
          </ar:ADMIN-DATA>
        </ar:I-SIGNAL>
        <ar:I-SIGNAL>
          <ar:SHORT-NAME>AfterOtherEmptySignal</ar:SHORT-NAME>
          <ar:ADMIN-DATA>
            <ar:SDGS>
              ${emptyOtherSdg}
              <ar:SDG GID="DbcSource">
                <ar:SD GID="factor">0.25</ar:SD>
                <ar:SD GID="unit">A</ar:SD>
              </ar:SDG>
            </ar:SDGS>
          </ar:ADMIN-DATA>
        </ar:I-SIGNAL>
        <ar:CAN-FRAME>
          <ar:SHORT-NAME>FirstEmptyFrame</ar:SHORT-NAME>
          <ar:ADMIN-DATA>
            <ar:SDGS>
              ${emptyDbcSdg}
              <ar:SDG GID="DbcSource">
                <ar:SD GID="messageName">ShouldBeIgnored</ar:SD>
                <ar:SD GID="comment">Second SDG must not win</ar:SD>
              </ar:SDG>
            </ar:SDGS>
          </ar:ADMIN-DATA>
        </ar:CAN-FRAME>
        <ar:CAN-FRAME>
          <ar:SHORT-NAME>NextValidFrame</ar:SHORT-NAME>
          <ar:ADMIN-DATA>
            <ar:SDGS>
              ${emptyOtherSdg}
              <ar:SDG GID="DbcSource">
                <ar:SD GID="messageName">NextValid</ar:SD>
                <ar:SD GID="comment">Kept cleanly</ar:SD>
              </ar:SDG>
            </ar:SDGS>
          </ar:ADMIN-DATA>
        </ar:CAN-FRAME>
      </ar:ELEMENTS>
    </ar:AR-PACKAGE>
  </ar:AR-PACKAGES>
</ar:AUTOSAR>`;
    };

    const selfClosingXml = buildFixture(true);
    const explicitEmptyXml = buildFixture(false);

    const domSelf = referenceDomParseDbcExtract(selfClosingXml);
    const domExplicit = referenceDomParseDbcExtract(explicitEmptyXml);
    expect(domSelf.valid).toBe(true);
    expect(domExplicit.valid).toBe(true);
    expect(domSelf.signals).toEqual(domExplicit.signals);
    expect(domSelf.frames).toEqual(domExplicit.frames);

    const syncSelf = parseDbcExtractMetadataFromArxml(selfClosingXml);
    const asyncSelf = await parseDbcExtractMetadataFromArxmlAsync(selfClosingXml, { budgetMs: 1 });
    const syncExplicit = parseDbcExtractMetadataFromArxml(explicitEmptyXml);
    const asyncExplicit = await parseDbcExtractMetadataFromArxmlAsync(explicitEmptyXml, {
      budgetMs: 1,
    });

    // First empty/self-closing DbcSource SDG claims the slot; second SDG & sibling SD are ignored.
    expect(syncSelf.signals.has('FirstEmptySignal')).toBe(false);
    expect(syncSelf.signals.has('FirstEmpty')).toBe(false);
    expect(syncSelf.frames.has('FirstEmptyFrame')).toBe(false);
    expect(syncSelf.signals.get('/Pkg/AfterOtherEmptySignal')).toMatchObject({
      factor: '0.25',
      offset: '0',
      unit: 'A',
    });
    expect(syncSelf.frames.get('/Pkg/NextValidFrame')).toMatchObject({
      messageName: 'NextValid',
      comment: 'Kept cleanly',
    });

    // 100% parity across sync, async, explicit empty, and independent DOMParser.
    expect(syncSelf.signals).toEqual(domSelf.signals);
    expect(syncSelf.frames).toEqual(domSelf.frames);
    expect(asyncSelf.signals).toEqual(domSelf.signals);
    expect(asyncSelf.frames).toEqual(domSelf.frames);
    expect(syncSelf.signals).toEqual(syncExplicit.signals);
    expect(syncSelf.frames).toEqual(syncExplicit.frames);
    expect(asyncSelf.signals).toEqual(asyncExplicit.signals);
    expect(asyncSelf.frames).toEqual(asyncExplicit.frames);
  });

  const validBody = (inner) =>
    `<AUTOSAR><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource">${inner}</SDG></I-SIGNAL></AUTOSAR>`;

  const malformedCases = [
    ['out-of-range hex char ref (> 0x10FFFF)', validBody('<SD GID="comment">&#x110000;</SD>')],
    ['out-of-range decimal char ref (> 0x10FFFF)', validBody('<SD GID="comment">&#1114112;</SD>')],
    ['huge numeric char ref overflow', validBody('<SD GID="comment">&#99999999999999;</SD>')],
    ['high surrogate hex char ref', validBody('<SD GID="comment">&#xD800;</SD>')],
    ['low surrogate decimal char ref', validBody('<SD GID="comment">&#57343;</SD>')],
    ['NUL numeric char ref', validBody('<SD GID="comment">&#0;</SD>')],
    ['illegal C0 control char ref', validBody('<SD GID="comment">&#x0B;</SD>')],
    ['illegal 0xFFFE char ref', validBody('<SD GID="comment">&#xFFFE;</SD>')],
    ['uppercase #X hex char ref', validBody('<SD GID="comment">&#X41;</SD>')],
    ['unknown named entity', validBody('<SD GID="comment">&nbsp;</SD>')],
    ['bare ampersand in text', validBody('<SD GID="comment">A & B</SD>')],
    ['bare ampersand in attribute', validBody('<SD GID="comment" X="A & B">ok</SD>')],
    ['invalid char ref inside attribute', validBody('<SD GID="comment" X="&#xD800;">ok</SD>')],
    ['multiple root elements', `${validBody('<SD GID="factor">1</SD>')}<EXTRA/>`],
    ['non-whitespace text before root', `junk${validBody('<SD GID="factor">1</SD>')}`],
    ['non-whitespace text after root', `${validBody('<SD GID="factor">1</SD>')}junk`],
    [
      'invalid QName starting with digit',
      `<1AUTOSAR><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">1</SD></SDG></I-SIGNAL></1AUTOSAR>`,
    ],
    [
      'invalid QName with two colons',
      `<AUTOSAR xmlns:a="urn:a"><a:b:c/><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">1</SD></SDG></I-SIGNAL></AUTOSAR>`,
    ],
    [
      'mismatched namespace prefix in close tag',
      `<ar:AUTOSAR xmlns:ar="urn:a" xmlns:br="urn:a"><ar:I-SIGNAL><ar:SHORT-NAME>S</ar:SHORT-NAME><ar:SDG GID="DbcSource"><ar:SD GID="factor">1</ar:SD></ar:SDG></br:I-SIGNAL></ar:AUTOSAR>`,
    ],
    [
      'unbound namespace prefix on element',
      `<ar:AUTOSAR><ar:I-SIGNAL><ar:SHORT-NAME>S</ar:SHORT-NAME><ar:SDG GID="DbcSource"><ar:SD GID="factor">1</ar:SD></ar:SDG></ar:I-SIGNAL></ar:AUTOSAR>`,
    ],
    [
      'whitespace after </ in close tag',
      `<AUTOSAR><I-SIGNAL><SHORT-NAME>S</ SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">1</SD></SDG></I-SIGNAL></AUTOSAR>`,
    ],
    ['duplicate attributes on tag', validBody('<SD GID="factor" GID="offset">1</SD>')],
    ['missing whitespace between attributes', validBody('<SD A="1"GID="factor">1</SD>')],
    ['literal < inside attribute value', validBody('<SD NOTE="a<b" GID="factor">1</SD>')],
    [
      'double hyphen inside comment',
      `<!-- bad -- comment -->${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [']]> inside normal character data', validBody('<SD GID="comment">a]]>b</SD>')],
    ['CDATA outside root element', `<![CDATA[x]]>${validBody('<SD GID="factor">1</SD>')}`],
    [
      'leading whitespace before XML declaration',
      ` <?xml version="1.0"?>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'truncated mid-tag',
      '<AUTOSAR><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">1</SD',
    ],
    [
      'truncated mid-attribute quote',
      '<AUTOSAR><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor',
    ],
    [
      'truncated mid-CDATA',
      '<AUTOSAR><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource"><SD GID="comment"><![CDATA[unterminated',
    ],
    ['truncated mid-comment', '<AUTOSAR><!-- unterminated'],
    [
      'DOCTYPE inside root element',
      `<AUTOSAR><!DOCTYPE AUTOSAR><I-SIGNAL><SHORT-NAME>S</SHORT-NAME><SDG GID="DbcSource"><SD GID="factor">1</SD></SDG></I-SIGNAL></AUTOSAR>`,
    ],
    [
      'duplicate DOCTYPE in prolog',
      `<!DOCTYPE AUTOSAR><!DOCTYPE AUTOSAR>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    ['DOCTYPE after root element', `${validBody('<SD GID="factor">1</SD>')}<!DOCTYPE AUTOSAR>`],
    ['unclosed DOCTYPE before root', `<!DOCTYPE AUTOSAR ${validBody('<SD GID="factor">1</SD>')}`],
    [
      'unclosed DOCTYPE internal subset',
      `<!DOCTYPE AUTOSAR [ <!ELEMENT AUTOSAR ANY>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'unclosed quote in DOCTYPE',
      `<!DOCTYPE AUTOSAR SYSTEM "autosar.dtd>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    ['missing DOCTYPE name', `<!DOCTYPE >${validBody('<SD GID="factor">1</SD>')}`],
    ['lowercase <!doctype>', `<!doctype AUTOSAR>${validBody('<SD GID="factor">1</SD>')}`],
    [
      'double hyphen inside DOCTYPE subset comment',
      `<!DOCTYPE AUTOSAR [ <!-- bad -- comment --> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'triple hyphen closing DOCTYPE subset comment',
      `<!DOCTYPE AUTOSAR [ <!-- bad ---> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'illegal NUL char inside DOCTYPE subset declaration',
      `<!DOCTYPE AUTOSAR [ <!ELEMENT AUTOSAR \u0000> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'unclosed PI inside DOCTYPE subset',
      `<!DOCTYPE AUTOSAR [ <?pi ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
  ];

  test.each(malformedCases)(
    'rejects malformed XML consistently with DOMParser (sync + async, never throws): %s',
    async (_label, badXml) => {
      // Confirm DOMParser also treats this fixture as malformed XML.
      const domRef = referenceDomParseDbcExtract(badXml);
      expect(domRef.valid).toBe(false);

      const syncRes = parseDbcExtractMetadataFromArxml(badXml);
      const asyncRes = await parseDbcExtractMetadataFromArxmlAsync(badXml, { budgetMs: 1 });
      expect(syncRes.signals.size).toBe(0);
      expect(syncRes.frames.size).toBe(0);
      expect(asyncRes.signals.size).toBe(0);
      expect(asyncRes.frames.size).toBe(0);
    },
  );

  // Strict XML 1.0 Fifth Edition §2.8 doctypedecl rejections (matching WebKitGTK libxml2 & Expat,
  // even where jsdom's lax saxes DTD skipper does not validate DOCTYPE grammar internals).
  const strictXml10MalformedDoctypes = [
    [
      'unclosed DOCTYPE swallowing following tag',
      `<!DOCTYPE AUTOSAR <extra>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'garbage tokens after DOCTYPE name',
      `<!DOCTYPE AUTOSAR garbage>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'SYSTEM missing SystemLiteral',
      `<!DOCTYPE AUTOSAR SYSTEM>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'PUBLIC missing SystemLiteral',
      `<!DOCTYPE AUTOSAR PUBLIC "-//AUTOSAR//DTD//EN">${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'illegal PubidChar (tab) in PUBLIC literal',
      `<!DOCTYPE AUTOSAR PUBLIC "bad\tpub" "a.dtd">${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'missing whitespace after SYSTEM keyword',
      `<!DOCTYPE AUTOSAR SYSTEM"a.dtd">${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'trailing garbage after internal subset',
      `<!DOCTYPE AUTOSAR [] garbage>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'duplicate internal subset',
      `<!DOCTYPE AUTOSAR [] []>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'bare text inside internal subset',
      `<!DOCTYPE AUTOSAR [ garbage ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'bare quoted string inside internal subset',
      `<!DOCTYPE AUTOSAR [ "quoted" ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'unknown markup declaration inside subset',
      `<!DOCTYPE AUTOSAR [ <!BOGUS x> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'element tag inside internal subset',
      `<!DOCTYPE AUTOSAR [ <foo/> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'unclosed markup declaration before ]>',
      `<!DOCTYPE AUTOSAR [ <!ELEMENT AUTOSAR ANY ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'reserved xml PI target inside subset',
      `<!DOCTYPE AUTOSAR [ <?xml version="1.0"?> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'empty PI target inside subset',
      `<!DOCTYPE AUTOSAR [ <??> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'missing whitespace after <!DOCTYPE',
      `<!DOCTYPEAUTOSAR>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'invalid DOCTYPE name starting with digit',
      `<!DOCTYPE 1AUTOSAR>${validBody('<SD GID="factor">1</SD>')}`,
    ],
    [
      'lone surrogate inside DOCTYPE subset declaration',
      `<!DOCTYPE AUTOSAR [ <!ELEMENT AUTOSAR \uD800> ]>${validBody('<SD GID="factor">1</SD>')}`,
    ],
  ];

  test.each(strictXml10MalformedDoctypes)(
    'strictly rejects XML 1.0 §2.8 malformed DOCTYPE (sync + async, never throws): %s',
    async (_label, badXml) => {
      const syncRes = parseDbcExtractMetadataFromArxml(badXml);
      const asyncRes = await parseDbcExtractMetadataFromArxmlAsync(badXml, { budgetMs: 1 });
      expect(syncRes.signals.size).toBe(0);
      expect(syncRes.frames.size).toBe(0);
      expect(asyncRes.signals.size).toBe(0);
      expect(asyncRes.frames.size).toBe(0);
    },
  );
});
