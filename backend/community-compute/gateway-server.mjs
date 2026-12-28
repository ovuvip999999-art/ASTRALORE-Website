import { createServer } from "node:http";
import { createNadiGateway } from "./gateway-core.mjs";
import { createSqliteNadiStore } from "./sqlite-store.mjs";

const adminToken=process.env.NADI_ADMIN_TOKEN;
const masterKey=process.env.NADI_MASTER_KEY;
if(typeof adminToken!=="string"||adminToken.length<32) throw new Error("Set NADI_ADMIN_TOKEN to a random secret of at least 32 characters.");
if(typeof masterKey!=="string"||masterKey.length<32) throw new Error("Set NADI_MASTER_KEY to a separate random secret of at least 32 characters.");

const port=Number(process.env.PORT||8789);
if(!Number.isInteger(port)||port<1||port>65535) throw new Error("PORT must be a valid TCP port.");
const host=process.env.NADI_BIND_HOST||"127.0.0.1";
const dbPath=process.env.NADI_DB_PATH||"./nadi-gateway.sqlite";
const store=createSqliteNadiStore(dbPath,masterKey);
const handle=createNadiGateway({store,adminToken});

async function readBody(request,maxBytes=12_000) {
  const chunks=[]; let total=0;
  for await (const chunk of request) {
    total+=chunk.length;
    if(total>maxBytes) throw new Error("BODY_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const server=createServer(async (incoming,outgoing)=>{
  try {
    const body=incoming.method==="GET"||incoming.method==="HEAD"?undefined:await readBody(incoming);
    const headers=new Headers();
    for(const [name,value] of Object.entries(incoming.headers)) if(value!==undefined) headers.set(name,Array.isArray(value)?value.join(", "):value);
    const url="http://"+(incoming.headers.host||"127.0.0.1")+incoming.url;
    const request=new Request(url,{method:incoming.method,headers,body});
    const response=await handle(request);
    const bytes=Buffer.from(await response.arrayBuffer());
    outgoing.writeHead(response.status,Object.fromEntries(response.headers.entries()));
    outgoing.end(bytes);
  } catch(error) {
    const status=error?.message==="BODY_TOO_LARGE"?413:400;
    outgoing.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});
    outgoing.end(JSON.stringify({error:status===413?"BODY_TOO_LARGE":"BAD_REQUEST"}));
  }
});
server.listen(port,host,()=>{
  process.stdout.write("NADI gateway listening on "+host+":"+port+" (benchmark-only; user dispatch disabled).\\n");
});
function shutdown() {
  server.close(()=>{store.close();process.exit(0);});
}
process.on("SIGINT",shutdown);
process.on("SIGTERM",shutdown);
