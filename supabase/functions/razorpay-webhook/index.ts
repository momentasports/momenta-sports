import { createClient } from "npm:@supabase/supabase-js@2";
function readKey(name:string,legacy:string){const raw=Deno.env.get(name);if(raw){const keys=JSON.parse(raw) as Record<string,string>;const v=keys.default??Object.values(keys)[0];if(v)return v;}const v=Deno.env.get(legacy);if(v)return v;throw new Error(`Missing ${name}`)}
async function hmac(secret:string,value:Uint8Array){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await crypto.subtle.sign("HMAC",key,value);return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("")}
function equal(a:string,b:string){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0}
Deno.serve(async req=>{
 if(req.method!=="POST")return new Response("Method not allowed",{status:405});
 try{const raw= new Uint8Array(await req.arrayBuffer()),signature=req.headers.get("x-razorpay-signature")??"",secretWebhook=Deno.env.get("RAZORPAY_WEBHOOK_SECRET");if(!secretWebhook)throw new Error("Webhook secret is missing");const expected=await hmac(secretWebhook,raw);if(!equal(expected,signature))return new Response("Invalid signature",{status:400});
  const event=JSON.parse(new TextDecoder().decode(raw));if(event.event!=="order.paid")return Response.json({ok:true,ignored:true});const payment=event.payload?.payment?.entity,order=event.payload?.order?.entity;const bookingId=order?.notes?.booking_id??payment?.notes?.booking_id;
  if(!bookingId||payment?.status!=="captured"||!payment?.id)return new Response("Missing paid booking details",{status:400});
  const url=Deno.env.get("SUPABASE_URL")!,key=readKey("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY"),supabase=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:booking,error}=await supabase.from("bookings").select("razorpay_order_id,payment_status").eq("id",bookingId).single();if(error)throw error;if(booking.razorpay_order_id!==order.id)return new Response("Order does not match booking",{status:409});if(booking.payment_status!=="paid"){const {error:confirmError}=await supabase.rpc("confirm_paid_booking",{p_booking_id:bookingId,p_payment_reference:payment.id});if(confirmError)throw confirmError;}
  return Response.json({ok:true});
 }catch(error){console.error("Razorpay webhook processing failed",error instanceof Error?error.message:"unknown");return new Response("Webhook processing failed",{status:500});}
});
