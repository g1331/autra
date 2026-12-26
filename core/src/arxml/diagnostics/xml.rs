use super::*;
pub(super) type N<'a> = Node<'a, 'a>;
pub(super) struct Edit<'a> {
    docs: &'a [Document<'a>],
    pub paths: BTreeMap<String, N<'a>>,
    pub patches: BTreeMap<usize, Vec<Patch>>,
    pub removed: BTreeSet<String>,
}
pub(super) fn name(n: N) -> String {
    child_text(n, "SHORT-NAME").unwrap_or_default()
}
pub(super) fn kind(n: N) -> String {
    definition(n)
        .unwrap_or_default()
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .into()
}
pub(super) fn child<'a>(n: N<'a>, tag: &str) -> Option<N<'a>> {
    n.children().find(|c| c.has_tag_name(tag))
}
fn leaf<'a>(n: N<'a>, key: &str) -> Option<N<'a>> {
    n.children()
        .filter(|c| matches!(c.tag_name().name(), "PARAMETER-VALUES" | "REFERENCE-VALUES"))
        .flat_map(|c| c.children())
        .find(|c| kind(*c) == key)
        .and_then(|p| child(p, "VALUE").or_else(|| child(p, "VALUE-REF")))
}
pub(super) fn value<'a>(n: N<'a>, key: &str) -> Result<&'a str> {
    leaf(n, key)
        .and_then(|c| c.text())
        .map(str::trim)
        .ok_or_else(|| invalid(key))
}
pub(super) fn num(n: N, key: &str) -> Result<u16> {
    parse(value(n, key)?)
}
pub(super) fn parse(v: &str) -> Result<u16> {
    crate::definitions::unsigned_integer(v)
        .and_then(|n| n.try_into().ok())
        .ok_or_else(|| invalid(v))
}
pub(super) fn raw<'a>(n: N<'a>) -> &'a str {
    &n.document().input_text()[n.range()]
}
impl<'a> Edit<'a> {
    pub fn new(docs: &'a [Document<'a>]) -> Self {
        let paths = docs
            .iter()
            .flat_map(|d| d.descendants())
            .filter(|n| child(*n, "SHORT-NAME").is_some())
            .map(|n| (path_of(n), n))
            .collect();
        Self {
            docs,
            paths,
            patches: BTreeMap::new(),
            removed: BTreeSet::new(),
        }
    }
    pub fn get(&self, path: &str) -> Result<N<'a>> {
        self.paths.get(path).copied().ok_or_else(|| invalid(path))
    }
    pub fn check(&self, parent: N, s: &str) -> Result<String> {
        self.check_path(&path_of(parent), s)
    }
    pub fn check_path(&self, parent: &str, s: &str) -> Result<String> {
        if !valid_name(s) {
            return Err(invalid(s));
        }
        let p = format!("{parent}/{s}");
        if self.paths.contains_key(&p) {
            return Err(duplicate(p));
        }
        Ok(p)
    }
    pub fn all(&self, k: &str) -> Vec<N<'a>> {
        self.paths
            .values()
            .copied()
            .filter(|n| kind(*n) == k)
            .collect()
    }
    pub fn one(&self, k: &str) -> Result<N<'a>> {
        match self.all(k).as_slice() {
            [n] => Ok(*n),
            _ => Err(invalid(k)),
        }
    }
    pub fn numbers(&self, k: &str) -> BTreeSet<u16> {
        self.paths
            .values()
            .filter_map(|n| num(*n, k).ok())
            .collect()
    }
    pub fn next(&self, k: &str, min: u16) -> Option<u16> {
        self.numbers(k)
            .last()
            .copied()
            .unwrap_or(min - 1)
            .checked_add(1)
    }
    fn edits(&mut self, n: N) -> Result<&mut Vec<Patch>> {
        let i = self
            .docs
            .iter()
            .position(|d| std::ptr::eq(d, n.document()))
            .ok_or_else(|| invalid("ARXML"))?;
        Ok(self.patches.entry(i).or_default())
    }
    pub fn set(&mut self, n: N, k: &str, v: impl ToString) -> Result<()> {
        patch_text(
            leaf(n, k).ok_or_else(|| invalid(k))?,
            v.to_string(),
            self.edits(n)?,
        )
    }
    pub fn add(&mut self, n: N, tag: &str, s: &str) -> Result<()> {
        if s.is_empty() {
            return Ok(());
        }
        super::super::changes::group_insert(
            n.document().input_text(),
            n.range(),
            tag,
            s,
            self.edits(n)?,
        )
    }
    pub fn remove(&mut self, n: N) -> Result<()> {
        if self.removed.contains(&path_of(n)) {
            return Ok(());
        }
        self.removed.extend(
            n.descendants()
                .filter(|n| child(*n, "SHORT-NAME").is_some())
                .map(path_of),
        );
        crate::arxml::persistence::remove_container(n, self.edits(n)?);
        Ok(())
    }
    pub fn blockers(&self) -> Vec<String> {
        if self.removed.is_empty() {
            return vec![];
        }
        self.docs
            .iter()
            .flat_map(|d| d.descendants())
            .filter(|n| {
                (n.tag_name().name().ends_with("REF") || crate::arxml::is_product_sd_reference(*n))
                    && n.text().is_some_and(|s| self.removed.contains(s.trim()))
            })
            .filter_map(|n| {
                let p = path_of(n);
                (!self.removed.contains(&p))
                    .then(|| format!("{} → {}", p, n.text().unwrap_or_default()))
            })
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }
}
pub(super) fn part(tag: &str, s: &str) -> String {
    if s.is_empty() {
        String::new()
    } else {
        format!("<{tag}>{s}</{tag}>")
    }
}
pub(super) fn config(name: &str, d: &str, params: &str, refs: &str, children: &str) -> String {
    let ty = if d.ends_with("/DemDebounceAlgorithmClass") {
        "CHOICE"
    } else {
        "PARAM-CONF"
    };
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-{ty}-CONTAINER-DEF">/AUTOSAR/EcucDefs/{d}</DEFINITION-REF>{}{}{}</ECUC-CONTAINER-VALUE>"#,
        part("PARAMETER-VALUES", params),
        part("REFERENCE-VALUES", refs),
        part("SUB-CONTAINERS", children)
    )
}
pub(super) fn fields(d: &str, params: &[(&str, &str, &str)]) -> String {
    params.iter().map(|(key, ty, v)| {
        let node = if matches!(*ty, "ENUMERATION" | "STRING") { "TEXTUAL" } else { "NUMERICAL" };
        format!(r#"<ECUC-{node}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{ty}-PARAM-DEF">/AUTOSAR/EcucDefs/{d}/{key}</DEFINITION-REF><VALUE>{v}</VALUE></ECUC-{node}-PARAM-VALUE>"#)
    }).collect()
}
pub(super) fn reference(d: &str, key: &str, path: &str) -> String {
    let ty = if key == "DemMemoryDestinationRef" {
        "CHOICE-"
    } else {
        ""
    };
    let path = crate::dbc::xml_escape(path);
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-{ty}REFERENCE-DEF">/AUTOSAR/EcucDefs/{d}/{key}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{path}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

#[test]
fn remove_all_siblings_preserves_wrapper_comment() {
    let mut xml = concat!(
        "<SUB-CONTAINERS xmlns='http://autosar.org/schema/r4.0'>",
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>A</SHORT-NAME></ECUC-CONTAINER-VALUE>",
        "<!--keep-->",
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>B</SHORT-NAME></ECUC-CONTAINER-VALUE>",
        "</SUB-CONTAINERS>",
    )
    .to_owned();
    let doc = Document::parse(&xml).unwrap();
    let docs = [doc];
    let mut edit = Edit::new(&docs);
    for node in docs[0].root_element().children().filter(Node::is_element) {
        edit.remove(node).unwrap();
    }
    let mut patches = edit.patches;
    crate::arxml::persistence::apply_patches(&mut xml, patches.get_mut(&0).unwrap()).unwrap();
    assert_eq!(xml, "<!--keep-->");
}
