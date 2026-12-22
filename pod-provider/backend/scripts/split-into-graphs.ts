/**
 * Store each resource of a Pod in its own named graph, from a N-Quads dump of the dataset (Fuseki backup).
 * The triples of the default graph go to the graph of their subject (without fragment), and the blank nodes to
 * the graph of the resources that reference them. The embedded objects stored with as:current or urn:tmp:pseudoId
 * get back their IRI, the Tombstones are removed. The WebACL graph is kept as it is.
 *
 * Usage: node scripts/split-into-graphs.ts --base-url https://armoise.co/ --out <dir> <dump.nq.gz>...
 * Files named settings_*.nq.gz are copied without changes. A JSON report is written next to each output file.
 * To use several cores: ls dumps/*.nq.gz | xargs -P 8 -n 20 node scripts/split-into-graphs.ts --base-url ... --out ...
 */
import { createReadStream, createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, createGzip } from 'node:zlib';
import { once } from 'node:events';
import { parseArgs } from 'node:util';

const WEBACL_GRAPH = '<http://semapps.org/webacl>';
const RDF_TYPE = '<http://www.w3.org/1999/02/22-rdf-syntax-ns#type>';
const TOMBSTONE = '<https://www.w3.org/ns/activitystreams#Tombstone>';
const AS_CURRENT = '<https://www.w3.org/ns/activitystreams#current>';
const PSEUDO_ID = '<urn:tmp:pseudoId>';
const LDP_CONTAINS = '<http://www.w3.org/ns/ldp#contains>';
const ACL_ACCESS_TO = '<http://www.w3.org/ns/auth/acl#accessTo>';
const ACL_DEFAULT = '<http://www.w3.org/ns/auth/acl#default>';

const LINE = /^(<[^>]*>|_:\S+) (<[^>]*>) (<[^>]*>|_:\S+|"(?:[^"\\]|\\.)*"(?:@[a-zA-Z0-9-]+|\^\^<[^>]*>)?)(?: (<[^>]*>))? \.$/;

type Quad = [s: string, p: string, o: string, g: string | undefined];

const isBlank = (term: string) => term.startsWith('_:');
const isIri = (term: string) => term.startsWith('<');
const graphOf = (iri: string) => iri.split('#')[0].replace(/>?$/, '>');

const literalToIri = (literal: string) => {
  const value = JSON.parse(literal.replace(/(@[a-zA-Z0-9-]+|\^\^<[^>]*>)$/, ''));
  return /^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]*$/i.test(value) ? `<${value}>` : undefined;
};

const readQuads = async (file: string) => {
  const input = createReadStream(file);
  const lines = createInterface({ input: file.endsWith('.gz') ? input.pipe(createGunzip()) : input, crlfDelay: Infinity });
  const quads: Quad[] = [];
  const unparsed: string[] = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    const match = LINE.exec(line.trim());
    if (match) quads.push([match[1], match[2], match[3], match[4]]);
    else unparsed.push(line);
  }
  return { quads, unparsed };
};

const writeLines = async (file: string, lines: Iterable<string>) => {
  const gzip = createGzip();
  const output = gzip.pipe(createWriteStream(file));
  for (const line of lines) {
    if (!gzip.write(`${line}\n`)) await once(gzip, 'drain');
  }
  gzip.end();
  await once(output, 'finish');
};

const splitDataset = (quads: Quad[], podUri: string) => {
  const report = {
    triples: 0,
    graphs: 0,
    webaclTriples: 0,
    droppedGraphs: {} as Record<string, number>,
    tombstones: 0,
    current: 0,
    pseudoIds: 0,
    invalidPseudoIds: 0,
    orphanBlankNodes: 0,
    sharedBlankNodes: 0,
    nonHttpSubjects: [] as string[],
    uncontainedLocalGraphs: [] as string[],
    remoteGraphs: 0
  };

  const defaultQuads: Quad[] = [];
  const webaclQuads: Quad[] = [];
  for (const quad of quads) {
    const g = quad[3];
    if (!g) defaultQuads.push(quad);
    else if (g === WEBACL_GRAPH) webaclQuads.push(quad);
    else report.droppedGraphs[g] = (report.droppedGraphs[g] || 0) + 1;
  }

  // Tombstones are not readable anymore (they have no data registration)
  const tombstones = new Set(defaultQuads.filter(([, p, o]) => p === RDF_TYPE && o === TOMBSTONE).map(([s]) => s));
  report.tombstones = tombstones.size;

  // Embedded objects stored as blank nodes, which get back their IRI
  const substitutes = new Map<string, string>();
  for (const [s, p, o] of defaultQuads) {
    if (!isBlank(s)) continue;
    if (p === AS_CURRENT && isIri(o)) {
      substitutes.set(s, o);
      report.current++;
    } else if (p === PSEUDO_ID) {
      const iri = literalToIri(o);
      if (iri) {
        substitutes.set(s, iri);
        report.pseudoIds++;
      } else {
        report.invalidPseudoIds++;
      }
    }
  }

  // The graphs of the resources which reference each blank node, directly or through other blank nodes
  const blankChildren = new Map<string, string[]>();
  const roots = new Map<string, Set<string>>();
  const queue: [string, string][] = [];
  for (const [s, , o] of defaultQuads) {
    if (!isBlank(o) || tombstones.has(s)) continue;
    if (isBlank(s)) {
      if (!blankChildren.has(s)) blankChildren.set(s, []);
      blankChildren.get(s)!.push(o);
    } else {
      queue.push([o, graphOf(s)]);
    }
  }
  while (queue.length > 0) {
    const [blank, graph] = queue.pop()!;
    if (!roots.has(blank)) roots.set(blank, new Set());
    if (roots.get(blank)!.has(graph)) continue;
    roots.get(blank)!.add(graph);
    for (const child of blankChildren.get(blank) || []) queue.push([child, graph]);
  }

  const graphIndexes = new Map<string, number>();
  const blankIn = (blank: string, graph: string) => {
    const substitute = substitutes.get(blank);
    if (substitute) return substitute;
    if (roots.get(blank)!.size === 1) return blank;
    if (!graphIndexes.has(graph)) graphIndexes.set(graph, graphIndexes.size);
    return `${blank}g${graphIndexes.get(graph)}`;
  };

  const output: string[] = [];
  const graphs = new Set<string>();
  const containedResources = new Set<string>();
  const nonHttpSubjects = new Set<string>();
  const orphans = new Set<string>();

  const emit = (s: string, p: string, o: string, graph: string) => {
    if (isBlank(o)) {
      if (!roots.get(o)?.has(graph)) return;
      o = blankIn(o, graph);
    }
    output.push(`${s} ${p} ${o} ${graph} .`);
    graphs.add(graph);
  };

  for (const [s, p, o] of defaultQuads) {
    if (tombstones.has(s)) continue;
    if (p === LDP_CONTAINS && tombstones.has(o)) continue;
    if (isBlank(s)) {
      if ((p === AS_CURRENT || p === PSEUDO_ID) && substitutes.has(s)) continue;
      const blankRoots = roots.get(s);
      if (!blankRoots) {
        orphans.add(s);
        continue;
      }
      for (const graph of blankRoots) emit(blankIn(s, graph), p, o, graph);
    } else {
      if (!s.startsWith('<http')) nonHttpSubjects.add(s);
      if (p === LDP_CONTAINS) containedResources.add(o);
      emit(s, p, o, graphOf(s));
    }
  }

  // WebACL rules of the Tombstones
  const tombstoneRules = new Set<string>();
  const otherTargets = new Set<string>();
  for (const [s, p, o] of webaclQuads) {
    if (p !== ACL_ACCESS_TO && p !== ACL_DEFAULT) continue;
    if (tombstones.has(o)) tombstoneRules.add(s);
    else otherTargets.add(s);
  }
  for (const [s, p, o, g] of webaclQuads) {
    if (tombstoneRules.has(s) && !otherTargets.has(s)) continue;
    output.push(`${s} ${p} ${o} ${g} .`);
    report.webaclTriples++;
  }

  const podPrefix = podUri.replace(/>$/, '/');
  for (const graph of graphs) {
    if (graph === podUri || graph.startsWith(podPrefix)) {
      if (!containedResources.has(graph) && graph !== podUri) report.uncontainedLocalGraphs.push(graph);
    } else {
      report.remoteGraphs++;
    }
  }

  report.triples = output.length;
  report.graphs = graphs.size;
  report.orphanBlankNodes = orphans.size;
  report.sharedBlankNodes = [...roots.values()].filter(r => r.size > 1).length;
  report.nonHttpSubjects = [...nonHttpSubjects];
  return { output, report };
};

const { values, positionals } = parseArgs({
  options: { 'base-url': { type: 'string' }, out: { type: 'string' } },
  allowPositionals: true
});
if (!values['base-url'] || !values.out || positionals.length === 0) {
  console.error('Usage: node scripts/split-into-graphs.ts --base-url <url> --out <dir> <dump.nq.gz>...');
  process.exit(1);
}
const baseUrl = values['base-url'].replace(/\/?$/, '/');
mkdirSync(values.out, { recursive: true });

const start = Date.now();
for (const file of positionals) {
  const fileStart = Date.now();
  const dataset = basename(file).replace(/_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.nq(\.gz)?$/, '');
  const { quads, unparsed } = await readQuads(file);
  let output: string[];
  let report: Record<string, any>;
  if (dataset === 'settings' || dataset.startsWith('settings')) {
    output = quads.map(([s, p, o, g]) => (g ? `${s} ${p} ${o} ${g} .` : `${s} ${p} ${o} .`));
    report = { triples: output.length };
  } else {
    const result = splitDataset(quads, `<${baseUrl}${dataset}>`);
    output = result.output;
    report = { inputTriples: quads.length, ...result.report };
  }
  if (unparsed.length > 0) report.unparsed = unparsed.slice(0, 10);
  await writeLines(join(values.out, `${dataset}.nq.gz`), output);
  report.ms = Date.now() - fileStart;
  writeFileSync(join(values.out, `${dataset}.report.json`), JSON.stringify(report, null, 2));
}
console.log(`${positionals.length} datasets in ${Math.round((Date.now() - start) / 1000)}s`);
