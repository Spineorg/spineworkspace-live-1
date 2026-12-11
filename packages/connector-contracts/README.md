# @spineworkspace/connector-contracts

Connector and marketplace connection contracts for SpineWorkspace.

```bash
npm install @spineworkspace/connector-contracts
```

A connection is described by four independent facts: **connected** (the owning authority confirmed a live
authorization), **executable** (a capability route resolves through it), **ingestible** (its scopes permit requesting
governed ingestion) and **persistent** (landed records were read back). They are not one status ladder, and a
marketplace listing is never a connection. The live marketplace is served by the Gateway at
`GET /api/v1/connectors/catalog`; read it with `@spineworkspace/gateway-sdk`.
