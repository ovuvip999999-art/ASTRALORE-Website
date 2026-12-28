import test from "node:test";
import assert from "node:assert/strict";
import {
  createSupabaseNadiAuthorizationStore,
  createSupabaseNadiServiceStarsLedger
} from "./supabase-nadi-durable-adapters.mjs";

const env={
  SUPABASE_URL:"https://nadi-test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY:"service-role-test-key-with-sufficient-length"
};
function fakeFetch(handler){
  const calls=[];
  const fetchImpl=async(url,init)=>{
    const call={url,init,body:JSON.parse(init.body)};
    calls.push(call);
    const result=await handler(call);
    return {ok:true,status:200,json:async()=>result};
  };
  return {fetchImpl,calls};
}
const dbRecord={
  permit_id:"11111111-1111-4111-8111-111111111111",
  receipt_id:"consent-receipt-0001",
  account_ref:"opaque-account-reference-0001",
  reservation_id:"22222222-2222-4222-8222-222222222222",
  request_id:"request-nadi-0001",
  model_id:"open-model/instruct",
  model_revision:"sha256:"+"a".repeat(64),
  payload_sha256:"b".repeat(64),
  reserved_stars:27,
  expires_at:"2026-12-28T12:02:00.000Z",
  status:"authorized",
  settlement_stars:null,
  settlement_result:null,
  created_at:"2026-12-28T12:00:00.000Z",
  consumed_at:null,
  settled_at:null
};

test("durable store requires server-only service-role configuration",()=>{
  assert.throws(()=>createSupabaseNadiAuthorizationStore({
    env:{SUPABASE_URL:env.SUPABASE_URL,SUPABASE_ANON_KEY:"anon"}
  }),/NADI_SUPABASE_SERVICE_ROLE_NOT_CONFIGURED/);
  assert.throws(()=>createSupabaseNadiServiceStarsLedger({env:{}}),
    /NADI_SUPABASE_SERVICE_ROLE_NOT_CONFIGURED/);
});

test("authorization store binds opaque account refs and maps durable records",async()=>{
  const {fetchImpl,calls}=fakeFetch(({url})=>{
    if(url.endsWith("astra_nadi_bind_account_ref"))return {bound:true,alreadyBound:false};
    if(url.endsWith("astra_nadi_authorization_create"))return dbRecord;
    if(url.endsWith("astra_nadi_authorization_get"))return dbRecord;
    if(url.endsWith("astra_nadi_authorization_get_by_request_id"))return dbRecord;
    if(url.endsWith("astra_nadi_authorization_consume"))return dbRecord;
    if(url.endsWith("astra_nadi_authorization_revoke"))return null;
    if(url.endsWith("astra_nadi_authorization_begin_settlement"))
      return {alreadySettled:false,record:dbRecord};
    if(url.endsWith("astra_nadi_authorization_complete_settlement"))return dbRecord;
    throw new Error("Unexpected RPC "+url);
  });
  const store=createSupabaseNadiAuthorizationStore({env,fetchImpl});
  const userId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await store.bindAccountRef({accountRef:dbRecord.account_ref,userId});
  await store.create({
    permitId:dbRecord.permit_id,receiptId:dbRecord.receipt_id,
    accountRef:dbRecord.account_ref,reservationId:dbRecord.reservation_id,
    requestId:dbRecord.request_id,modelId:dbRecord.model_id,
    modelRevision:dbRecord.model_revision,payloadSha256:dbRecord.payload_sha256,
    reservedStars:27,expiresAt:Date.parse(dbRecord.expires_at),status:"authorized"
  });
  const got=await store.get(dbRecord.permit_id);
  assert.equal(got.permitId,dbRecord.permit_id);
  assert.equal(got.accountRef,dbRecord.account_ref);
  assert.equal(got.reservedStars,27);
  assert.equal(got.expiresAt,Date.parse(dbRecord.expires_at));
  assert.equal((await store.getByRequestId(dbRecord.request_id)).requestId,dbRecord.request_id);
  const consumed=await store.consume(dbRecord.permit_id,{
    requestId:dbRecord.request_id,modelId:dbRecord.model_id,
    modelRevision:dbRecord.model_revision,payloadSha256:dbRecord.payload_sha256
  },Date.parse("2026-12-28T12:00:30.000Z"));
  assert.equal(consumed.status,"authorized");
  assert.equal(await store.revoke(dbRecord.permit_id,Date.now()),null);
  const state=await store.beginSettlement(dbRecord.permit_id,12);
  assert.equal(state.record.permitId,dbRecord.permit_id);
  await store.completeSettlement(dbRecord.permit_id,{
    actualStars:12,result:{settled:true,chargedStars:12},settledAt:Date.now()
  });
  assert.equal(calls.length,8);
  for(const call of calls){
    assert.equal(call.init.headers.apikey,env.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(call.init.headers.Authorization,"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(call.init.redirect,"error");
  }
  assert.equal(calls[0].body.p_user_id,userId);
  assert.equal("userId" in calls[1].body.p_record,false);
});

test("Stars adapter calls the service-only reserve and idempotent settle RPCs",async()=>{
  const {fetchImpl,calls}=fakeFetch(({url})=>{
    if(url.endsWith("astra_nadi_reserve_stars"))
      return {allowed:true,reservedStars:27,plan:"free",cooldownActive:false};
    if(url.endsWith("astra_nadi_settle_stars"))
      return {settled:true,alreadySettled:false,chargedStars:19,remainingStars:4981};
    throw new Error("Unexpected RPC "+url);
  });
  const ledger=createSupabaseNadiServiceStarsLedger({env,fetchImpl});
  const reservation=await ledger.reserve({
    accountRef:dbRecord.account_ref,reservationId:dbRecord.reservation_id,stars:27
  });
  assert.equal(reservation.allowed,true);
  assert.equal(reservation.reservedStars,27);
  const settlement=await ledger.settle({
    accountRef:dbRecord.account_ref,reservationId:dbRecord.reservation_id,actualStars:19
  });
  assert.equal(settlement.settled,true);
  assert.equal(settlement.chargedStars,19);
  assert.equal(calls[0].url.endsWith("astra_nadi_reserve_stars"),true);
  assert.deepEqual(calls[0].body,{
    p_account_ref:dbRecord.account_ref,p_reservation_id:dbRecord.reservation_id,p_stars:27
  });
  assert.deepEqual(calls[1].body,{
    p_account_ref:dbRecord.account_ref,p_reservation_id:dbRecord.reservation_id,p_actual_stars:19
  });
  assert.ok(calls.every(call=>call.init.headers.Authorization==="Bearer "+env.SUPABASE_SERVICE_ROLE_KEY));
});

test("service adapters reject invalid identities, ids and charge amounts before RPC",async()=>{
  const {fetchImpl,calls}=fakeFetch(()=>({}));
  const store=createSupabaseNadiAuthorizationStore({env,fetchImpl});
  const ledger=createSupabaseNadiServiceStarsLedger({env,fetchImpl});
  await assert.rejects(store.bindAccountRef({accountRef:"bad",userId:"not-a-uuid"}));
  await assert.rejects(ledger.reserve({accountRef:"bad",reservationId:"x",stars:1}));
  await assert.rejects(ledger.settle({accountRef:dbRecord.account_ref,reservationId:"x",actualStars:-1}));
  assert.equal(calls.length,0);
});

// The service adapters intentionally expose no browser-facing credential path.

test("account reference lookup uses one server-side stable per-account RPC",async()=>{
  const candidate="candidate-account-reference-0001";
  const {fetchImpl,calls}=fakeFetch(({url,body})=>{
    assert.equal(url.endsWith("astra_nadi_get_or_create_account_ref"),true);
    assert.equal(body.p_user_id,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    assert.match(body.p_candidate_ref,/^[a-f0-9]{32}$/);
    return candidate;
  });
  const store=createSupabaseNadiAuthorizationStore({env,fetchImpl});
  assert.equal(await store.getOrCreateAccountRef("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),candidate);
  assert.equal(calls.length,1);
  assert.equal(calls[0].init.headers.Authorization,"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY);
});
