import { generate, parse, walk } from 'css-tree';

/**
 * Computes CSS Selectors Level 4 specificity `[id, classAttrPseudo, type]` from a css-tree Selector node.
 * Properly handles `:not(...)`, `:is(...)`, and `:where(...)` argument specificity.
 */
function selectorSpecificity(node) {
  let a = 0;
  let b = 0;
  let c = 0;

  function addMaxFromSelectorList(listNode) {
    let best = [0, 0, 0];
    if (!listNode || !listNode.children) return best;
    listNode.children.forEach((item) => {
      const sp = selectorSpecificity(item);
      if (compareSpecificity(sp, best) > 0) best = sp;
    });
    return best;
  }

  function visit(n) {
    if (!n) return;
    if (n.type === 'IdSelector') {
      a += 1;
      return;
    }
    if (n.type === 'ClassSelector' || n.type === 'AttributeSelector') {
      b += 1;
      return;
    }
    if (n.type === 'TypeSelector') {
      if (n.name !== '*') c += 1;
      return;
    }
    if (n.type === 'PseudoElementSelector') {
      c += 1;
      return;
    }
    if (n.type === 'PseudoClassSelector') {
      const name = n.name.toLowerCase();
      if (name === 'where') return;
      if (name === 'is' || name === 'not' || name === 'has') {
        const inner = n.children?.first;
        if (inner && inner.type === 'SelectorList') {
          const [ia, ib, ic] = addMaxFromSelectorList(inner);
          a += ia;
          b += ib;
          c += ic;
        }
        return;
      }
      b += 1;
      return;
    }
    if (n.children) {
      n.children.forEach(visit);
    }
  }

  visit(node);
  return [a, b, c];
}

export function compareSpecificity(left, right) {
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

export function parseStylesheetRules(cssText) {
  const ast = parse(cssText, {
    parseCustomProperty: true,
    positions: true,
    onParseError(err) {
      throw err;
    },
  });
  const rules = [];
  const allDeclarations = [];
  let order = 0;

  function visitBlock(children, atRules) {
    children.forEach((node) => {
      if (node.type === 'Atrule') {
        const prelude = node.prelude ? generate(node.prelude).trim() : '';
        const header = `@${node.name}${prelude ? ` ${prelude}` : ''}`;
        if (node.block?.children) {
          visitBlock(node.block.children, [...atRules, header]);
        }
        return;
      }
      if (node.type !== 'Rule' || !node.prelude || node.prelude.type !== 'SelectorList') return;
      const decls = new Map();
      node.block.children.forEach((child) => {
        if (child.type === 'Declaration') {
          const prop = child.property.toLowerCase();
          const val = generate(child.value).trim();
          decls.set(prop, val);
          allDeclarations.push({ prop, val, atRules, offset: child.loc.start.offset });
        }
      });
      const selectors = [];
      node.prelude.children.forEach((sel) => {
        selectors.push({
          node: sel,
          text: generate(sel).replace(/\s+/g, ' ').trim(),
          specificity: selectorSpecificity(sel),
        });
      });
      rules.push({ selectors, decls, atRules, order });
      order += 1;
    });
  }

  visitBlock(ast.children, []);

  // Belt-and-suspenders full AST walk to catch any declaration nested in unexpected nodes
  walk(ast, (node) => {
    if (node.type === 'Declaration') {
      const val = generate(node.value).trim();
      if (/color-mix\s*\(/i.test(val)) {
        allDeclarations.push({
          prop: node.property.toLowerCase(),
          val,
          atRules: ['<walk>'],
          offset: node.loc.start.offset,
        });
      }
    }
  });

  return { rules, allDeclarations };
}

export function splitSelectorChain(selNode) {
  const segments = [[]];
  const combinators = [];
  selNode.children.forEach((child) => {
    if (child.type === 'Combinator') {
      combinators.push(child.name.trim() || ' ');
      segments.push([]);
    } else if (child.type === 'WhiteSpace') {
      if (segments[segments.length - 1].length > 0) {
        combinators.push(' ');
        segments.push([]);
      }
    } else {
      segments[segments.length - 1].push(child);
    }
  });
  return { segments, combinators };
}

function compoundMatchesNode(simpleNodes, elSpec, isTarget) {
  const classes = elSpec.classes ?? [];
  const attrs = elSpec.attrs ?? {};
  for (const n of simpleNodes) {
    if (n.type === 'TypeSelector') {
      if (n.name !== '*' && n.name.toLowerCase() !== (elSpec.tag ?? '').toLowerCase()) return false;
      continue;
    }
    if (n.type === 'ClassSelector') {
      if (!classes.includes(n.name)) return false;
      continue;
    }
    if (n.type === 'IdSelector') {
      if (elSpec.id !== n.name) return false;
      continue;
    }
    if (n.type === 'AttributeSelector') {
      const attrName = n.name.name.toLowerCase();
      if (!(attrName in attrs)) return false;
      if (n.matcher) {
        if (n.matcher !== '=') return false;
        const expected =
          n.value?.type === 'String'
            ? n.value.value
            : n.value?.type === 'Identifier'
              ? n.value.name
              : null;
        if (attrs[attrName] !== expected) return false;
      }
      continue;
    }
    if (n.type === 'PseudoElementSelector') {
      return false;
    }
    if (n.type === 'PseudoClassSelector') {
      const name = n.name.toLowerCase();
      if (name === 'hover' || name === 'active' || name === 'focus-visible') {
        if (!isTarget || elSpec.pseudo !== name) return false;
        continue;
      }
      if (name === 'disabled') {
        if (!elSpec.disabled) return false;
        continue;
      }
      if (name === 'not') {
        const list = n.children?.first;
        if (!list || list.type !== 'SelectorList') return false;
        let matchedInner = false;
        list.children.forEach((innerSel) => {
          const { segments } = splitSelectorChain(innerSel);
          if (segments.length === 1 && compoundMatchesNode(segments[0], elSpec, isTarget)) {
            matchedInner = true;
          }
        });
        if (matchedInner) return false;
        continue;
      }
      if (name === 'is' || name === 'where') {
        const list = n.children?.first;
        if (!list || list.type !== 'SelectorList') return false;
        let matchedInner = false;
        list.children.forEach((innerSel) => {
          const { segments } = splitSelectorChain(innerSel);
          if (segments.length === 1 && compoundMatchesNode(segments[0], elSpec, isTarget)) {
            matchedInner = true;
          }
        });
        if (!matchedInner) return false;
        continue;
      }
      return false;
    }
    return false;
  }
  return true;
}

function selectorMatchesSpec(selNode, targetSpec) {
  const { segments, combinators } = splitSelectorChain(selNode);
  if (segments.some((seg) => seg.length === 0)) return false;
  if (combinators.some((c) => c !== ' ' && c !== '>')) return false;

  const lastIdx = segments.length - 1;
  if (!compoundMatchesNode(segments[lastIdx], targetSpec, true)) return false;
  if (lastIdx === 0) return true;

  const ancestors = targetSpec.ancestors ?? [];

  function matchLeft(segIdx, ancIdx) {
    if (segIdx < 0) return true;
    if (ancIdx < 0) return false;
    const comb = combinators[segIdx];
    if (comb === '>') {
      if (!compoundMatchesNode(segments[segIdx], ancestors[ancIdx], false)) return false;
      return matchLeft(segIdx - 1, ancIdx - 1);
    }
    for (let i = ancIdx; i >= 0; i -= 1) {
      if (
        compoundMatchesNode(segments[segIdx], ancestors[i], false) &&
        matchLeft(segIdx - 1, i - 1)
      ) {
        return true;
      }
    }
    return false;
  }

  return matchLeft(lastIdx - 1, ancestors.length - 1);
}

export function resolveCascade(rules, targetSpec, props) {
  const propList = Array.isArray(props) ? props : [props];
  let best = null;
  for (const rule of rules) {
    if (rule.atRules.length > 0) continue;
    let val = null;
    for (const p of propList) {
      if (rule.decls.has(p)) val = rule.decls.get(p);
    }
    if (val === null) continue;
    for (const sel of rule.selectors) {
      if (!selectorMatchesSpec(sel.node, targetSpec)) continue;
      if (
        !best ||
        compareSpecificity(sel.specificity, best.specificity) > 0 ||
        (compareSpecificity(sel.specificity, best.specificity) === 0 && rule.order >= best.order)
      ) {
        best = {
          value: val,
          specificity: sel.specificity,
          order: rule.order,
          selector: sel.text,
          node: sel.node,
        };
      }
    }
  }
  return best;
}
