const paragraphs = 'p,div,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,pre';
const highlightName = 'office-word-match';

// Text may be split across hyperlinks and styled runs within one paragraph.
// A cell boundary, line break or inline image always ends the searchable run.
function textRuns(page) {
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const runs = [];
  let run;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.matches(paragraphs + ',br,img,hr')) run = null;
      continue;
    }
    if (!node.length || node.parentElement.closest('table[data-word-sheet]')) continue;
    const block = node.parentElement.closest(paragraphs) || page;
    if (!run || block !== run.block) {
      run = {block, nodes: [], text: ''};
      runs.push(run);
    }
    run.nodes.push({node, offset:run.text.length});
    run.text += node.data;
  }
  return runs;
}

function rangeFor(match) {
  const {nodes, first, last, start, end} = match;
  const a = nodes[first];
  const b = nodes[last];
  if (start > a.node.length || end > b.node.length) return null;
  const range = document.createRange();
  range.setStart(a.node, start);
  range.setEnd(b.node, end);
  return range;
}

export function createWordSearch(page, {changed, readOnly, mayReplace=()=>!readOnly, trackReplacement}) {
  function findMatches(query, {caseSensitive = false} = {}) {
    if (!query) return [];
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(literal, caseSensitive ? 'gu' : 'giu');
    const matches = [];
    for (const {nodes, text} of textRuns(page)) {
      let leaf = 0;
      for (const hit of text.matchAll(pattern)) {
        const endIndex = hit.index + hit[0].length;
        while (leaf + 1 < nodes.length && nodes[leaf+1].offset <= hit.index) leaf++;
        const first = leaf;
        while (leaf + 1 < nodes.length && nodes[leaf+1].offset < endIndex) leaf++;
        matches.push({nodes, first, last:leaf, query, caseSensitive, start:hit.index-nodes[first].offset,
          end:endIndex-nodes[leaf].offset, text:hit[0]});
      }
    }
    return matches;
  }
  function clearMatch() { globalThis.CSS?.highlights?.delete(highlightName); }
  function revealMatch(match) {
    clearMatch();
    if (!match || !page.contains(match.nodes[match.first].node)) return;
    const range = rangeFor(match);
    if (!range) return;
    if (globalThis.CSS?.highlights && typeof Highlight === 'function') {
      CSS.highlights.set(highlightName, new Highlight(range));
    } else {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const scroller = page.closest('.word-scroll');
    if (scroller) {
      const view = scroller.getBoundingClientRect(), rect = range.getBoundingClientRect();
      if (rect.top < view.top || rect.bottom > view.bottom) scroller.scrollTop += rect.top - view.top - view.height / 3;
    }
  }
  function replaceMatches(matches, query, replacement, {caseSensitive = false} = {}) {
    if (!mayReplace() || !query) return 0;
    let count = 0;
    for (const match of [...matches].reverse()) {
      const {nodes, first, last, start, end} = match;
      const a = nodes[first].node, b = nodes[last].node;
      if (!page.contains(a) || !page.contains(b)) continue;
      const original = rangeFor(match)?.toString();
      if (original !== match.text || match.query !== query || match.caseSensitive !== caseSensitive) continue;
      const tracked=trackReplacement?.(rangeFor(match),replacement);
      if(tracked!=null){if(tracked)count++;continue;}
      if (first === last) {
        a.replaceData(start, end - start, replacement);
      } else {
        b.deleteData(0, end);
        for (let i = first + 1; i < last; i++) nodes[i].node.data = '';
        a.replaceData(start, a.length - start, replacement);
      }
      count++;
    }
    if (count) { clearMatch(); changed(); }
    return count;
  }
  return {findMatches, revealMatch, replaceMatches, clearMatch, destroy:clearMatch};
}
