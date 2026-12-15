// The implementer's side of the test suite: runs every DID URL in
// fixtures/did-urls.json through the reference client and writes a
// self-reported results file to implementations/.
// Usage: node did-url-dereferencing/reference-client/run.js
import {readFileSync, writeFileSync} from 'node:fs';
import {dereference} from './dereference.js';
import {isDeepStrictEqual} from 'node:util';

const fixtures = new URL('../fixtures/', import.meta.url);
const load = name => JSON.parse(readFileSync(new URL(name, fixtures)));
const {version, cases} = load('did-urls.json');
const didResolutionResult = load('did-resolution-result.json');
const notFoundErrorResult = load('did-resolution-result-not-found.json');
const otherResults = load('did-resolution-results.json');
const strategies = load('test-strategies.json');

// The client configuration every implementation is asked to set up
const resolvers = {
  test: async (did, options) => {
    if(did === 'did:test:deref') {
      return didResolutionResult;
    }
    const entry = otherResults[did];
    if(!entry) {
      return notFoundErrorResult;
    }
    const variant = entry.byResolutionOptions?.find(
      ({resolutionOptions}) => isDeepStrictEqual(resolutionOptions, options));
    return (variant ?? entry).result;
  }
};
const echo = name => async object =>
  object?.id === undefined ? {handler: name} : {handler: name, id: object.id};
const handlers = Object.fromEntries(
  ['DIDCommMessaging', 'LinkedResource',
    ...Object.values(strategies).flatMap(Object.values)]
    .map(name => [name, echo(name)]));

const results = {};
for(const {id, didUrl, configuration = {}} of cases) {
  const {omitHandlers = [], promote = [], relativeRef = false} = configuration;
  results[id] = await dereference(didUrl, {
    resolvers,
    handlers: Object.fromEntries(Object.entries(handlers)
      .filter(([name]) => !omitHandlers.includes(name))),
    strategies,
    promote,
    relativeRef
  });
}

const report = {
  name: 'Reference Client',
  implementationVersion: '0.2.0',
  vectorsVersion: version,
  date: new Date().toISOString(),
  harness: 'https://github.com/wip-abramson/did-resolution-test-suite/blob/' +
    'main/did-url-dereferencing/reference-client/run.js',
  results
};
const out = new URL('../implementations/reference-client.json',
  import.meta.url);
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(`Wrote results for ${cases.length} cases to ${out.pathname}`);
