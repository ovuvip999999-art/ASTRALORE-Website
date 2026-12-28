import { randomUUID } from "node:crypto";
const RPC_PREFIX="/rest/v1/rpc/";
const ACCOUNT_REF=/^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;

function settings({env,fetchImpl}){
  const baseUrl=String(env?.SUPABASE_URL||"").trim().replace(/\/+$/,"");
  const key=env?.SUPABASE_SERVICE_ROLE_KEY;
  if(!baseUrl.startsWith("https://")||typeof key!=="string"||key.length<20)
    throw new Error("NADI_SUPABASE_SERVICE_ROLE_NOT_CONFIGURED");
  if(typeof fetchImpl!=="function")throw new TypeError("fetchImpl is required.");
  return {baseUrl,key,fetchImpl};
}
async function rpc(config,name,args){
  const response=await config.fetchImpl(config.baseUrl+RPC_PREFIX+name,{
    method:"POST",
    headers:{
      apikey:config.key,
      Authorization:"Bearer "+config.key,
      "Content-Type":"application/json",
      Accept:"application/json"
    },
    body:JSON.stringify(args),
    redirect:"error"
  });
  if(!response.ok)throw new Error("NADI_SUPABASE_RPC_"+name+"_FAILED_"+response.status);
  return response.json();
}
function mapRecord(row){
  if(!row)return null;
  return {
    permitId:row.permit_id,receiptId:row.receipt_id,accountRef:row.account_ref,
    reservationId:row.reservation_id,requestId:row.request_id,modelId:row.model_id,
    modelRevision:row.model_revision,payloadSha256:row.payload_sha256,
    reservedStars:row.reserved_stars,expiresAt:Date.parse(row.expires_at),
    status:row.status,settlementStars:row.settlement_stars,
    settlementResult:row.settlement_result,createdAt:Date.parse(row.created_at),
    consumedAt:row.consumed_at?Date.parse(row.consumed_at):null,
    settledAt:row.settled_at?Date.parse(row.settled_at):null
  };
}

/**
 * Durable authorization store. Every call uses the server-only service-role
 * credential and a narrowly granted RPC; no browser or worker receives it.
 */
export function createSupabaseNadiAuthorizationStore({env,fetchImpl=fetch}={}){
  const config=settings({env,fetchImpl});
  return Object.freeze({
    async getOrCreateAccountRef(userId){
      if(typeof userId!=="string"||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId))
        throw new TypeError("Invalid ASTRA account id.");
      const result=await rpc(config,"astra_nadi_get_or_create_account_ref",{
        p_user_id:userId,p_candidate_ref:randomUUID().replace(/-/g,"")
      });
      if(typeof result!=="string"||!ACCOUNT_REF.test(result))
        throw new Error("NADI_ACCOUNT_REFERENCE_CREATION_FAILED");
      return result;
    },
    async bindAccountRef({accountRef,userId}){
      if(!ACCOUNT_REF.test(accountRef||"")||typeof userId!=="string"||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId))
        throw new TypeError("Invalid NADI account-reference binding.");
      return rpc(config,"astra_nadi_bind_account_ref",{
        p_account_ref:accountRef,p_user_id:userId
      });
    },
    async create(record){
      await rpc(config,"astra_nadi_authorization_create",{p_record:{
        permitId:record.permitId,receiptId:record.receiptId,accountRef:record.accountRef,
        reservationId:record.reservationId,requestId:record.requestId,modelId:record.modelId,
        modelRevision:record.modelRevision,payloadSha256:record.payloadSha256,
        reservedStars:record.reservedStars,expiresAt:record.expiresAt,status:record.status
      }});
    },
    async get(permitId){
      return mapRecord(await rpc(config,"astra_nadi_authorization_get",{p_permit_id:permitId}));
    },
    async getByRequestId(requestId){
      return mapRecord(await rpc(config,"astra_nadi_authorization_get_by_request_id",{p_request_id:requestId}));
    },
    async consume(permitId,binding,nowMs){
      return mapRecord(await rpc(config,"astra_nadi_authorization_consume",{
        p_permit_id:permitId,p_binding:binding,p_now_ms:nowMs
      }));
    },
    async revoke(permitId,nowMs){
      return mapRecord(await rpc(config,"astra_nadi_authorization_revoke",{
        p_permit_id:permitId,p_now_ms:nowMs
      }));
    },
    async beginSettlement(permitId,actualStars){
      const result=await rpc(config,"astra_nadi_authorization_begin_settlement",{
        p_permit_id:permitId,p_actual_stars:actualStars
      });
      if(!result)return null;
      if(result.alreadySettled)return {alreadySettled:true,result:result.result};
      return {alreadySettled:false,record:mapRecord(result.record)};
    },
    async completeSettlement(permitId,{actualStars,result,settledAt}){
      return rpc(config,"astra_nadi_authorization_complete_settlement",{
        p_permit_id:permitId,
        p_result:{settled:true,chargedStars:actualStars,ledgerResult:result},
        p_settled_at_ms:settledAt
      });
    }
  });
}

/** Service-side Stars adapter; identity is resolved by account_ref in Postgres. */
export function createSupabaseNadiServiceStarsLedger({env,fetchImpl=fetch}={}){
  const config=settings({env,fetchImpl});
  return Object.freeze({
    async reserve({accountRef,reservationId,stars}){
      if(!ACCOUNT_REF.test(accountRef||"")||typeof reservationId!=="string"||
        !Number.isSafeInteger(stars)||stars<1||stars>50_000)
        throw new TypeError("Invalid NADI Stars reservation.");
      const result=await rpc(config,"astra_nadi_reserve_stars",{
        p_account_ref:accountRef,p_reservation_id:reservationId,p_stars:stars
      });
      return {
        allowed:result?.allowed===true,
        reservedStars:Number.isSafeInteger(result?.reservedStars)?result.reservedStars:0,
        plan:result?.plan,cooldownActive:result?.cooldownActive===true,
        resetAt:result?.resetAt||null
      };
    },
    async settle({accountRef,reservationId,actualStars}){
      if(!ACCOUNT_REF.test(accountRef||"")||typeof reservationId!=="string"||
        !Number.isSafeInteger(actualStars)||actualStars<0)
        throw new TypeError("Invalid NADI Stars settlement.");
      const result=await rpc(config,"astra_nadi_settle_stars",{
        p_account_ref:accountRef,p_reservation_id:reservationId,p_actual_stars:actualStars
      });
      return {
        settled:result?.settled===true,
        chargedStars:Number(result?.chargedStars??actualStars),
        alreadySettled:result?.alreadySettled===true,
        resetAt:result?.resetAt||null
      };
    }
  });
}
