// Reference DID URL dereferencing client, following section 5 of the DID
// Resolution spec. Its job is to check the test vectors, not to be a
// production client.

// did-url ABNF from DID Core, as a regex
const PCT = '%[0-9A-Fa-f]{2}';
const IDCHAR = `(?:[A-Za-z0-9._-]|${PCT})`;
const PCHAR = `(?:[A-Za-z0-9\\-._~!$&'()*+,;=:@]|${PCT})`;
const DID_URL = new RegExp(
  `^(did:([a-z0-9]+):(?:${IDCHAR}*:)*${IDCHAR}+)` + // did, method
  `((?:/${PCHAR}*)*)` + // path-abempty
  `(?:\\?((?:${PCHAR}|[/?])*))?` + // query
  `(?:#((?:${PCHAR}|[/?])*))?$`); // fragment

// Service and secondary types this client knows to define their own handling
// strategy. A type listed here with no registered handler raises
// HANDLER_NOT_FOUND
const TYPES_WITH_STRATEGY = ['DIDCommMessaging', 'LinkedResource'];

class DereferencingError extends Error {}

/**
 * Dereferences a DID URL.
 *
 * @param {string} didUrl - The DID URL to dereference.
 * @param {object} options - Options.
 * @param {object} options.resolvers - Map of DID method name to an async
 *   function that takes a DID and resolution options and returns a DID
 *   resolution result.
 * @param {object} [options.handlers] - Map of strategy name to an async
 *   function that takes the selected object and the DID URL and returns
 *   content.
 * @param {object} [options.strategies] - Strategies defined for the Document
 *   Properties, Method-Specific, Query Parameters and Metadata Steps, in the
 *   form of fixtures/test-strategies.json.
 * @param {Array<string>} [options.promote] - Query parameters to pass to the
 *   resolver as resolution options (section 5.1.1).
 * @param {boolean} [options.relativeRef] - Whether to apply relativeRef.
 * @returns {Promise<object>} Either {content, resourceUrl?, errors} or
 *   {error}.
 */
export async function dereference(didUrl, {
  resolvers, handlers = {}, strategies = {}, promote = [], relativeRef = false
}) {
  try {
    return await run(
      didUrl, {resolvers, handlers, strategies, promote, relativeRef});
  } catch(e) {
    if(e instanceof DereferencingError) {
      return {error: e.message};
    }
    throw e;
  }
}

async function run(
  didUrl, {resolvers, handlers, strategies, promote, relativeRef}) {
  // 5.1.1 Prepare for Resolution
  const parsed = DID_URL.exec(didUrl);
  if(!parsed) {
    throw new DereferencingError('INVALID_DID_URL');
  }
  const [, did, method, path, query = '', fragment] = parsed;
  const resolve = resolvers[method];
  if(!resolve) {
    throw new DereferencingError('DEREFERENCING_ERROR_FAILED');
  }
  // Only the query parameters the caller chose are promoted to resolution
  // options
  const params = new URLSearchParams(query);
  const resolutionOptions = Object.fromEntries(promote
    .filter(name => params.has(name))
    .map(name => [name, params.get(name)]));

  // 5.1.2 Resolve the DID
  const resolutionResult = await resolve(did, resolutionOptions);
  if(resolutionResult.didResolutionMetadata.error) {
    throw new DereferencingError('DEREFERENCING_ERROR_RESOLUTION_ERROR');
  }
  const {didDocument} = resolutionResult;

  // 5.1.3 Determine Handling Strategy
  const errors = [];
  const strategy = determineStrategy(
    {did, path, params, resolutionResult, strategies, errors});

  // 5.1.4 Invoke the Handler
  if(strategy.name === 'defaultServiceHandler') {
    const ref = relativeRef ? params.get('relativeRef') : null;
    return {...await defaultServiceHandler(strategy.object, path, ref), errors};
  }
  if(strategy.name !== 'returnDidDocument') {
    const handler = handlers[strategy.name];
    if(!handler) {
      throw new DereferencingError('DEREFERENCING_ERROR_HANDLER_NOT_FOUND');
    }
    return {content: await handler(strategy.object, didUrl), errors};
  }

  // 5.1.5 Use the Handler Result. A fragment in a DID document identifies the
  // object whose id matches it: application/did (DID 1.1 Appendix E.1) refers
  // to Fragment Resolution in Controlled Identifiers 1.0. When the document
  // came back because of an error in 5.1.3, the fragment is not applied: that
  // case is still open (w3c/did-resolution#424)
  if(fragment !== undefined && errors.length === 0) {
    const object = fragmentResolution(didDocument, fragment);
    if(!object) {
      throw new DereferencingError('DEREFERENCING_ERROR_FAILED');
    }
    return {content: object, errors};
  }
  return {content: didDocument, errors};
}

function determineStrategy(
  {did, path, params, resolutionResult, strategies, errors}) {
  const {didDocument, didDocumentMetadata = {}} = resolutionResult;
  const returnDidDocument = {name: 'returnDidDocument'};

  // Services Step
  const serviceParams = params.getAll('service');
  if(serviceParams.length > 1) {
    errors.push('DEREFERENCING_ERROR_MULTIPLE_SERVICE_PARAMETERS');
    return returnDidDocument;
  }
  if(serviceParams.length === 1) {
    const services = selectService(serviceParams[0], didDocument);
    if(services.length !== 1) {
      errors.push(services.length ?
        'DEREFERENCING_ERROR_MULTIPLE_MATCHING_SERVICES' :
        'DEREFERENCING_ERROR_SERVICE_NOT_FOUND');
      return returnDidDocument;
    }
    const [service] = services;
    const strategy = strategyForType(types(service)) ??
      {name: 'defaultServiceHandler'};
    return {...strategy, object: service};
  }

  // PathHandlers Step
  if(path) {
    const matches = matchPathHandlers(path, didDocument);
    if(matches.length > 1) {
      errors.push('DEREFERENCING_ERROR_MULTIPLE_MATCHING_PATH_HANDLERS');
      return returnDidDocument;
    }
    if(matches.length === 1) {
      const [object] = matches;
      const secondary = types(object).filter(t => t !== 'PathHandler');
      const strategy = strategyForType(secondary);
      if(strategy) {
        return {...strategy, object};
      }
      // Section 5.3: a service whose type has no handler of its own, or
      // whose only type is PathHandler, uses the Default Service Handler
      if(didDocument.service?.includes(object)) {
        return {name: 'defaultServiceHandler', object};
      }
      errors.push('DEREFERENCING_ERROR_PATH_HANDLER_HANDLER_NOT_DEFINED');
      return returnDidDocument;
    }
  }

  // Document Properties, Method-Specific, Query Parameters and Metadata
  // Steps: no specification defines a strategy for these yet, so the suite
  // defines test-only ones (fixtures/test-strategies.json)
  const {
    documentProperties = {}, methods = {}, queryParameters = {},
    didDocumentMetadata: metadataProperties = {}
  } = strategies;

  // Document Properties Step
  const properties = Object.keys(documentProperties)
    .filter(name => Object.hasOwn(didDocument, name));
  if(properties.length > 1) {
    errors.push('DEREFERENCING_ERROR_MULTIPLE_DOCUMENT_PROPERTIES');
    return returnDidDocument;
  }
  if(properties.length === 1) {
    const [name] = properties;
    return {name: documentProperties[name], object: didDocument[name]};
  }

  // Method-Specific Step
  if(Object.hasOwn(methods, did)) {
    return {name: methods[did]};
  }

  // Query Parameters Step
  const queryNames = Object.keys(queryParameters)
    .filter(name => params.has(name));
  if(queryNames.length > 1) {
    errors.push('DEREFERENCING_ERROR_MULTIPLE_QUERY_PARAMETERS');
    return returnDidDocument;
  }
  if(queryNames.length === 1) {
    return {name: queryParameters[queryNames[0]]};
  }

  // Metadata Step
  const metadata = Object.keys(metadataProperties)
    .filter(name => Object.hasOwn(didDocumentMetadata, name));
  if(metadata.length > 1) {
    errors.push('DEREFERENCING_ERROR_MULTIPLE_METADATA_PROPERTIES');
    return returnDidDocument;
  }
  if(metadata.length === 1) {
    return {name: metadataProperties[metadata[0]]};
  }

  // Default DID Document Step
  return returnDidDocument;
}

function types(object) {
  return [object.type].flat();
}

function strategyForType(typeList) {
  const name = typeList.find(t => TYPES_WITH_STRATEGY.includes(t));
  return name && {name};
}

// 5.2 Service Selection Algorithm: the services whose id, absolute or
// relative, has a fragment (without the leading #) equal to the value
function selectService(serviceParam, didDocument) {
  return (didDocument.service ?? []).filter(({id}) =>
    typeof id === 'string' && id.includes('#') &&
    id.slice(id.indexOf('#') + 1) === serviceParam);
}

// 5.4 PathHandler Path Matching Algorithm, over every array of objects in the
// DID document
function matchPathHandlers(path, didDocument) {
  const handlers = Object.values(didDocument)
    .filter(Array.isArray).flat()
    .filter(o => o?.type && types(o).includes('PathHandler') &&
      typeof o.path === 'string' && path.startsWith(o.path));
  const longest = Math.max(...handlers.map(o => o.path.length));
  return handlers.filter(o => o.path.length === longest);
}

// Controlled Identifiers 1.0, 3.4 Fragment Resolution: the first map, in
// document order, whose id is the fragment, relative or absolute
function fragmentResolution(didDocument, fragment) {
  const ids = [`#${fragment}`, `${didDocument.id}#${fragment}`];
  const visit = value => {
    if(Array.isArray(value)) {
      for(const item of value) {
        const found = visit(item);
        if(found) {
          return found;
        }
      }
      return undefined;
    }
    if(value === null || typeof value !== 'object') {
      return undefined;
    }
    if(ids.includes(value.id)) {
      return value;
    }
    return visit(Object.values(value));
  };
  return visit(didDocument);
}

// 5.3 Default Service Handler
async function defaultServiceHandler(service, path, relativeRef) {
  // A service with no path property is treated as having the path "/" (5.3)
  const servicePath = service.path ?? '/';
  if(path && !path.startsWith(servicePath)) {
    throw new DereferencingError('DEREFERENCING_ERROR_SERVICE_PATH_MISMATCH');
  }
  const pathExtension = path.slice(servicePath.length);

  // Start at a random endpoint and try each one until one succeeds. Only URL
  // strings can be dereferenced; the spec does not cover map endpoints
  const endpoints = [service.serviceEndpoint].flat()
    .filter(e => typeof e === 'string' && URL.canParse(e));
  const start = Math.floor(Math.random() * endpoints.length);
  for(let i = 0; i < endpoints.length; i++) {
    const endpoint = new URL(endpoints[(start + i) % endpoints.length]);
    // Setting pathname removes dot segments, including %2E forms
    let resourceUrl = new URL(endpoint);
    resourceUrl.pathname = endpoint.pathname + pathExtension;
    if(!resourceUrl.pathname.startsWith(endpoint.pathname)) {
      throw new DereferencingError(
        'DEREFERENCING_ERROR_PATH_NORMALIZATION_ERROR');
    }
    // relativeRef is resolved against the resource URL (5.3), which is the
    // service endpoint URL when the DID URL has no path, and the result has to
    // stay inside the endpoint path too
    if(relativeRef !== null) {
      resourceUrl = new URL(relativeRef, resourceUrl);
      if(!resourceUrl.pathname.startsWith(endpoint.pathname)) {
        throw new DereferencingError(
          'DEREFERENCING_ERROR_PATH_NORMALIZATION_ERROR');
      }
    }
    const response = await fetch(resourceUrl);
    if(response.ok) {
      const isJson = response.headers.get('content-type')?.includes('json');
      const content = isJson ? await response.json() : await response.text();
      return {content, resourceUrl: resourceUrl.href};
    }
  }
  throw new DereferencingError(
    'DEREFERENCING_ERROR_NO_SERVICE_ENDPOINTS_SUCCEED');
}
