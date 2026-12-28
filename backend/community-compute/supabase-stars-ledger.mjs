const STARS_PER_ESTIMATED_TOKENS=10;

function config({env,authorization}){
  const baseUrl=String(env?.SUPABASE_URL||"").trim().replace(/\/+$/,"");
  if(!baseUrl.startsWith("https://")||typeof env?.SUPABASE_ANON_KEY!=="string"||
    typeof authorization!=="string"||!authorization.startsWith("Bearer ")||authorization.length<20)
    throw new Error("NADI_STARS_LEDGER_NOT_CONFIGURED");
  return {baseUrl,key:env.SUPABASE_ANON_KEY,authorization};
}
async function rpc({settings,name,body,fetchImpl}){
  const response=await fetchImpl(settings.baseUrl+"/rest/v1/rpc/"+name,{
    method:"POST",headers:{
      apikey:settings.key,Authorization:settings.authorization,
      "Content-Type":"application/json",Accept:"application/json"
    },body:JSON.stringify(body),redirect:"error"
  });
  if(!response.ok)throw new Error("NADI_STARS_LEDGER_RPC_FAILED_"+response.status);
  return response.json();
}
function validatePayload(payload){
  if(!payload||typeof payload!=="object"||Array.isArray(payload)||
    !Array.isArray(payload.messages)||!payload.generation)throw new TypeError("NADI_STARS_PAYLOAD_INVALID");
  const chars=payload.messages.reduce((sum,message)=>sum+(typeof message?.content==="string"?message.content.length:0),0);
  const maxTokens=Number(payload.generation.maxTokens);
  if(!Number.isSafeInteger(maxTokens)||maxTokens<1||maxTokens>8192)throw new TypeError("NADI_STARS_PAYLOAD_INVALID");
  return {inputTokens:Math.ceil(chars/4),maxOutputTokens:maxTokens};
}

/** Reserve/settle against ASTRA's existing per-account Nova Stars RPC ledger. */
export function createSupabaseNadiStarsLedger({env,authorization,fetchImpl=fetch}={}){
  const settings=config({env,authorization});
  if(typeof fetchImpl!=="function")throw new TypeError("fetchImpl is required.");
  return Object.freeze({
    async reserve({reservationId,stars}){
      if(typeof reservationId!=="string"||!Number.isSafeInteger(stars)||stars<1||stars>50_000)
        throw new TypeError("Invalid NADI Stars reservation.");
      const result=await rpc({settings,name:"astra_reserve_nova_credits",body:{
        p_reservation_id:reservationId,p_credits:stars
      },fetchImpl});
      return {
        allowed:result?.allowed===true,
        reservedStars:Number.isSafeInteger(result?.reservedStars)?result.reservedStars:0,
        plan:result?.plan,
        cooldownActive:result?.cooldownActive===true,
        resetAt:result?.resetAt||null
      };
    },
    async settle({reservationId,actualStars}){
      if(typeof reservationId!=="string"||!Number.isSafeInteger(actualStars)||actualStars<0)
        throw new TypeError("Invalid NADI Stars settlement.");
      const result=await rpc({settings,name:"astra_settle_nova_credits",body:{
        p_reservation_id:reservationId,p_actual_credits:actualStars
      },fetchImpl});
      return {
        settled:result?.settled===true,
        chargedStars:Number(result?.chargedStars??actualStars),
        alreadySettled:result?.alreadySettled===true,
        resetAt:result?.resetAt||null
      };
    }
  });
}

/** Uses the same estimated-token-to-Stars ratio as Nova's existing ledger. */
export function estimateNadiStars(payload){
  const usage=validatePayload(payload);
  return Math.max(1,Math.ceil((usage.inputTokens+usage.maxOutputTokens)/STARS_PER_ESTIMATED_TOKENS));
}
export function estimateNadiActualStars(payload,outputText){
  const usage=validatePayload(payload);
  if(typeof outputText!=="string")throw new TypeError("outputText must be a string.");
  return Math.max(1,Math.ceil((usage.inputTokens+Math.ceil(outputText.length/4))/STARS_PER_ESTIMATED_TOKENS));
}
