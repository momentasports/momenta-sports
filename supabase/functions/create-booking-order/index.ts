import { createClient } from "npm:@supabase/supabase-js@2";
import "../_shared/booking-pricing.js";
const bookingPricing = (globalThis as any).MomentaPricing;
const cors={"Access-Control-Allow-Headers":"apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Vary":"Origin"};
function readKey(jsonName:string,legacy:string):string{const raw=Deno.env.get(jsonName);if(raw){const keys=JSON.parse(raw) as Record<string,string>;const v=keys.default??Object.values(keys)[0];if(v)return v;}const v=Deno.env.get(legacy);if(v)return v;throw new Error(`Missing ${jsonName}`)}
const toSeconds=(time:string)=>{const [h,m]=time.slice(0,5).split(":").map(Number);return h*3600+m*60};
Deno.serve(async req=>{
 const origin=req.headers.get("origin")??"",allowed=Deno.env.get("MOMENTA_SITE_ORIGIN")??"https://momentasports.in",headers={...cors,"Access-Control-Allow-Origin":allowed};
 if(req.method==="OPTIONS")return new Response("ok",{headers});if(origin&&origin!==allowed&&!origin.startsWith("http://localhost:")&&!origin.startsWith("http://127.0.0.1:"))return Response.json({error:"Origin not allowed"},{status:403,headers});
 if(req.method!=="POST")return Response.json({error:"Method not allowed"},{status:405,headers});
 let bookingId="";
 try{
  const b=await req.json(),name=String(b.name??"").trim(),phone=String(b.phone??"").trim(),email=String(b.email??"").trim().toLowerCase(),sport=String(b.sport??""),date=String(b.date??""),start=String(b.start_time??""),end=String(b.end_time??""),shuttle=b.shuttle_required;
  if(name.length<2||name.length>120||phone.replace(/\D/g,"").length<7||phone.length>25||!/^\S+@\S+\.\S+$/.test(email)||email.length>254)return Response.json({error:"Enter a valid name, mobile number, and email."},{status:400,headers});
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!['Football','Cricket','Badminton'].includes(sport)||!/^([0-2]\d):00(:00)?$/.test(start)||!/^([0-2]\d):00(:00)?$/.test(end))return Response.json({error:"Invalid booking details."},{status:400,headers});
  const a=toSeconds(start),z=toSeconds(end);if(a<18000||z<=a||z>86400||(z-a)%3600!==0)return Response.json({error:"Choose valid whole-hour times between 5 AM and midnight."},{status:400,headers});
  if((sport==='Badminton')!==(typeof shuttle==='boolean'))return Response.json({error:"Select a shuttle option for Badminton."},{status:400,headers});
  const url=Deno.env.get("SUPABASE_URL")!,secret=readKey("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY"),supabase=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
  const resourceName=sport==='Badminton'?'badminton_court':'shared_turf';const {data:resource,error:resourceError}=await supabase.from("resources").select("id").eq("resource_name",resourceName).eq("active",true).single();if(resourceError)throw resourceError;
  const racket=sport==='Badminton'&&b.racket_required===true;
  const {data:prices,error:priceError}=await supabase.from("pricing").select("sport,start_time,end_time,rate,multi_hour_rate,shuttle_required").eq("resource_id",resource.id).eq("sport",sport).eq("active",true);
  if(priceError)throw priceError;
  const hours=Array.from({length:(z-a)/3600},(_,i)=>a/3600+i);
  const quote=bookingPricing.quote({sport,hours,racket,shuttle:shuttle===true},prices??[]);
  const total=quote.total;
  const {data:hold,error:holdError}=await supabase.rpc("create_booking_hold",{p_name:name,p_phone:phone,p_email:email,p_sport:sport,p_date:date,p_start:start,p_end:end,p_shuttle:shuttle??null,p_amount:total});
  if(holdError){
   if(holdError.message?.includes("selected slots"))throw new Error("This time is no longer available. Please select another slot.");
   if(holdError.message?.includes("already started"))throw new Error("This time has already started. Please select a later slot.");
   throw holdError;
  }
  bookingId=hold?.[0]?.booking_id;if(!bookingId)throw new Error("Booking hold could not be created");
  const keyId=Deno.env.get("RAZORPAY_KEY_ID"),keySecret=Deno.env.get("RAZORPAY_KEY_SECRET");if(!keyId||!keySecret)throw new Error("Online payment is not configured yet");
  const auth=btoa(`${keyId}:${keySecret}`);const orderResp=await fetch("https://api.razorpay.com/v1/orders",{method:"POST",headers:{Authorization:`Basic ${auth}`,"Content-Type":"application/json"},body:JSON.stringify({amount:total*100,currency:"INR",receipt:hold[0].booking_reference,notes:{booking_id:bookingId,resource:resourceName}})});const order=await orderResp.json();if(!orderResp.ok)throw new Error(order?.error?.description||"Payment order could not be created");
  const {error:updateError}=await supabase.from("bookings").update({razorpay_order_id:order.id}).eq("id",bookingId);if(updateError)throw updateError;
  return Response.json({booking_id:bookingId,booking_reference:hold[0].booking_reference,order_id:order.id,amount:total*100,currency:"INR",key_id:keyId,name,sport,date,start_time:start,end_time:end,price_breakdown:quote.lines,expires_at:hold[0].hold_expires_at},{status:200,headers});
 }catch(error){if(bookingId){try{const url=Deno.env.get("SUPABASE_URL")!,secret=readKey("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY");await createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}}).rpc("release_booking_hold",{p_booking_id:bookingId});}catch{}}
  console.error("Booking order error",error instanceof Error?error.message:"unknown");return Response.json({error:error instanceof Error?error.message:"Booking could not be started"},{status:409,headers});}
});
