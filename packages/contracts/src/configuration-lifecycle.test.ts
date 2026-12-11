import { describe, expect, it } from "vitest";
import { parseConfigurationLifecycleReply } from "./configuration-lifecycle";
const now="2026-11-10T00:00:00.000Z",scope={tenantId:"tenant-a",workspaceId:"workspace-a",principalId:"actor-a"};
const version={id:"cfg-a",tenantId:scope.tenantId,workspaceId:scope.workspaceId,version:1,status:"draft",payload:{workspace:{name:"Fixture"}},payloadHash:"a".repeat(64),validation:null,observation:null,createdBy:scope.principalId,createdAt:now,validatedAt:null,activatedAt:null,supersededAt:null,rollbackOf:null};
const envelope=(data:unknown)=>({format:"configuration-lifecycle.v1",scope,asOf:now,data});
describe("configuration owner evidence boundary",()=>{
  it("accepts scoped version evidence without arbitrary settings and rejects scope drift",()=>{
    expect(parseConfigurationLifecycleReply(envelope({version}),scope,"version")).not.toBeNull();
    expect(parseConfigurationLifecycleReply(envelope({version}),{...scope,workspaceId:"other"},"version")).toBeNull();
    expect(parseConfigurationLifecycleReply(envelope({version:{...version,payload:{workspace:{name:"A"},credentials:{key:"fixture"}}}}),scope,"version")).toBeNull();
  });
  it("rejects fabricated apply acknowledgements and mismatched independent observation",()=>{
    expect(parseConfigurationLifecycleReply(envelope({version,applied:true,detail:"done"}),scope,"apply")).toBeNull();
    const observation={state:"verified",detail:"independent fixture read",source:"tenants.workspace",observedAt:now};
    expect(parseConfigurationLifecycleReply(envelope({version:{...version,status:"active"},observation}),scope,"observe")).toBeNull();
    expect(parseConfigurationLifecycleReply(envelope({version:{...version,status:"observed",observation},observation}),scope,"observe")).not.toBeNull();
  });
  it("rejects duplicate history or an active version that disagrees with the head",()=>{
    expect(parseConfigurationLifecycleReply(envelope({versions:[version,version],activeVersionId:null,truncated:false}),scope,"versions")).toBeNull();
    expect(parseConfigurationLifecycleReply(envelope({versions:[{...version,status:"active"}],activeVersionId:"other",truncated:false}),scope,"versions")).toBeNull();
  });
});
