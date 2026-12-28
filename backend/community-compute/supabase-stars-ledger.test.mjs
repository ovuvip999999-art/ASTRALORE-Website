import test from "node:test";
import assert from "node:assert/strict";
import {
  createSupabaseNadiStarsLedger,estimateNadiStars,estimateNadiActualStars
} from "./supabase-stars-ledger.mjs";

const env={SUPABASE_URL:"https://example.supabase.co",SUPABASE_ANON_KEY:"public-anon-key"};
const authorization="Bearer user-session-jwt-for-test-only";
const payload={messages:[{role:"user",content:"A prompt of about forty characters."}],generation:{maxTokens:128,temperature:0.2}};

test("NADI Stars quote reserves max output budget and settles actual estimated usage",()=>{
  assert.equal(estimateNadiStars(payload),14);
  assert.equal(estimateNadiActualStars(payload,"short answer"),2);
});

test("Supabase adapter calls the existing Stars reserve and settle RPCs with user auth",async()=>{
  const calls=[];
  const ledger=createSupabaseNadiStarsLedger({
    env,authorization,
    fetchImpl:async(url,options)=>{
      calls.push({url,options});
      const body=url.endsWith("/astra_reserve_nova_credits")
        ?{allowed:true,reservedStars:14,plan:"free"}
        :{settled:true,chargedStars:2,alreadySettled:false};
      return {ok:true,json:async()=>body};
    }
  });
  const reserved=await ledger.reserve({reservationId:"00000000-0000-4000-8000-000000000001",stars:14});
  assert.equal(reserved.allowed,true);
  assert.equal(reserved.reservedStars,14);
  const settled=await ledger.settle({reservationId:"00000000-0000-4000-8000-000000000001",actualStars:2});
  assert.equal(settled.chargedStars,2);
  assert.equal(calls.length,2);
  assert.match(calls[0].url,/astra_reserve_nova_credits$/);
  assert.match(calls[1].url,/astra_settle_nova_credits$/);
  assert.equal(calls[0].options.headers.Authorization,authorization);
  assert.equal(calls[1].options.headers.Authorization,authorization);
  assert.deepEqual(JSON.parse(calls[0].options.body),{
    p_reservation_id:"00000000-0000-4000-8000-000000000001",p_credits:14
  });
});

test("Supabase adapter fails closed when auth or ledger configuration is missing",()=>{
  assert.throws(()=>createSupabaseNadiStarsLedger({env}),/NADI_STARS_LEDGER_NOT_CONFIGURED/);
  assert.throws(()=>createSupabaseNadiStarsLedger({
    env:{SUPABASE_URL:"http://insecure.example",SUPABASE_ANON_KEY:"key"},authorization
  }),/NADI_STARS_LEDGER_NOT_CONFIGURED/);
});
