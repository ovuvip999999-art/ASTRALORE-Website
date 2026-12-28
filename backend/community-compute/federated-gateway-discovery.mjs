import { createNadiDirectoryVerifier } from "./federated-directory.mjs";

const MAX_PROBE_CONCURRENCY=8;
const PROBE_TIMEOUT_MS=3_000;

function record(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
function validHealth(result){
  if(!record(result)||result.status!==200||!record(result.body))return false;
  const body=result.body;
  const keys=Object.keys(body).sort().join("|");
  return keys==="capabilities|dispatchEnabled|ok|protocolVersion|ready|service"&&
    body.ok===true&&body.service==="nadi-gateway"&&body.protocolVersion===1&&
    body.ready===true&&body.dispatchEnabled===false&&
    Array.isArray(body.capabilities)&&body.capabilities.length===1&&
    body.capabilities[0]==="synthetic-benchmark";
}
async function mapLimit(items,limit,task){
  const results=new Array(items.length);let next=0;
  const workers=Array.from({length:Math.min(limit,items.length)},async()=>{
    while(true){
      const index=next++;
      if(index>=items.length)return;
      results[index]=await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Discovers only gateways in a verified Ed25519 directory. The injected
 * probeGateway transport must enforce outbound HTTPS egress policy, DNS/IP
 * filtering and redirect rejection for the supplied signed origin.
 *
 * This discovery surface is benchmark-only. It never probes or enables
 * user-inference endpoints.
 */
export function createNadiFederatedGatewayDiscovery({
  trustedKeys,sequenceStore,probeGateway,now=()=>Date.now()
}={}){
  if(typeof probeGateway!=="function")throw new TypeError("A policy-enforcing probeGateway transport is required.");
  const verifier=createNadiDirectoryVerifier({trustedKeys,sequenceStore,now});
  return Object.freeze({
    async refresh(envelope){
      const directory=await verifier.verify(envelope);
      const checked=await mapLimit(directory.gateways,MAX_PROBE_CONCURRENCY,async gateway=>{
        try{
          const response=await probeGateway({
            origin:gateway.origin,path:"/healthz",timeoutMs:PROBE_TIMEOUT_MS,
            redirect:"error",method:"GET",headers:{accept:"application/json"}
          });
          if(!validHealth(response))return {
            gatewayId:gateway.gatewayId,origin:gateway.origin,
            available:false,capability:"synthetic-benchmark",reason:"HEALTH_CONTRACT_MISMATCH"
          };
          return {
            gatewayId:gateway.gatewayId,origin:gateway.origin,
            available:true,capability:"synthetic-benchmark",protocolVersion:1
          };
        }catch{
          return {
            gatewayId:gateway.gatewayId,origin:gateway.origin,
            available:false,capability:"synthetic-benchmark",reason:"HEALTH_PROBE_FAILED"
          };
        }
      });
      const available=checked.filter(item=>item.available);
      const unavailable=checked.filter(item=>!item.available);
      return Object.freeze({
        directorySequence:directory.sequence,
        directoryExpiresAt:directory.expiresAt,
        dispatchEnabled:false,
        capability:"synthetic-benchmark",
        available:Object.freeze(available),
        unavailable:Object.freeze(unavailable)
      });
    }
  });
}
