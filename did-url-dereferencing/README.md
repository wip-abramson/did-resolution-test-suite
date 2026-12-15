# DID URL Dereferencing Test Suite

Tests DID URL dereferencing *clients* against
[section 5](https://w3c.github.io/did-resolution/#dereferencing) of the DID
Resolution specification.

Dereferencing happens after resolution, on the resolution result. So instead of
testing against live DIDs, every implementation is given the same fixed DID
resolution result and asked to dereference the same set of DID URLs. Results
are self-reported.

## Layout

| Path | Contents |
|---|---|
| `fixtures/did-resolution-result.json` | The resolution result for `did:test:deref` |
| `fixtures/did-resolution-results.json` | The resolution results for the other `did:test` DIDs the cases use, by DID |
| `fixtures/did-resolution-result-not-found.json` | The result for any other `did:test` DID |
| `fixtures/test-strategies.json` | Test-only strategies for the Document Properties, Method-Specific, Query Parameters and Metadata Steps |
| `fixtures/did-urls.json` | The DID URLs to dereference, with the expected result of each |
| `fixtures/resources/` | The files the service endpoints point at, published to GitHub Pages |
| `implementations/` | One self-reported results file per implementation |
| `reference-client/` | A reference client and the harness that produces its results file |
| `tests/` | Checks every results file and builds the interop report |

## Submitting results

1. **Configure a resolver for the `did:test` method** that returns
   `did-resolution-result.json` for `did:test:deref`, the `result` listed for a
   DID in `did-resolution-results.json`, and
   `did-resolution-result-not-found.json` for any other DID. When an entry has
   `byResolutionOptions` and the resolution options equal one of its
   `resolutionOptions`, return that entry's `result` instead. Conforming clients
   are required to let users choose the resolver for a DID method (section
   5.1.1).
2. **Register handlers** for the `DIDCommMessaging` and `LinkedResource` types
   that return `{"handler": "<type>", "id": "<id of the object passed in>"}`.
   If your client cannot register handlers, it should return
   `DEREFERENCING_ERROR_HANDLER_NOT_FOUND` for those cases, which is accepted.
3. **Register the test strategies** in `fixtures/test-strategies.json`. The
   spec defines no strategy for the Document Properties, Method-Specific,
   Query Parameters or Metadata Steps, so these are defined here, for testing
   only:
   - `documentProperties`: a DID document property, present in the DID
     document, that defines the strategy named; its handler is given the
     property's value.
   - `methods`: the strategy the Method-Specific Step selects for that DID.
   - `queryParameters`: a query parameter, present in the DID URL, that
     requires the strategy named.
   - `didDocumentMetadata`: a DID document metadata property, present in the
     resolution result, that defines the strategy named.

   Each handler returns `{"handler": "<strategy>"}`, plus `"id"` with the
   object's `id` when it was given an object. A client that cannot register
   these strategies fails the seven cases that use them: they test the steps
   that select them.
4. **Apply each case's `configuration`**, if it has one. These are choices the
   spec leaves to the client:
   - `promote`: the query parameters to pass to the resolver as resolution
     options (section 5.1.1). Promote nothing otherwise.
   - `relativeRef`: `true` to apply the `relativeRef` parameter.
   - `omitHandlers`: handlers from steps 2 and 3 to leave unregistered for this
     case.

   The spec makes `relativeRef` and promotion optional. A client that does not
   support one of them cannot apply that configuration, and fails the cases
   that set it.
5. **Dereference every `didUrl`** in `fixtures/did-urls.json` and record each
   result, keyed by the case `id`, in one of two shapes:
   - Success: `{"content": ..., "resourceUrl": "...", "errors": [...]}`
     - `content` is the DID document (or the part of it a fragment
       identifies, if the client applies the fragment), or the response body
       when a service endpoint was fetched: parsed if the response is JSON,
       otherwise text. For a handler registered in step 2 or 3, it is what the
       handler returned.
     - `resourceUrl` is the URL the Default Service Handler fetched. Leave it
       out for other handlers.
     - `errors` lists errors raised while processing continued, such as
       `DEREFERENCING_ERROR_SERVICE_NOT_FOUND`. Use `[]` if there were none.
   - Failure that ended processing: `{"error": "<name>"}`
   - Errors use the names from section 5.6, or `INVALID_DID_URL`. The spec does
     not define URLs for dereferencing errors yet.
6. **Write a results file** to `implementations/<your-implementation>.json`:
   ```json
   {
     "name": "Your Implementation",
     "implementationVersion": "1.2.3",
     "vectorsVersion": "0.2.0",
     "date": "2026-10-26T00:00:00Z",
     "harness": "https://link/to/the/script/that/produced/this/file",
     "results": {"bare-did": {"content": {...}, "errors": []}}
   }
   ```
   `vectorsVersion` is the `version` from `fixtures/did-urls.json` you ran
   against. Publishing your harness lets others reproduce your results.

`reference-client/run.js` follows these steps for the reference client.

## Running the report

```sh
npm run test:dereferencing
```

This checks every file in `implementations/` and writes the interop report to
`reports/did-url-dereferencing/index.html`.

A case passes when the result matches `expected`. Where `expected` has a
`oneOf`, any of the alternatives passes. Cases marked `open` depend on a
question the spec has not settled yet, and cases with `expected: null` are
reported as skipped. A `note` says what changed in a case since the previous
version of the vectors, and why.
